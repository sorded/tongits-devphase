import { describe, expect, it } from 'vitest';
import {
  type BotLevel,
  Tongits,
  type TongitsState,
  chooseTongitsMove,
  classifyMeld,
  createRng,
} from '../src/index.js';

/** Invariants that must hold after every single move of every game. */
function checkInvariants(s: TongitsState) {
  const all = [...s.stock, ...s.discard, ...s.melds.flatMap((m) => m.cards), ...s.players.flatMap((p) => p.hand)];
  expect(all.length).toBe(52);
  expect(new Set(all).size).toBe(52);
  for (const m of s.melds) expect(classifyMeld(m.cards)).toBe(m.kind);
  for (const [i, p] of s.players.entries()) expect(p.exposed).toBe(s.melds.some((m) => m.owner === i));
  if (s.phase === 'over') {
    expect(s.result).not.toBeNull();
    expect(s.result!.deltas.reduce((a, b) => a + b, 0)).toBe(0);
  }
}

function playGame(seed: number, levels: BotLevel[]) {
  const rand = createRng(seed ^ 0x5bd1e995);
  let s = Tongits.setup({ seed, numPlayers: 3, dealer: seed % 3 });
  let moves = 0;
  while (!Tongits.isOver(s)) {
    const [seat] = Tongits.actors(s);
    const move = chooseTongitsMove(Tongits.viewFor(s, seat!), levels[seat!]!, rand);
    const err = Tongits.validate(s, seat!, move);
    if (err) throw new Error(`seed ${seed}: bot chose illegal move ${JSON.stringify(move)}: ${err}`);
    s = Tongits.apply(s, seat!, move).state;
    checkInvariants(s);
    if (++moves > 500) throw new Error(`seed ${seed}: game did not terminate`);
  }
  return s.result!;
}

describe('bot-vs-bot simulation', () => {
  it('plays 2000 full games without an illegal state', () => {
    const tally = { tongits: 0, stock: 0, fight: 0 };
    const mixes: BotLevel[][] = [
      ['easy', 'easy', 'easy'],
      ['normal', 'normal', 'normal'],
      ['sharp', 'sharp', 'sharp'],
      ['easy', 'normal', 'sharp'],
    ];
    for (let seed = 1; seed <= 2000; seed++) {
      const r = playGame(seed, mixes[seed % mixes.length]!);
      tally[r.reason]++;
    }
    // Every way of ending a round should actually occur.
    expect(tally.tongits).toBeGreaterThan(0);
    expect(tally.stock).toBeGreaterThan(0);
    expect(tally.fight).toBeGreaterThan(0);
    console.log('round endings over 2000 games:', tally);
  });

  it('sharp bots beat easy bots over many games', () => {
    let sharpScore = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const r = playGame(seed, ['sharp', 'easy', 'easy']);
      sharpScore += r.deltas[0]!;
    }
    expect(sharpScore).toBeGreaterThan(0);
  });
});
