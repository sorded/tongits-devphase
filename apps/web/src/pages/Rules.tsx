import { DEFAULT_TONGITS_OPTIONS, parseCards } from '@cardhub/engine';
import { MiniCard } from '../ui/Card';
import { GameTabs, useGamePick } from './Home';

const Cards = ({ s }: { s: string }) => (
  <span className="rule-cards">
    {parseCards(s).map((c) => (
      <MiniCard key={c} card={c} />
    ))}
  </span>
);

export function Rules() {
  const [game, setGame] = useGamePick();
  return (
    <div className="page narrow rules">
      <div className="eyebrow">House rules</div>
      <GameTabs game={game} onPick={setGame} />
      {game === 'tongits' ? <TongitsRules /> : <BlackjackRules />}
    </div>
  );
}

function BlackjackRules() {
  return (
    <>
      <h1>How to play Blackjack</h1>
      <p className="lede">
        Up to five players, each playing their own hand against the house dealer. Get closer to 21 than the dealer
        without going over. Six decks, shuffled again once about three quarters of the shoe has been dealt.
      </p>

      <h2>Card values</h2>
      <div className="rule-grid three">
        <div>
          <h3>Number cards</h3>
          <p>Face value.</p>
          <Cards s="2D 7S 10H" />
        </div>
        <div>
          <h3>Face cards</h3>
          <p>J, Q and K are worth 10.</p>
          <Cards s="JC QH KS" />
        </div>
        <div>
          <h3>Aces</h3>
          <p>1 or 11, whichever helps. A hand counting an ace as 11 is “soft”.</p>
          <Cards s="AS 6H" />
        </div>
      </div>
      <p>
        <strong>Blackjack</strong> is an ace and a ten-value card as your first two cards. It beats every other 21 and
        pays 3 to 2.
      </p>

      <h2>Your turn</h2>
      <ul>
        <li>
          <strong>Hit</strong> (H) to take a card, <strong>Stand</strong> (S) to keep what you have. Go over 21 and you
          bust and lose, whatever the dealer does.
        </li>
        <li>
          <strong>Double</strong> (D) on your first two cards: your stake doubles and you get exactly one more card.
        </li>
        <li>
          <strong>Split</strong> (P) two cards of the same value into two hands, each with its own card. You can split
          again up to four hands, and double after splitting. Split aces get one card each, and 21 there counts as 21,
          not blackjack.
        </li>
        <li>
          <strong>Surrender</strong> (R) on your first two cards to give up the hand and lose only half. Not after a
          split.
        </li>
      </ul>
      <p>Players take turns one at a time, left to right. With other people at the table, each hand has a
        30-second clock; if it runs out, you stand.</p>

      <h2>The dealer</h2>
      <p>
        The dealer gets one card up and one face down. With an ace or a ten-value card showing, the dealer peeks: a
        dealer blackjack ends the hand at once (your blackjack pushes, everything else loses). After everyone has
        played, the dealer turns over the hole card and draws to 17, <strong>standing on all 17s</strong>, soft ones
        included.
      </p>

      <h2>Insurance</h2>
      <p>
        When the dealer shows an ace, you’re offered insurance for half a point before the peek. It pays 2 to 1 if the
        dealer has blackjack, so it breaks even against the hand you lose; otherwise you lose the half point and play
        on.
      </p>

      <h2>Points</h2>
      <p>No chips, no betting: every hand is worth one point, just for fun.</p>
      <ul className="scoring">
        <li>
          <span>Win</span>
          <strong>+1</strong>
        </li>
        <li>
          <span>Blackjack</span>
          <strong>+1.5</strong>
        </li>
        <li>
          <span>Push (tie)</span>
          <strong>0</strong>
        </li>
        <li>
          <span>Lose or bust</span>
          <strong>−1</strong>
        </li>
        <li>
          <span>Doubled hand</span>
          <strong>±2</strong>
        </li>
        <li>
          <span>Surrender</span>
          <strong>−½</strong>
        </li>
      </ul>
      <p className="muted">
        Join any open seat, even mid-game: you’re dealt in from the next hand. The host can add house bots, which play
        basic strategy.
      </p>
    </>
  );
}

function TongitsRules() {
  const o = DEFAULT_TONGITS_OPTIONS;
  return (
    <>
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
    </>
  );
}
