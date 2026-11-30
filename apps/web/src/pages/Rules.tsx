import { DEFAULT_TONGITS_OPTIONS, parseCards } from '@cardhub/engine';
import { MiniCard } from '../ui/Card';

const Cards = ({ s }: { s: string }) => (
  <span className="rule-cards">
    {parseCards(s).map((c) => (
      <MiniCard key={c} card={c} />
    ))}
  </span>
);

export function Rules() {
  const o = DEFAULT_TONGITS_OPTIONS;
  return (
    <div className="page narrow rules">
      <div className="eyebrow">House rules</div>
      <h1>How to play Tongits</h1>
      <p className="lede">
        Three players, one 52-card deck, no jokers. The dealer gets 13 cards, everyone else 12, and the rest form the
        stock. Get rid of your cards, or be holding the fewest points when the round ends.
      </p>

      <h2>Melds</h2>
      <div className="rule-grid">
        <div>
          <h3>Set</h3>
          <p>Three or four cards of the same rank.</p>
          <Cards s="8S 8H 8D" />
        </div>
        <div>
          <h3>Run</h3>
          <p>Three or more in a row, same suit. Aces are low only (A‑2‑3 yes, Q‑K‑A no).</p>
          <Cards s="4C 5C 6C 7C" />
        </div>
      </div>

      <h2>Your turn</h2>
      <ol>
        <li>
          <strong>Draw</strong> the top card of the stock, <em>or</em> take the top discard, but only if you lay it down
          in a meld straight away. Select the hand cards that go with it, then click the discard. (Click it with nothing
          selected and we’ll pick the best combination.)
        </li>
        <li>
          <strong>Lay down</strong> any melds you like, and <strong>sapaw</strong>: add cards to any exposed meld,
          yours or a rival’s. Select the cards, then click the glowing meld.
        </li>
        <li>
          <strong>Discard</strong> one card to end your turn. Double‑clicking a card discards it. You can’t throw a
          card that fits a meld on the table (yours or a rival’s): it has to be laid off instead. Those cards wear a{' '}
          <strong>sapaw</strong> tag.
        </li>
      </ol>
      <p className="dealer-note">The dealer starts with 13 cards and skips the first draw.</p>
      <p>
        <strong>Groups:</strong> melds in your hand sit together in a teal tray marked “0 pts”. Auto-group finds them
        for you after every draw; you can also select cards that form a meld and press <strong>Group</strong>, or ✕ a
        tray to break it up. Click a tray’s label to select the whole group, then Meld to lay it down.
      </p>

      <h2>How a round ends</h2>
      <div className="rule-grid three">
        <div>
          <h3>Tongits</h3>
          <p>
            Go out with no unmatched cards left and you win on the spot, with a bonus from each player. When everything
            but one card is in melds, press <strong>Tongits!</strong>, or just drop that last card: your melds go down
            for you.
          </p>
        </div>
        <div>
          <h3>Draw</h3>
          <p>
            At the start of your turn, if you have an exposed meld, you may <strong>call Draw</strong>. Each rival with
            an exposed meld (or a special set in hand) chooses to <strong>fight</strong> or <strong>fold</strong>. The
            lowest hand among the caller and the fighters wins. On a tie the <strong>fighter</strong> wins; if the
            caller and both fighters all tie, the player right after the caller wins.
          </p>
        </div>
        <div>
          <h3>Stock runs out</h3>
          <p>
            The lowest hand wins. Players with no exposed meld are <strong>burned</strong> and can’t win unless
            everyone is.
          </p>
        </div>
      </div>

      <h2>What your hand is worth</h2>
      <p>
        When the round ends by Draw or by the stock running out, only your <strong>loose cards</strong> count. Melds
        still in your hand are worth nothing, so 7♥ 8♥ 9♥ K♠ counts as 10. You’re still burned if you never laid a
        meld down, though.
      </p>

      <h2>Special sets</h2>
      <p>
        Quietly holding a <strong>special set</strong> in your hand keeps you from being burned, even if you never laid
        a meld down. A special set is <strong>four of a kind</strong>, or a <strong>run of 5 or more</strong> in one
        suit (ace is low, so 10 J Q K A doesn’t count). With one you can still win when the stock runs out, you skip
        the burned penalty, and you can fight a Draw call. Nobody else is told: your seat still shows “no meld”.
      </p>

      <h2>Turn clock</h2>
      <p>
        With other people at the table, each turn has a <strong>30-second</strong> clock. If it runs out, the game draws
        for you if you haven’t yet, then throws your most expensive loose card (cards in a meld are safe). Answering a
        Draw call gets 20 seconds; time out and you fold. Games against bots have no clock.
      </p>

      <h2>Who can call Draw</h2>
      <p>
        You need at least one exposed meld. If someone lays off on one of your melds, you’re{' '}
        <strong>blocked</strong> from calling Draw on your next turn.
      </p>

      <h2>Points</h2>
      <p>
        Ace is 1, number cards are face value, and J, Q and K are 10. Scores are just for fun. Each loser pays the
        winner:
      </p>
      <ul className="scoring">
        <li>
          <span>Base</span>
          <strong>{o.basePoints}</strong>
        </li>
        <li>
          <span>Tongits bonus</span>
          <strong>+{o.tongitsBonus}</strong>
        </li>
        <li>
          <span>Burned (no meld)</span>
          <strong>+{o.burnedPenalty}</strong>
        </li>
        <li>
          <span>Lost a Draw fight</span>
          <strong>+{o.fightLossPenalty}</strong>
        </li>
      </ul>
      <p className="muted">The round’s winner deals the next one.</p>
    </div>
  );
}
