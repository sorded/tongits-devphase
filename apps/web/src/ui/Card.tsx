import { type Card, RANK_LABELS, isRed, rankOf, suitOf } from '@cardhub/engine';
import type { CSSProperties } from 'react';

/** Hand-drawn suit shapes on a 100×100 grid, so every browser renders them the same. */
export function SuitIcon({ suit, className, style }: { suit: number; className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 100 100" className={className} style={style} aria-hidden="true">
      {suit === 0 && (
        <g>
          <circle cx="50" cy="27" r="21" />
          <circle cx="26" cy="56" r="21" />
          <circle cx="74" cy="56" r="21" />
          <path d="M44 50 L56 50 L58 78 C59 88 64 93 70 96 L30 96 C36 93 41 88 42 78 Z" />
        </g>
      )}
      {suit === 1 && <path d="M50 2 C60 20 74 36 90 50 C74 64 60 80 50 98 C40 80 26 64 10 50 C26 36 40 20 50 2 Z" />}
      {suit === 2 && (
        <path d="M50 92 C22 70 4 52 4 31 C4 15 16 5 30 5 C40 5 47 11 50 19 C53 11 60 5 70 5 C84 5 96 15 96 31 C96 52 78 70 50 92 Z" />
      )}
      {suit === 3 && (
        <path d="M50 3 C63 22 94 38 94 61 C94 75 84 83 72 83 C64 83 57 79 54 72 C55 84 60 91 68 96 L32 96 C40 91 45 84 46 72 C43 79 36 83 28 83 C16 83 6 75 6 61 C6 38 37 22 50 3 Z" />
      )}
    </svg>
  );
}

const FACE_TITLES: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K' };

/** A card face. Size comes from the parent via --cw / --ch. */
export function CardFace({ card }: { card: Card }) {
  const rank = rankOf(card);
  const suit = suitOf(card);
  const label = RANK_LABELS[rank];
  const face = FACE_TITLES[rank];
  return (
    <div className={`face ${isRed(card) ? 'red' : 'black'} ${face ? 'court' : ''} ${rank === 1 ? 'ace' : ''}`}>
      <div className="index tl">
        <span className="rank">{label}</span>
        <SuitIcon suit={suit} className="pip" />
      </div>
      <div className="index br">
        <span className="rank">{label}</span>
        <SuitIcon suit={suit} className="pip" />
      </div>
      {face ? (
        <div className="court-panel">
          <span className="court-letter">{face}</span>
          <SuitIcon suit={suit} className="court-pip" />
        </div>
      ) : (
        <SuitIcon suit={suit} className="center-pip" />
      )}
    </div>
  );
}

export function CardBack() {
  return (
    <div className="back">
      <div className="back-medallion">
        <SuitIcon suit={3} />
      </div>
    </div>
  );
}

/** A two-sided card that flips when `faceUp` changes. `card` may be unknown (hidden). */
export function CardView({ card, faceUp }: { card: Card | null; faceUp: boolean }) {
  return (
    <div className={`card ${faceUp && card !== null ? 'up' : 'down'}`}>
      <div className="card-inner">
        <div className="card-side card-front">{card !== null && <CardFace card={card} />}</div>
        <div className="card-side card-rear">
          <CardBack />
        </div>
      </div>
    </div>
  );
}

/** Small static card for lists (results, rules). */
export function MiniCard({ card, className }: { card: Card; className?: string }) {
  return (
    <div className={`card mini up ${className ?? ''}`}>
      <div className="card-inner">
        <div className="card-side card-front">
          <CardFace card={card} />
        </div>
      </div>
    </div>
  );
}
