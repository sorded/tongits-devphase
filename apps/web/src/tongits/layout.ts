import type { Card, ExposedMeld, TongitsView } from '@cardhub/engine';

/**
 * All table geometry lives in a fixed 1600×900 "stage" that is scaled to fit
 * the window. Every card is one absolutely positioned sprite keyed by its
 * identity, so moving it between zones is just a CSS transform transition.
 */
export const W = 1600;
export const H = 900;
export const CARD_W = 96;
export const CARD_H = 134;

export interface Pose {
  x: number; // centre
  y: number;
  rot: number; // degrees
  scale: number;
  z: number;
}

export interface Sprite {
  key: string;
  card: Card | null; // null = hidden card back
  faceUp: boolean;
  pose: Pose;
  /** Where the card appears from the first time it is shown. */
  spawn?: { pose: Pose; faceUp: boolean; delay: number };
  zone: 'hand' | 'opp' | 'stock' | 'discard' | 'meld';
  meldId?: number;
}

export interface MeldBox {
  meld: ExposedMeld;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 0 = you (bottom), 1 = next player (right), 2 = previous player (left). */
export type Rel = 0 | 1 | 2;
export const relOf = (seat: number, bottom: number): Rel => (((seat - bottom) % 3) + 3) % 3 as Rel;

/** Your hand sits a touch left of centre to leave room for the action dock. */
export const HAND_X = 770;

export const PLATE: Record<Rel, { x: number; y: number }> = {
  0: { x: 168, y: 796 },
  1: { x: 1456, y: 150 },
  2: { x: 144, y: 150 },
};
export const OPP_HAND: Record<Rel, { x: number; y: number }> = {
  0: { x: HAND_X, y: 790 },
  1: { x: 1456, y: 282 },
  2: { x: 144, y: 282 },
};
export const STOCK = { x: 722, y: 378 };
export const DISCARD = { x: 878, y: 378 };
const PILE_SCALE = 0.82;
const MELD_SCALE = 0.8;
const MELD_STEP = 31;
const MELD_GAP = 26;
const MELD_ROW_H = 120;

const pose = (x: number, y: number, rot = 0, scale = 1, z = 0): Pose => ({ x, y, rot, scale, z });

/** Deterministic little wobble so the discard pile looks tossed, not stacked by a robot. */
function jitter(card: Card) {
  const h = Math.imul(card + 17, 2654435761) >>> 0;
  return { dx: ((h % 13) - 6) * 1.1, dy: (((h >> 8) % 9) - 4) * 1.1, rot: (((h >> 16) % 17) - 8) * 1.3 };
}

export function stockTopPose(stockCount: number): Pose {
  const k = Math.min(stockCount, 12);
  return pose(STOCK.x - k * 0.5, STOCK.y - k * 0.9, 0, PILE_SCALE, 150);
}

/** Lay out each player's exposed melds in their own zone of the felt. */
export function layoutMelds(melds: ExposedMeld[], bottom: number): MeldBox[] {
  const out: MeldBox[] = [];
  const meldW = (m: ExposedMeld) => CARD_W * MELD_SCALE + MELD_STEP * (m.cards.length - 1);
  const h = CARD_H * MELD_SCALE;

  for (const rel of [0, 1, 2] as Rel[]) {
    const mine = melds.filter((m) => relOf(m.owner, bottom) === rel);
    if (mine.length === 0) continue;

    if (rel === 0) {
      // Centered rows above your hand (and its tool bar), wrapping upward.
      const maxW = 1100;
      const rowY = 530;
      const rows: ExposedMeld[][] = [[]];
      let rowW = 0;
      for (const m of mine) {
        const w = meldW(m);
        if (rowW > 0 && rowW + MELD_GAP + w > maxW) {
          rows.push([]);
          rowW = 0;
        }
        rows.at(-1)!.push(m);
        rowW += (rowW > 0 ? MELD_GAP : 0) + w;
      }
      rows.forEach((row, r) => {
        const total = row.reduce((s, m) => s + meldW(m), 0) + MELD_GAP * (row.length - 1);
        let x = 800 - total / 2;
        for (const m of row) {
          out.push({ meld: m, x, y: rowY - h / 2 - r * MELD_ROW_H, w: meldW(m), h });
          x += meldW(m) + MELD_GAP;
        }
      });
    } else {
      // Opponents: rows inside a column zone beside their seat.
      const [x0, x1] = rel === 2 ? [306, 650] : [950, 1294];
      let x = x0;
      let y = 96;
      for (const m of mine) {
        const w = meldW(m);
        if (x > x0 && x + w > x1) {
          x = x0;
          y += MELD_ROW_H;
        }
        out.push({ meld: m, x, y, w, h });
        x += w + MELD_GAP;
      }
    }
  }
  return out;
}

/** Cards in your hand are drawn bigger than everywhere else on the table. */
export const HAND_SCALE = 1.25;
export const HAND_Y = 784;
/** Top of the band your hand (and its group trays) occupies; drops above it land on the felt. */
export const HAND_TOP = HAND_Y - (CARD_H * HAND_SCALE) / 2 - 40;
/** Card-to-card spacing inside a group (tight, so it reads as one unit)… */
const GROUP_STEP = 38;
/** …between loose cards… */
const LOOSE_STEP = 75;
/** …and between the last card of one segment and the first of the next (leaves a visible gap). */
const SEGMENT_GAP = 140;
/** Widest the hand may get (centre of first card to centre of last). */
const MAX_SPAN = 800;

export interface HandTray {
  cards: Card[];
  /** Left and right edges of the group on the stage. */
  x0: number;
  x1: number;
}

/**
 * Where every card in your hand sits: groups first (tight clusters), then
 * loose cards, each segment separated by a gap. Squeezes to fit when needed.
 */
export function handSlots(groups: Card[][], loose: Card[]): { x: Map<Card, number>; order: Card[]; trays: HandTray[] } {
  const segments = [...groups.map((cards) => ({ cards, step: GROUP_STEP })), { cards: loose, step: LOOSE_STEP }].filter(
    (seg) => seg.cards.length > 0,
  );
  const raw: { card: Card; x: number }[] = [];
  let pos = 0;
  segments.forEach((seg, si) => {
    seg.cards.forEach((card, i) => {
      if (raw.length > 0) pos += i === 0 && si > 0 ? SEGMENT_GAP : seg.step;
      raw.push({ card, x: pos });
    });
  });
  const f = pos > MAX_SPAN ? MAX_SPAN / pos : 1;
  const left = HAND_X - (pos * f) / 2;
  const x = new Map(raw.map((r) => [r.card, left + r.x * f]));
  const trays = groups
    .filter((g) => g.length > 0)
    .map((cards) => ({
      cards,
      x0: x.get(cards[0]!)! - (CARD_W * HAND_SCALE) / 2,
      x1: x.get(cards.at(-1)!)! + (CARD_W * HAND_SCALE) / 2,
    }));
  return { x, order: raw.map((r) => r.card), trays };
}

/** Which loose slot a dragged loose card should land in, given its centre x. */
export function looseSlotAt(xCenter: number, groups: Card[][], loose: Card[]): number {
  const { x } = handSlots(groups, loose);
  let best = 0;
  let bestD = Infinity;
  loose.forEach((c, i) => {
    const d = Math.abs(x.get(c)! - xCenter);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

export interface LayoutInput {
  view: TongitsView;
  round: number;
  /** Your hand: meld groups (left) and loose cards in your chosen order. */
  handGroups: Card[][];
  handLoose: Card[];
  selected: ReadonlySet<Card>;
  /** Seat that put each newly visible card on the table (from this update's events). */
  origins: Map<Card, number>;
  /** This update is a fresh deal: stagger the hands flying out. */
  dealing: boolean;
}

export function layoutTable(inp: LayoutInput): { sprites: Sprite[]; melds: MeldBox[]; trays: HandTray[] } {
  const { view, round, handGroups, handLoose, selected, origins, dealing } = inp;
  const bottom = view.you ?? 0;
  const sprites: Sprite[] = [];
  const k = (s: string) => `r${round}-${s}`;
  const stockPose = stockTopPose(view.stockCount);
  const fromSeat = (seat: number | undefined) => {
    const a = OPP_HAND[relOf(seat ?? bottom, bottom)];
    return pose(a.x, a.y, 0, 0.55, 900);
  };

  // ── Stock ──
  const shown = Math.min(view.stockCount, 12);
  for (let i = 0; i < shown; i++) {
    sprites.push({
      key: k(`stock-${i}`),
      card: null,
      faceUp: false,
      zone: 'stock',
      pose: pose(STOCK.x - i * 0.5, STOCK.y - i * 0.9, 0, PILE_SCALE, 100 + i),
    });
  }

  // ── Discard pile ──
  view.discard.forEach((card, i) => {
    const j = jitter(card);
    sprites.push({
      key: k(`c${card}`),
      card,
      faceUp: true,
      zone: 'discard',
      pose: pose(DISCARD.x + j.dx, DISCARD.y + j.dy, j.rot, PILE_SCALE, 120 + i),
      spawn: { pose: fromSeat(origins.get(card)), faceUp: true, delay: 0 },
    });
  });

  // ── Exposed melds ──
  const melds = layoutMelds(view.melds, bottom);
  melds.forEach((box, mi) => {
    box.meld.cards.forEach((card, i) => {
      sprites.push({
        key: k(`c${card}`),
        card,
        faceUp: true,
        zone: 'meld',
        meldId: box.meld.id,
        pose: pose(box.x + (CARD_W * MELD_SCALE) / 2 + i * MELD_STEP, box.y + box.h / 2, 0, MELD_SCALE, 200 + mi * 8 + i),
        spawn: { pose: fromSeat(origins.get(card) ?? box.meld.owner), faceUp: true, delay: i * 40 },
      });
    });
  });

  // ── Opponents' hands (backs only) ──
  for (const p of view.players) {
    const rel = relOf(p.seat, bottom);
    if (rel === 0 && view.you !== null) continue;
    const a = OPP_HAND[rel];
    // Opponents' backs are spread wide enough that each one can be counted by eye.
    const scale = rel === 0 ? 0.75 : 0.55;
    const step = rel === 0 ? 34 : 15;
    const tilt = rel === 0 ? 1.6 : 0.7;
    const mid = (p.handCount - 1) / 2;
    for (let i = 0; i < p.handCount; i++) {
      sprites.push({
        key: k(`back-${p.seat}-${i}`),
        card: null,
        faceUp: false,
        zone: 'opp',
        pose: pose(a.x + (i - mid) * step, a.y + Math.abs(i - mid) * 0.4, (i - mid) * tilt, scale, 300 + i),
        spawn: { pose: stockPose, faceUp: false, delay: dealing ? i * 45 + rel * 15 : 0 },
      });
    }
  }

  // ── Your hand ──
  const slots = handSlots(handGroups, handLoose);
  slots.order.forEach((card, i) => {
    const off = (slots.x.get(card)! - HAND_X) / LOOSE_STEP;
    const lift = selected.has(card) ? 42 : 0;
    sprites.push({
      key: k(`c${card}`),
      card,
      faceUp: true,
      zone: 'hand',
      pose: pose(slots.x.get(card)!, HAND_Y + off * off * 0.55 - lift, off * 1.3, HAND_SCALE, 500 + i),
      spawn: { pose: stockPose, faceUp: false, delay: dealing ? i * 45 : 0 },
    });
  });

  return { sprites, melds, trays: slots.trays };
}
