import { describe, expect, it } from 'vitest';
import {
  type Card,
  IllegalMoveError,
  Tongits,
  type TongitsState,
  allowedDiscards,
  applyTongits,
  handScore,
  parseCards,
  setupTongits,
  timeoutMove,
  tongitsViewFor,
  validateTongits,
} from '../src/index.js';

const c = parseCards;

/** Build a hand-crafted mid-game state for precise rule tests. */
function state(partial: {
  hands: string[];
  stock?: string;
  discard?: string;
  turn?: number;
  phase?: TongitsState['phase'];
  melds?: { owner: number; cards: string }[];
}): TongitsState {
  const s = setupTongits({ seed: 1 });
  s.players = partial.hands.map((h) => ({ hand: c(h), exposed: false, fightBlocked: false }));
  s.stock = c(partial.stock ?? '2C 3C 4C 5C 6C');
  s.discard = c(partial.discard ?? '');
  s.turn = partial.turn ?? 0;
  s.phase = partial.phase ?? 'draw';
  s.melds = (partial.melds ?? []).map((m, i) => {
    s.players[m.owner]!.exposed = true;
    const cards = c(m.cards);
    return { id: i + 1, owner: m.owner, kind: 'run', cards };
  });
  s.nextMeldId = s.melds.length + 1;
  return s;
}

describe('setup', () => {
  it('deals 13 to the dealer and 12 to the others, 15 left in stock', () => {
    const s = setupTongits({ seed: 42, dealer: 1 });
    expect(s.players.map((p) => p.hand.length)).toEqual([12, 13, 12]);
    expect(s.stock.length).toBe(15);
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('play');
  });
  it('is reproducible from the seed', () => {
    expect(setupTongits({ seed: 7 })).toEqual(setupTongits({ seed: 7 }));
    expect(setupTongits({ seed: 7 }).stock).not.toEqual(setupTongits({ seed: 8 }).stock);
  });
  it('uses all 52 distinct cards', () => {
    const s = setupTongits({ seed: 3 });
    const all = [...s.stock, ...s.players.flatMap((p) => p.hand)];
    expect(new Set(all).size).toBe(52);
  });
});

describe('turn flow', () => {
  it('requires drawing before discarding and passes the turn', () => {
    const s = state({ hands: ['AH 5S 9D', 'KS', 'QS'] });
    expect(validateTongits(s, 0, { type: 'discard', card: c('AH')[0]! })).toMatch(/Draw/);
    expect(validateTongits(s, 1, { type: 'drawStock' })).toMatch(/not your turn/);
    const a = applyTongits(s, 0, { type: 'drawStock' }).state;
    expect(a.players[0]!.hand.length).toBe(4);
    const b = applyTongits(a, 0, { type: 'discard', card: c('9D')[0]! });
    expect(b.state.turn).toBe(1);
    expect(b.state.phase).toBe('draw');
    expect(b.state.discard.at(-1)).toBe(c('9D')[0]);
  });

  it('only lets you take the discard if it forms a meld', () => {
    const s = state({ hands: ['5H 6H KD', 'KS', 'QS'], discard: '7H' });
    expect(validateTongits(s, 0, { type: 'pickDiscard', with: c('KD') })).toMatch(/meld/);
    const { state: next, events } = applyTongits(s, 0, { type: 'pickDiscard', with: c('5H 6H') });
    expect(next.melds[0]!.cards).toEqual(c('5H 6H 7H'));
    expect(next.players[0]!.exposed).toBe(true);
    expect(next.players[0]!.hand).toEqual(c('KD'));
    expect(events[0]!.type).toBe('pickDiscard');
  });

  it('throws IllegalMoveError on illegal moves', () => {
    const s = state({ hands: ['AH', 'KS', 'QS'] });
    expect(() => applyTongits(s, 2, { type: 'drawStock' })).toThrow(IllegalMoveError);
  });
});

