import { describe, expect, it } from 'vitest';
import {
  Blackjack,
  type BlackjackMove,
  type BlackjackState,
  applyBlackjack,
  blackjackViewFor,
  dealBlackjack,
  handValue,
  legalMoves,
  parseCards,
  validateBlackjack,
} from '../src/index.js';

/** Shoe ids for cards, giving repeats of the same card ids from the next deck. */
function ids(s: string): number[] {
  const seen = new Map<number, number>();
  return parseCards(s).map((c) => {
    const k = seen.get(c) ?? 0;
    seen.set(c, k + 1);
    return c + 52 * k;
  });
}

/**
 * Deal with a stacked shoe. `order` lists cards in the order they come out:
 * the first card to each seat, the dealer's up card, the second card to each
 * seat, the hole card, then every card drawn after that.
 */
function rigged(order: string, active: number[] = [0]) {
  const seq = ids(order);
  const used = new Set(seq);
  const filler = Array.from({ length: 312 }, (_, i) => i).filter((i) => !used.has(i)).slice(0, 150);
  const base = dealBlackjack({ seed: 1, active: [] }).state;
  const prev: BlackjackState = { ...base, shoe: [...filler, ...[...seq].reverse()] };
  return dealBlackjack({ seed: 2, active, prev });
}

const play = (s: BlackjackState, seat: number, ...moves: BlackjackMove[]) =>
  moves.reduce((st, m) => applyBlackjack(st, seat, m).state, s);

describe('hand values', () => {
  it('counts aces as 11 or 1 and spots soft hands', () => {
    expect(handValue(ids('AH 6D'))).toEqual({ total: 17, soft: true });
    expect(handValue(ids('AH 6D KS'))).toEqual({ total: 17, soft: false });
    expect(handValue(ids('AH AD 9S'))).toEqual({ total: 21, soft: true });
    expect(handValue(ids('KH QD 5S'))).toEqual({ total: 25, soft: false });
  });
});

describe('dealing', () => {
  it('only deals to seats in the hand, two cards each, and the dealer two', () => {
    const { state } = dealBlackjack({ seed: 9, active: [1, 3] });
    expect(state.players.map((p) => p?.hands[0]!.cards.length ?? null)).toEqual([null, 2, null, 2, null]);
    expect(state.dealer).toHaveLength(2);
    const v = blackjackViewFor(state, 1);
    expect(v.dealer[1]).toBeNull(); // hole card hidden
  });

  it('reshuffles once the cut card is reached, otherwise keeps the shoe', () => {
    const first = dealBlackjack({ seed: 5, active: [0] }).state;
    const again = dealBlackjack({ seed: 6, active: [0], prev: first });
    expect(again.events.some((e) => e.type === 'shuffle')).toBe(false);
    expect(again.state.shoe.length).toBe(first.shoe.length - 4);

    const deep: BlackjackState = { ...first, shoe: first.shoe.slice(0, 60) };
    const fresh = dealBlackjack({ seed: 7, active: [0], prev: deep });
    expect(fresh.events[0]!.type).toBe('shuffle');
    expect(fresh.state.shoe.length).toBe(312 - 4);
  });

  it('plays seats in order', () => {
    const { state } = rigged('10H 10D 9C 7H 8D 8S', [0, 2]);
    expect(Blackjack.actors(state)).toEqual([0]);
    const next = play(state, 0, { type: 'stand' });
    expect(Blackjack.actors(next)).toEqual([2]);
    expect(validateBlackjack(next, 0, { type: 'hit' })).toMatch(/not your turn/);
    expect(validateBlackjack(next, 2, { type: 'dance' } as never)).toMatch(/Unknown move/);
  });
});

