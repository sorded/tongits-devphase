import { describe, expect, it } from 'vitest';
import {
  Blackjack,
  type BlackjackState,
  type BotLevel,
  chooseBlackjackMove,
  createRng,
  dealBlackjack,
  handValue,
} from '../src/index.js';

/** Every card on the table this hand. */
function onTable(s: BlackjackState): number[] {
  return [...s.dealer, ...s.players.flatMap((p) => p?.hands.flatMap((h) => h.cards) ?? [])];
}

function checkInvariants(s: BlackjackState) {
  const table = onTable(s);
  expect(new Set(table).size).toBe(table.length);
  const shoe = new Set(s.shoe);
  expect(table.some((c) => shoe.has(c))).toBe(false);
  expect(table.length + s.shoe.length).toBeLessThanOrEqual(s.shoeSize);
  for (const p of s.players) {
    if (!p) continue;
    expect(p.hands.length).toBeGreaterThanOrEqual(1);
    expect(p.hands.length).toBeLessThanOrEqual(4);
    for (const h of p.hands) {
      expect([1, 2]).toContain(h.stake);
      if (!h.done && s.phase === 'play') expect(handValue(h.cards).total).toBeLessThan(21);
    }
  }
}

describe('blackjack simulation', () => {
  it('plays 5000 hands with 1-5 bots without an illegal state, at a sane house edge', () => {
    const rand = createRng(2024);
    let prev: BlackjackState | null = null;
    let total = 0;
    let seatHands = 0;
    const levels: BotLevel[] = ['normal', 'sharp'];

    for (let hand = 0; hand < 5000; hand++) {
      const count = 1 + Math.floor(rand() * 5);
      const active = [0, 1, 2, 3, 4].sort(() => rand() - 0.5).slice(0, count);
      let s: BlackjackState = dealBlackjack({ seed: hand + 1, active, prev }).state;
      checkInvariants(s);

      for (let step = 0; step < 200 && !Blackjack.isOver(s); step++) {
        const seat = Blackjack.actors(s)[0]!;
        const move = chooseBlackjackMove(Blackjack.viewFor(s, seat), levels[hand % 2]!, rand);
        expect(Blackjack.validate(s, seat, move)).toBeNull();
        s = Blackjack.apply(s, seat, move).state;
        checkInvariants(s);
      }
      expect(Blackjack.isOver(s)).toBe(true);

      const r = s.result!;
      s.players.forEach((p, seat) => {
        const sr = r.seats[seat];
        if (!p) return expect(sr).toBeNull();
        const sum = sr!.hands.reduce((a, h) => a + h.delta, 0) + sr!.insuranceDelta;
        expect(sr!.delta).toBeCloseTo(sum, 9);
        expect(r.deltas[seat]).toBe(sr!.delta);
        sr!.hands.forEach((h, i) => {
          const ph = p.hands[i]!;
          if (h.outcome === 'bust') expect(handValue(ph.cards).total).toBeGreaterThan(21);
          if (h.outcome === 'blackjack') expect(h.delta).toBe(1.5);
        });
        total += sr!.delta;
        seatHands++;
      });
      if (!r.dealerBlackjack && r.dealerTotal < 17) {
        // The dealer only stops short of 17 when every hand was already settled.
        expect(s.players.every((p) => !p || p.hands.every((h) => h.surrendered || h.cards.length >= 2))).toBe(true);
      }
      prev = s;
    }

    // Basic strategy loses about half a percent per hand; allow plenty of noise.
    const edge = total / seatHands;
    console.log(`player result per hand over ${seatHands} seat-hands: ${(edge * 100).toFixed(2)}%`);
    expect(edge).toBeGreaterThan(-0.06);
    expect(edge).toBeLessThan(0.04);
  });
});