describe('sapaw', () => {
  it("lays off on an opponent's meld and blocks their Draw call", () => {
    const s = state({
      hands: ['8H 2C 2D', 'KS QD', 'QS'],
      phase: 'play',
      melds: [{ owner: 1, cards: '5H 6H 7H' }],
    });
    const next = applyTongits(s, 0, { type: 'sapaw', meldId: 1, cards: c('8H') }).state;
    expect(next.melds[0]!.cards).toEqual(c('5H 6H 7H 8H'));
    expect(next.players[1]!.fightBlocked).toBe(true);

    // Seat 1 can't call Draw on their next turn...
    const t1 = applyTongits(next, 0, { type: 'discard', card: c('2C')[0]! }).state;
    expect(validateTongits(t1, 1, { type: 'callDraw' })).toMatch(/cannot call Draw/);
    // ...but the block clears once their turn ends.
    const t2 = applyTongits(applyTongits(t1, 1, { type: 'drawStock' }).state, 1, {
      type: 'discard',
      card: c('KS')[0]!,
    }).state;
    expect(t2.players[1]!.fightBlocked).toBe(false);
  });
});

describe('round end', () => {
  it('Tongits: emptying your hand wins immediately with a bonus', () => {
    const s = state({ hands: ['3S 4S 5S', 'KS KD', 'QS'], phase: 'play' });
    const { state: next } = applyTongits(s, 0, { type: 'meld', cards: c('3S 4S 5S') });
    expect(next.phase).toBe('over');
    expect(next.result!.reason).toBe('tongits');
    expect(next.result!.winner).toBe(0);
    // base 1 + tongits bonus 2 + burned 1 from each loser
    expect(next.result!.deltas).toEqual([8, -4, -4]);
  });

  it('Tongits by discarding the last card', () => {
    const s = state({ hands: ['3S', 'KS KD', 'QS'], phase: 'play' });
    const next = applyTongits(s, 0, { type: 'discard', card: c('3S')[0]! }).state;
    expect(next.result!.reason).toBe('tongits');
  });

  it('stock out: lowest non-burned hand wins', () => {
    const s = state({
      hands: ['9S 9D', 'KS', '2D'],
      stock: '',
      phase: 'play',
      melds: [
        { owner: 0, cards: '2H 3H 4H' },
        { owner: 1, cards: '5C 6C 7C' },
      ],
    });
    // Seat 2 has the lowest hand (2 pts) but is burned (no melds) → can't win.
    const next = applyTongits(s, 0, { type: 'discard', card: c('9S')[0]! }).state;
    expect(next.result!.reason).toBe('stock');
    expect(next.result!.winner).toBe(0); // 9 pts vs 10 pts
    expect(next.result!.burned).toEqual([false, false, true]);
  });

  it('stock out: a special set held in hand keeps you from being burned', () => {
    const s = state({
      // Seat 2 never laid down a meld but quietly holds four 9s: 2 loose points.
      hands: ['8S 8D', 'KS', '9S 9H 9D 9C 2D'],
      stock: '',
      phase: 'play',
      melds: [
        { owner: 0, cards: '2H 3H 4H' },
        { owner: 1, cards: '5C 6C 7C' },
      ],
    });
    // The special set doesn't show up in anyone's view.
    expect(tongitsViewFor(s, 0).players[2]!.exposed).toBe(false);
    const next = applyTongits(s, 0, { type: 'discard', card: c('8S')[0]! }).state;
    expect(next.result!.reason).toBe('stock');
    expect(next.result!.burned).toEqual([false, false, false]);
    expect(next.result!.winner).toBe(2); // 2 pts beats 8 and 10
    // No burned penalty: each loser pays only the base point.
    expect(next.result!.deltas).toEqual([-1, -1, 2]);
  });

  it('Draw fight: a special set in hand lets you fight instead of auto-folding', () => {
    const s = state({
      // Seat 2 has no exposed meld, but holds a 5-card heart run.
      hands: ['5S 4D', 'AS 2C', '3H 4H 5H 6H 7H'],
      melds: [
        { owner: 0, cards: '2S 3S 4S' },
        { owner: 1, cards: '5C 6C 7C' },
      ],
    });
    const called = applyTongits(s, 0, { type: 'callDraw' });
    expect(called.state.fight!.pending).toEqual([1, 2]);
    expect(called.state.fight!.folded).toEqual([]);
    const afterFold = applyTongits(called.state, 1, { type: 'fold' }).state;
    expect(validateTongits(afterFold, 2, { type: 'challenge' })).toBeNull();
    const done = applyTongits(afterFold, 2, { type: 'challenge' }).state;
    expect(done.result!.winner).toBe(2); // 0 pts vs 9
    expect(done.result!.burned[2]).toBe(false);
  });

  it('Draw fight: without a meld or special set you still auto-fold and cannot challenge', () => {
    const s = state({
      hands: ['5S 4D', 'AS 2C', '3H 4H 5H 6H KD'],
      melds: [
        { owner: 0, cards: '2S 3S 4S' },
        { owner: 1, cards: '5C 6C 7C' },
      ],
    });
    const called = applyTongits(s, 0, { type: 'callDraw' }).state;
    expect(called.fight!.folded).toEqual([2]);
    // Even if seat 2 were asked, a challenge would be refused.
    const forced = structuredClone(called);
    forced.fight!.pending = [2];
    expect(validateTongits(forced, 2, { type: 'challenge' })).toMatch(/special set/);
  });

  it('Draw fight: challenger with fewer points wins; burned players auto-fold', () => {
    const s = state({
      hands: ['5S 4D', 'AS 2C', 'KH QH'],
      melds: [
        { owner: 0, cards: '2H 3H 4H' },
        { owner: 1, cards: '5C 6C 7C' },
      ],
    });
    const called = applyTongits(s, 0, { type: 'callDraw' });
    expect(called.state.phase).toBe('fight');
    expect(Tongits.actors(called.state)).toEqual([1]);
    expect(called.events.some((e) => e.type === 'fold' && e.seat === 2 && e.auto)).toBe(true);
    // seat 2 has no melds → auto-folded, seat 1 pending
    expect(called.state.fight!.folded).toEqual([2]);

    const done = applyTongits(called.state, 1, { type: 'challenge' }).state;
    expect(done.result!.reason).toBe('fight');
    expect(done.result!.winner).toBe(1); // 3 pts vs 9 pts
    // caller lost the fight: base 1 + fight penalty 1; seat 2 folded but burned: base 1 + burned 1
    expect(done.result!.deltas).toEqual([-2, 4, -2]);
  });

  /** Seats 0, 1 and 2 all have melds down; `hands` sets their loose points. Seat `caller` calls Draw. */
  const fight = (hands: [string, string, string], caller: number, answers: Record<number, 'challenge' | 'fold'>) => {
    let s = state({
      hands,
      turn: caller,
      melds: [
        { owner: 0, cards: '2H 3H 4H' },
        { owner: 1, cards: '5C 6C 7C' },
        { owner: 2, cards: '9D 10D JD' },
      ],
    });
    s = applyTongits(s, caller, { type: 'callDraw' }).state;
    for (let k = 1; k <= 2; k++) {
      const seat = (caller + k) % 3;
      s = applyTongits(s, seat, { type: answers[seat]! }).state;
    }
    return s.result!;
  };

  it('Draw fight: a fighter who ties the caller wins', () => {
    // Caller 5 vs fighter 5: the fighter wins; seat 2 folded.
    expect(fight(['5S', '5D', 'KH'], 0, { 1: 'challenge', 2: 'fold' }).winner).toBe(1);
    // Same with the other seat fighting.
    expect(fight(['5S', 'KH', '5D'], 0, { 1: 'fold', 2: 'challenge' }).winner).toBe(2);
    // A fighter who folded doesn't count, even with equal points.
    expect(fight(['5S', '5D', '5H'], 0, { 1: 'fold', 2: 'challenge' }).winner).toBe(2);
  });

  it('Draw fight: three-way tie goes to the player right after the caller', () => {
    expect(fight(['5S', '5D', '5H'], 0, { 1: 'challenge', 2: 'challenge' }).winner).toBe(1);
    expect(fight(['5S', '5D', '5H'], 1, { 2: 'challenge', 0: 'challenge' }).winner).toBe(2);
    expect(fight(['5S', '5D', '5H'], 2, { 0: 'challenge', 1: 'challenge' }).winner).toBe(0);
  });

  it('Draw fight: two fighters tied below the caller, the one after the caller wins', () => {
    expect(fight(['8S', '3D', '3H'], 0, { 1: 'challenge', 2: 'challenge' }).winner).toBe(1);
    expect(fight(['3D', '8S', '3H'], 1, { 2: 'challenge', 0: 'challenge' }).winner).toBe(2);
  });

  it('Draw fight: caller still wins with the lowest hand, or when everyone folds', () => {
    expect(fight(['2S', '5D', '5H'], 0, { 1: 'challenge', 2: 'challenge' }).winner).toBe(0);
    expect(fight(['5S', '5D', 'KH'], 0, { 1: 'fold', 2: 'fold' }).winner).toBe(0);
  });

  it('cannot call Draw without an exposed meld', () => {
    const s = state({ hands: ['5S', '5D', 'KH'] });
    expect(validateTongits(s, 0, { type: 'callDraw' })).toMatch(/exposed meld/);
  });
});