describe('naturals and the dealer peek', () => {
  it('a natural blackjack pays 3:2', () => {
    const { state } = rigged('AH 9C KD 7S');
    expect(state.phase).toBe('over');
    expect(state.result!.seats[0]!.hands[0]).toEqual({ outcome: 'blackjack', delta: 1.5 });
  });

  it('the dealer peeks under a ten and ends the hand on blackjack', () => {
    const { state } = rigged('9H KC 9D AS');
    expect(state.phase).toBe('over');
    expect(state.result!.dealerBlackjack).toBe(true);
    expect(state.result!.deltas[0]).toBe(-1);
  });

  it('blackjack against dealer blackjack is a push', () => {
    const { state } = rigged('AH AC KD QS');
    expect(state.phase).toBe('insurance');
    const done = play(state, 0, { type: 'insurance', take: false });
    expect(done.result!.seats[0]!.hands[0]!.outcome).toBe('push');
    expect(done.result!.deltas[0]).toBe(0);
  });

  it('insurance pays 2:1 when the dealer has blackjack', () => {
    const { state } = rigged('9H AC 9D KS');
    expect(state.phase).toBe('insurance');
    expect(legalMoves(state, 0)).toEqual(['insurance']);
    const done = play(state, 0, { type: 'insurance', take: true });
    expect(done.result!.seats[0]).toMatchObject({ insuranceDelta: 1, delta: 0 });
  });

  it('insurance loses half a point when the dealer has no blackjack, then play goes on', () => {
    const { state } = rigged('9H AC 9D 7S');
    const insured = play(state, 0, { type: 'insurance', take: true });
    expect(insured.phase).toBe('play');
    const done = play(insured, 0, { type: 'stand' });
    // 18 vs dealer A-7 (soft 18, stands): push, minus the insurance.
    expect(done.result!.seats[0]).toMatchObject({ insuranceDelta: -0.5, delta: -0.5 });
    expect(done.result!.seats[0]!.hands[0]!.outcome).toBe('push');
  });
});

describe('player moves', () => {
  it('double takes exactly one card at stake 2', () => {
    const { state } = rigged('6H 9C 5D 8S KH');
    const done = play(state, 0, { type: 'double' });
    expect(done.players[0]!.hands[0]!.cards).toHaveLength(3);
    expect(done.result!.seats[0]!.hands[0]).toEqual({ outcome: 'win', delta: 2 }); // 21 vs 17
  });

  it('re-splits up to four hands and allows doubling after a split', () => {
    const { state } = rigged('8H 6C 8D 10S 8C 8S 8H');
    let s = play(state, 0, { type: 'split' }, { type: 'split' }, { type: 'split' });
    const hands = s.players[0]!.hands;
    expect(hands).toHaveLength(4);
    expect(hands[0]!.cards).toHaveLength(2);
    expect(legalMoves(s, 0)).not.toContain('split'); // a fourth pair can't split again
    expect(legalMoves(s, 0)).toContain('double');
    expect(legalMoves(s, 0)).not.toContain('surrender');
    s = play(s, 0, { type: 'double' });
    expect(s.players[0]!.hands[0]!.stake).toBe(2);
    expect(s.turn).toEqual({ seat: 0, hand: 1 });
    expect(s.players[0]!.hands[1]!.cards).toHaveLength(2); // dealt its second card on arrival
  });

  it('split aces get one card each, and 21 there is not a blackjack', () => {
    const { state } = rigged('AH 6C AD 10S KH 5D 10C');
    const done = play(state, 0, { type: 'split' });
    expect(done.phase).toBe('over');
    const r = done.result!.seats[0]!;
    expect(r.hands.map((h) => h.outcome)).toEqual(['win', 'win']); // dealer 6+10+10 busts
    expect(r.delta).toBe(2); // 21 on split aces pays 1, not 1.5
  });

  it('aces cannot be re-split', () => {
    const { state } = rigged('AH 6C AD 10S AC 5D');
    const s = play(state, 0, { type: 'split' });
    expect(s.phase).not.toBe('play'); // both split aces stood at once
  });

  it('surrender gives back half, on the first two cards only', () => {
    const { state } = rigged('10H 10C 6D 7S');
    expect(legalMoves(state, 0)).toContain('surrender');
    const done = play(state, 0, { type: 'surrender' });
    expect(done.result!.seats[0]!.hands[0]).toEqual({ outcome: 'surrender', delta: -0.5 });
    const hit = play(rigged('10H 10C 2D 7S 3C').state, 0, { type: 'hit' });
    expect(legalMoves(hit, 0)).not.toContain('surrender');
  });

  it('busting loses even if the dealer busts too, and the dealer stands on soft 17', () => {
    const bust = play(rigged('10H 6C 6D 10S KC 10D', [0]).state, 0, { type: 'hit' });
    expect(bust.result!.seats[0]!.hands[0]!.outcome).toBe('bust');
    // With every hand bust, the dealer doesn't draw.
    expect(bust.dealer).toHaveLength(2);

    const soft = play(rigged('10H 6C 8D AS').state, 0, { type: 'stand' });
    expect(soft.result!.dealerTotal).toBe(17);
    expect(soft.dealer).toHaveLength(2);
    expect(soft.result!.seats[0]!.hands[0]).toEqual({ outcome: 'win', delta: 1 });
  });
});
