import { parseCards } from '@cardhub/engine';
import { describe, expect, it } from 'vitest';
import { absorbIntoGroups, dropPlan, joinPlan, liveOnly, regroup, sortedGroups } from '../src/tongits/groups';

const cards = (s: string) => parseCards(s);
const same = (a: number[][], b: number[][]) =>
  expect(a.map((g) => [...g].sort((x, y) => x - y))).toEqual(b.map((g) => [...g].sort((x, y) => x - y)));

describe('hand groups', () => {
  it('a drawn 4th queen joins the Q-Q-Q group (auto-group)', () => {
    const qqq = cards('QH QD QS');
    const hand = [...qqq, ...cards('2C 5D 9H QC')];
    const next = regroup([qqq], hand);
    same(next, [cards('QH QD QS QC')]);
  });

  it('a drawn card extends a run group', () => {
    const run = cards('5H 6H 7H');
    const hand = [...run, ...cards('KC 2D 8H')];
    same(regroup([run], hand), [cards('5H 6H 7H 8H')]);
  });

  it('Sort pulls a fitting card into a group even with auto-group off', () => {
    const qqq = cards('QH QD QS');
    const hand = [...qqq, ...cards('2C 5D QC')];
    same(sortedGroups([qqq], hand, 'rank'), [cards('QH QD QS QC')]);
  });

  it('a card that does better in a new meld is not forced into a group', () => {
    // 7H could make 7S-7C-7D-7H, but 7H-8H-9H keeps more points safe.
    const sevens = cards('7S 7C 7D');
    const hand = [...sevens, ...cards('7H 8H 9H')];
    same(absorbIntoGroups([sevens], hand), [sevens]);
    same(regroup([sevens], hand), [sevens, cards('7H 8H 9H')]);
  });

  it('a pair you grouped yourself is completed by a third card', () => {
    const pair = cards('7S 7C');
    const hand = [...pair, ...cards('7D KH 2C')];
    same(absorbIntoGroups([pair], hand), [cards('7S 7C 7D')]);
  });

  it('keeps non-meld groups of 2+ and drops ones that get too small', () => {
    const mine = cards('KH 2C');
    expect(liveOnly([mine], cards('KH 2C 5D'))).toEqual([mine]);
    expect(liveOnly([mine], cards('KH 5D'))).toEqual([]);
  });

  it('auto-group may take cards out of a group you made', () => {
    const mine = cards('9S 9C KH');
    const hand = [...mine, ...cards('9D 2C')];
    same(regroup([mine], hand), [cards('9S 9C 9D')]);
  });

  it('dragging cards onto a group adds them; the group they left breaks up if too small', () => {
    const a = cards('KH 2C');
    const b = cards('5D 6D');
    const plan = joinPlan([a[0]!], b, [a, b], cards('9S'));
    same(plan.groups, [cards('5D 6D KH')]);
    expect(plan.loose.sort()).toEqual([...cards('2C 9S')].sort());
  });

  it('dragging several cards into the hand keeps them together', () => {
    const loose = cards('2C 3D 4H 5S');
    const plan = dropPlan(cards('2C 3D'), 10_000, [], loose);
    expect(plan.loose).toEqual(cards('4H 5S 2C 3D'));
  });
});
