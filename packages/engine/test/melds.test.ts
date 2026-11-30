import { describe, expect, it } from 'vitest';
import { bestPartition, canLayOff, classifyMeld, findAllMelds, hasSpecialSet, parseCards } from '../src/index.js';

const c = parseCards;

describe('hasSpecialSet', () => {
  it('counts four of a kind and same-suit runs of 5+', () => {
    expect(hasSpecialSet(c('9S 9H 9D 9C 2H'))).toBe(true);
    expect(hasSpecialSet(c('3H 4H 5H 6H 7H KD'))).toBe(true);
    expect(hasSpecialSet(c('AS 2S 3S 4S 5S 6S'))).toBe(true);
  });
  it('ignores smaller melds, mixed-suit straights, flushes and ace-high runs', () => {
    expect(hasSpecialSet(c('9S 9H 9D 2H'))).toBe(false);
    expect(hasSpecialSet(c('3H 4H 5H 6H KD'))).toBe(false);
    expect(hasSpecialSet(c('3H 4S 5H 6D 7C'))).toBe(false);
    expect(hasSpecialSet(c('2H 5H 8H JH KH'))).toBe(false);
    expect(hasSpecialSet(c('10H JH QH KH AH'))).toBe(false);
  });
});

describe('classifyMeld', () => {
  it('accepts sets of 3 and 4', () => {
    expect(classifyMeld(c('7H 7S 7D'))).toBe('set');
    expect(classifyMeld(c('KH KS KD KC'))).toBe('set');
  });
  it('accepts same-suit runs, ace low', () => {
    expect(classifyMeld(c('AH 2H 3H'))).toBe('run');
    expect(classifyMeld(c('9S JS 10S QS'))).toBe('run');
  });
  it('rejects ace-high wraps, mixed suits, gaps and short melds', () => {
    expect(classifyMeld(c('QH KH AH'))).toBeNull();
    expect(classifyMeld(c('4H 5S 6H'))).toBeNull();
    expect(classifyMeld(c('4H 6H 7H'))).toBeNull();
    expect(classifyMeld(c('4H 5H'))).toBeNull();
  });
});

describe('canLayOff', () => {
  it('extends runs at either end and completes sets', () => {
    expect(canLayOff(c('5D 6D 7D'), c('4D'))).toBe(true);
    expect(canLayOff(c('5D 6D 7D'), c('8D 9D'))).toBe(true);
    expect(canLayOff(c('5D 5S 5H'), c('5C'))).toBe(true);
  });
  it('rejects cards that break the meld', () => {
    expect(canLayOff(c('5D 6D 7D'), c('9D'))).toBe(false);
    expect(canLayOff(c('5D 6D 7D'), c('7S'))).toBe(false);
    expect(canLayOff(c('5D 5S 5H 5C'), c('6C'))).toBe(false);
  });
});

describe('findAllMelds / bestPartition', () => {
  it('finds overlapping candidates', () => {
    const melds = findAllMelds(c('7H 7S 7D 8H 9H'));
    expect(melds.length).toBe(2); // the set, and the 7-8-9 heart run
  });
  it('picks the partition with the least deadwood', () => {
    // Run 7H-8H-9H leaves 7S 7D (14 pts); the set of 7s leaves 8H 9H (17 pts).
    const p = bestPartition(c('7H 7S 7D 8H 9H'));
    expect(p.deadwoodPoints).toBe(14);
  });
  it('can meld everything', () => {
    const p = bestPartition(c('AH 2H 3H KS KD KC'));
    expect(p.deadwood).toEqual([]);
    expect(p.deadwoodPoints).toBe(0);
  });
});