describe('views never leak hidden cards', () => {
  it('shows only your own hand and redacts others’ stock draws', () => {
    const s = setupTongits({ seed: 99 });
    const v = Tongits.viewFor(s, 1);
    expect(v.hand).toEqual(s.players[1]!.hand);
    expect(JSON.stringify(v)).not.toContain('"stock"');
    expect(v.players.map((p) => p.handCount)).toEqual([13, 12, 12]);
    expect(Tongits.viewFor(s, null).hand).toBeNull();

    const afterDiscard = applyTongits(s, 0, { type: 'discard', card: s.players[0]!.hand[0]! }).state;
    const { events } = applyTongits(afterDiscard, 1, { type: 'drawStock' });
    const drawn = events[0]!;
    expect(Tongits.redactEvent(drawn, 1)).toHaveProperty('card');
    expect(Tongits.redactEvent(drawn, 0)).not.toHaveProperty('card');
    expect(Tongits.redactEvent(drawn, null)).not.toHaveProperty('card');
  });
});

describe('melds held in hand score zero', () => {
  it('scores only loose cards', () => {
    expect(handScore(c('7H 8H 9H KS'))).toBe(10);
    expect(handScore(c('QS QD QC QH'))).toBe(0);
    expect(handScore(c('5D 6C'))).toBe(11);
  });

  it('decides a stock-out by loose cards, not the whole hand', () => {
    const s = state({
      hands: ['7H 8H 9H KS 2C', '5D 6C', 'AS'],
      stock: '',
      phase: 'play',
      melds: [
        { owner: 0, cards: '2D 3D 4D' },
        { owner: 1, cards: 'JS QS KS' },
      ],
    });
    // Whole hands would be 34 vs 11; loose cards are 10 vs 11.
    const next = applyTongits(s, 0, { type: 'discard', card: c('2C')[0]! }).state;
    expect(next.result!.reason).toBe('stock');
    expect(next.result!.winner).toBe(0);
    expect(next.result!.handPoints).toEqual([10, 11, 1]);
  });
});

