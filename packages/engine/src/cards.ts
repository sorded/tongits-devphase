/**
 * A card is an integer 0..51: suit * 13 + (rank - 1).
 * Integers keep state tiny, serialisable and cheap to compare.
 */
export type Card = number;

/** 0 = clubs, 1 = diamonds, 2 = hearts, 3 = spades */
export type Suit = 0 | 1 | 2 | 3;

/** 1 = ace … 13 = king */
export type Rank = number;

export const SUIT_LETTERS = ['C', 'D', 'H', 'S'] as const;
export const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'] as const;
export const RANK_LABELS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;

export const rankOf = (c: Card): Rank => (c % 13) + 1;
export const suitOf = (c: Card): Suit => Math.floor(c / 13) as Suit;
export const makeCard = (rank: Rank, suit: Suit): Card => suit * 13 + (rank - 1);
export const isRed = (c: Card): boolean => suitOf(c) === 1 || suitOf(c) === 2;

/** Tongits point value: A = 1, 2–10 face value, J/Q/K = 10. */
export const cardPoints = (c: Card): number => Math.min(rankOf(c), 10);
export const handPoints = (cards: readonly Card[]): number =>
  cards.reduce((sum, c) => sum + cardPoints(c), 0);

export const cardLabel = (c: Card): string => `${RANK_LABELS[rankOf(c)]}${SUIT_SYMBOLS[suitOf(c)]}`;

/** Parse "AS", "10H", "kd", "7c" → Card. Handy for tests and debugging. */
export function parseCard(s: string): Card {
  const m = /^(A|K|Q|J|10|[2-9])([CDHS])$/i.exec(s.trim());
  if (!m) throw new Error(`Bad card: ${s}`);
  const rankStr = m[1]!.toUpperCase();
  const rank = RANK_LABELS.indexOf(rankStr as (typeof RANK_LABELS)[number]);
  const suit = SUIT_LETTERS.indexOf(m[2]!.toUpperCase() as (typeof SUIT_LETTERS)[number]) as Suit;
  return makeCard(rank, suit);
}
export const parseCards = (s: string): Card[] => s.split(/\s+/).filter(Boolean).map(parseCard);

export const fullDeck = (): Card[] => Array.from({ length: 52 }, (_, i) => i);

/** Sort for display: by suit then rank, or by rank then suit. */
export function sortCards(cards: readonly Card[], by: 'suit' | 'rank' = 'suit'): Card[] {
  return [...cards].sort((a, b) =>
    by === 'suit'
      ? suitOf(a) - suitOf(b) || rankOf(a) - rankOf(b)
      : rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b),
  );
}
