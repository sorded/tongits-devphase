/**
 * The contract every game in the hub implements. The server and the offline
 * client both drive games exclusively through this interface, so adding
 * Pusoy, Blackjack or Poker later means writing a new module, not new plumbing.
 */
export interface GameModule<State, Move, View, Event, Options = unknown> {
  readonly id: string;
  readonly displayName: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;

  setup(args: { seed: number; numPlayers: number; options?: Partial<Options>; dealer?: number }): State;

  /** null if the move is legal, otherwise a human-readable reason. */
  validate(state: State, seat: number, move: Move): string | null;

  /** Pure: returns a new state plus the events that happened (for animation). Throws on illegal moves. */
  apply(state: State, seat: number, move: Move): { state: State; events: Event[] };

  /** Seats that are currently allowed to act. */
  actors(state: State): number[];

  isOver(state: State): boolean;

  /** What a given seat may see. `null` = spectator. Never leaks hidden information. */
  viewFor(state: State, seat: number | null): View;

  /** Strip private info from an event for a given viewer. */
  redactEvent(event: Event, seat: number | null): Event;
}

export class IllegalMoveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IllegalMoveError';
  }
}