describe('cards that fit a meld on the table cannot be discarded', () => {
  const melds = [
    { owner: 1, cards: '8H 8D 8C' },
    { owner: 2, cards: '5H 6H 7H' },
  ];

  it('rejects a card that would complete a set or extend a run', () => {
    const s = state({ hands: ['8S 4H 2C', 'KS', 'QS'], phase: 'play', melds });
    expect(validateTongits(s, 0, { type: 'discard', card: c('8S')[0]! })).toMatch(/Lay it off/);
    expect(validateTongits(s, 0, { type: 'discard', card: c('4H')[0]! })).toMatch(/Lay it off/);
    expect(validateTongits(s, 0, { type: 'discard', card: c('2C')[0]! })).toBeNull();
  });

  it('never leaves a player stuck when every card fits', () => {
    const exposed = state({ hands: ['8S 4H', 'KS', 'QS'], phase: 'play', melds }).melds;
    expect(allowedDiscards(c('8S 4H'), exposed)).toEqual(c('8S 4H'));
    expect(allowedDiscards(c('8S 4H 2C'), exposed)).toEqual(c('2C'));
  });
});

describe('going out: Tongits when only melds are left', () => {
  it('the Tongits move lays every meld down and throws the last loose card', () => {
    const s = state({ hands: ['7H 8H 9H QS QD QC 2C', 'KS KD', 'AS'], phase: 'play' });
    expect(validateTongits(s, 0, { type: 'tongits' })).toBeNull();
    const { state: next, events } = applyTongits(s, 0, { type: 'tongits' });
    expect(next.result!.reason).toBe('tongits');
    expect(next.result!.winner).toBe(0);
    expect(next.melds.filter((m) => m.owner === 0)).toHaveLength(2);
    expect(next.discard.at(-1)).toBe(c('2C')[0]);
    expect(next.players[0]!.hand).toEqual([]);
    expect(events.filter((e) => e.type === 'meld')).toHaveLength(2);
  });

  it('lays the last card off instead of throwing it when it fits a meld on the table', () => {
    const s = state({ hands: ['7H 8H 9H 4D', 'KS', 'AS'], phase: 'play', melds: [{ owner: 1, cards: '5D 6D 7D' }] });
    const next = applyTongits(s, 0, { type: 'tongits' }).state;
    expect(next.result!.reason).toBe('tongits');
    expect(next.melds[0]!.cards).toEqual(c('4D 5D 6D 7D'));
    expect(next.discard).toEqual([]);
  });

  it('works with a hand of nothing but melds', () => {
    const s = state({ hands: ['7H 8H 9H QS QD QC', 'KS', 'AS'], phase: 'play' });
    expect(applyTongits(s, 0, { type: 'tongits' }).state.result!.reason).toBe('tongits');
  });

  it('is refused while two or more loose cards remain', () => {
    const s = state({ hands: ['7H 8H 9H 2C 5D', 'KS', 'AS'], phase: 'play' });
    expect(validateTongits(s, 0, { type: 'tongits' })).toMatch(/everything but one card/);
    expect(validateTongits(state({ hands: ['7H 8H 9H 2C', 'KS', 'AS'] }), 0, { type: 'tongits' })).toMatch(/Draw a card first/);
  });

  it('dropping your last loose card while holding melds is Tongits', () => {
    const s = state({ hands: ['7H 8H 9H QS QD QC 2C', 'KS KD', 'AS'], phase: 'play' });
    const next = applyTongits(s, 0, { type: 'discard', card: c('2C')[0]! }).state;
    expect(next.result!.reason).toBe('tongits');
    expect(next.players[0]!.exposed).toBe(true);
    // base 1 + tongits bonus 2 + burned 1 from each burned loser
    expect(next.result!.deltas).toEqual([8, -4, -4]);
  });
});

describe('turn clock timeout', () => {
  const view = (hand: string, melds: { owner: number; cards: string }[] = [], phase: TongitsState['phase'] = 'play') =>
    Tongits.viewFor(state({ hands: [hand, 'KS', 'QS'], phase, melds }), 0);

  it('draws first, then discards the most expensive loose card (K beats Q at 10 points)', () => {
    expect(timeoutMove(view('3S 4S 5S KD QH 9C', [], 'draw'))).toEqual({ type: 'drawStock' });
    expect(timeoutMove(view('3S 4S 5S QH KD 9C'))).toEqual({ type: 'discard', card: c('KD')[0] });
  });

  it('protects cards that are part of a meld in hand', () => {
    expect(timeoutMove(view('9S 10S JS 2C'))).toEqual({ type: 'discard', card: c('2C')[0] });
  });

  it('skips cards that have to be laid off instead', () => {
    const v = view('3S 4S 5S KD QH 9C', [{ owner: 1, cards: 'KS KC KH' }]);
    expect(timeoutMove(v)).toEqual({ type: 'discard', card: c('QH')[0] });
  });
});

export type { Card };
