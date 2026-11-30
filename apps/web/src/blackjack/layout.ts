import { type BlackjackView, faceOf } from '@cardhub/engine';
import { CARD_H, CARD_W, type Pose, type StageSprite, pose } from '../ui/stage';

/**
 * Blackjack on the 1600×900 stage: the dealer and shoe across the top, five
 * spots on an arc along the bottom. The table turns so your own spot is always
 * bottom-middle, drawn bigger than the others.
 */

export const SPOTS = 5;
export const DEALER = { x: 800, y: 215 };
export const SHOE = { x: 1250, y: 196 };
export const TRAY = { x: 350, y: 196 };
const DEALER_SCALE = 0.95;
const PILE_SCALE = 0.8;

/** Arc positions, left to right. Position 2 is the middle (yours). */
export const POS: { x: number; y: number; plateY: number; scale: number; width: number }[] = [
  { x: 205, y: 440, plateY: 572, scale: 0.72, width: 300 },
  { x: 480, y: 525, plateY: 657, scale: 0.72, width: 300 },
  { x: 800, y: 585, plateY: 832, scale: 1.08, width: 620 },
  { x: 1120, y: 525, plateY: 657, scale: 0.72, width: 300 },
  { x: 1395, y: 440, plateY: 572, scale: 0.72, width: 300 },
];

/** Where a seat sits on the arc: yours in the middle, everyone else in seat order around it. */
export const posOf = (seat: number, you: number | null): number => (you === null ? seat : (seat - you + 2 + SPOTS) % SPOTS);

export interface Sprite extends StageSprite {
  zone: 'dealer' | 'hand' | 'shoe' | 'tray';
}

/** Box around one player hand, for its outline and value badge. */
export interface HandBox {
  seat: number;
  hand: number;
  x: number;
  top: number;
  bottom: number;
  w: number;
  scale: number;
}

export const shoePose = (): Pose => pose(SHOE.x, SHOE.y, -8, PILE_SCALE, 150);

/** Cards in a hand cascade to the right; a hand of `n` cards is centred on `x`. */
function cardPoses(n: number, x: number, y: number, scale: number, z0: number): Pose[] {
  const step = 30 * scale;
  const left = x - ((n - 1) * step) / 2;
  return Array.from({ length: n }, (_, i) => pose(left + i * step, y - i * 4 * scale, 0, scale, z0 + i));
}

export function layoutBlackjack(view: BlackjackView, opts: { delays: Map<number, number>; dealing: boolean }) {
  const sprites: Sprite[] = [];
  const boxes: HandBox[] = [];
  const k = (s: string) => `h${view.handNumber}-${s}`;
  const from = shoePose();
  const spawn = (id: number | null) => ({
    pose: from,
    faceUp: false,
    delay: id === null ? (opts.delays.get(-1) ?? 0) : (opts.delays.get(id) ?? 0),
  });

  // ── Shoe and discard tray: a few backs each, thicker when fuller ──
  const shoeBacks = Math.max(1, Math.ceil((view.shoeCount / view.shoeSize) * 10));
  for (let i = 0; i < shoeBacks; i++) {
    sprites.push({
      key: `shoe-${i}`,
      card: null,
      faceUp: false,
      zone: 'shoe',
      pose: pose(SHOE.x - i * 0.6, SHOE.y - i * 1.4, -8, PILE_SCALE, 100 + i),
    });
  }
  const spent = view.shoeSize - view.shoeCount;
  const trayBacks = Math.min(10, Math.ceil((spent / view.shoeSize) * 14));
  for (let i = 0; i < trayBacks; i++) {
    sprites.push({
      key: `tray-${i}`,
      card: null,
      faceUp: false,
      zone: 'tray',
      pose: pose(TRAY.x + i * 0.6, TRAY.y - i * 1.4, 8, PILE_SCALE, 100 + i),
    });
  }

  // ── Dealer ──
  const dealerPoses = view.dealer.map((_, i, all) => {
    const step = 64;
    const x = DEALER.x - ((all.length - 1) * step) / 2 + i * step;
    return pose(x, DEALER.y, 0, DEALER_SCALE, 200 + i);
  });
  view.dealer.forEach((id, i) => {
    sprites.push({
      // The hole card keeps one key so it flips in place when it's turned over.
      key: k(i === 1 ? 'hole' : `c${id}`),
      card: id === null ? null : faceOf(id),
      faceUp: id !== null,
      zone: 'dealer',
      pose: dealerPoses[i]!,
      spawn: spawn(i === 1 ? -1 : id),
    });
  });

  // ── Players ──
  view.players.forEach((p, seat) => {
    if (!p) return;
    const spot = POS[posOf(seat, view.you)]!;
    const n = p.hands.length;
    const handW = (CARD_W + 30 * 4) * spot.scale;
    const gap = Math.min(handW + 20 * spot.scale, spot.width / n);
    p.hands.forEach((h, hi) => {
      const x = spot.x + (hi - (n - 1) / 2) * gap;
      const poses = cardPoses(h.cards.length, x, spot.y, spot.scale, 400 + seat * 40 + hi * 8);
      h.cards.forEach((id, ci) => {
        sprites.push({
          key: k(`c${id}`),
          card: faceOf(id),
          faceUp: true,
          zone: 'hand',
          pose: poses[ci]!,
          spawn: spawn(id),
        });
      });
      const halfH = (CARD_H * spot.scale) / 2;
      const span = (h.cards.length - 1) * 30 * spot.scale + CARD_W * spot.scale;
      boxes.push({
        seat,
        hand: hi,
        x,
        top: spot.y - halfH - (h.cards.length - 1) * 4 * spot.scale,
        bottom: spot.y + halfH,
        w: span,
        scale: spot.scale,
      });
    });
  });

  return { sprites, boxes };
}

/**
 * When each new card should start its flight: the deal goes round the table
 * in dealing order, and cards drawn in one go (the dealer's turn) come one by one.
 */
export function dealDelays(view: BlackjackView, events: { type: string; card?: number | null }[]): Map<number, number> {
  const delays = new Map<number, number>();
  if (events.some((e) => e.type === 'deal')) {
    let i = 0;
    for (let round = 0; round < 2; round++) {
      view.players.forEach((p) => {
        const id = p?.hands[0]?.cards[round];
        if (id !== undefined) delays.set(id, i++ * 150);
      });
      if (round === 0 && view.dealer[0] != null) delays.set(view.dealer[0], i++ * 150);
      if (round === 1) delays.set(-1, i++ * 150); // the hole card
    }
    return delays;
  }
  // Cards drawn in this update: stagger them, leaving time for the hole card to flip first.
  const revealed = events.some((e) => e.type === 'reveal');
  let k = 0;
  for (const e of events) {
    if (e.type === 'card' && typeof e.card === 'number') delays.set(e.card, (revealed ? 500 : 0) + k++ * 520);
  }
  return delays;
}
