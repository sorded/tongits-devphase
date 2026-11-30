import type { Card } from '@cardhub/engine';

/**
 * Every table is drawn on a fixed 1600×900 "stage" that is scaled to fit the
 * window. Cards are absolutely positioned sprites, so moving one between
 * zones is just a CSS transform transition.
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

export const pose = (x: number, y: number, rot = 0, scale = 1, z = 0): Pose => ({ x, y, rot, scale, z });

export interface StageSprite {
  key: string;
  card: Card | null; // null = hidden card back
  faceUp: boolean;
  pose: Pose;
  /** Where the card appears from the first time it is shown. */
  spawn?: { pose: Pose; faceUp: boolean; delay: number };
  zone: string;
}
