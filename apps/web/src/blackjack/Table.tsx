import type { BjHandView, BlackjackEvent, BlackjackMoveType, BlackjackView, HandOutcome } from '@cardhub/engine';
import { EMOTES, type RoomInfo } from '@cardhub/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type EmoteBubble, type EventBatch, send, sendMove } from '../lib/net';
import { sfx } from '../lib/sound';
import {
  EMOTE_TEXT,
  SpriteView,
  TurnBanner,
  fmtPoints,
  hueFor,
  initials,
  seatName,
  useNow,
  useStageScale,
  useTurnBanner,
} from '../ui/table-kit';
import { DEALER, POS, SHOE, TRAY, dealDelays, layoutBlackjack, posOf } from './layout';

interface Props {
  room: RoomInfo;
  view: BlackjackView;
  batch: EventBatch<BlackjackEvent>;
  emotes: EmoteBubble[];
}

const MOVE_LABEL: Record<Exclude<BlackjackMoveType, 'insurance'>, { label: string; key: string }> = {
  hit: { label: 'Hit', key: 'H' },
  stand: { label: 'Stand', key: 'S' },
  double: { label: 'Double', key: 'D' },
  split: { label: 'Split', key: 'P' },
  surrender: { label: 'Surrender', key: 'R' },
};

const OUTCOME_TEXT: Record<HandOutcome, string> = {
  blackjack: 'Blackjack',
  win: 'Win',
  push: 'Push',
  lose: 'Lose',
  bust: 'Bust',
  surrender: 'Surrendered',
};

function handLabel(h: BjHandView) {
  if (h.surrendered) return 'Surrendered';
  if (h.blackjack) return 'Blackjack';
  if (h.bust) return `Bust · ${h.total}`;
  return h.soft && h.total < 21 ? `Soft ${h.total}` : String(h.total);
}

export function BlackjackTable({ room, view, batch, emotes }: Props) {
  const you = view.you;
  const stageWrap = useRef<HTMLDivElement>(null);
  const scale = useStageScale(stageWrap);
  const [emoteOpen, setEmoteOpen] = useState(false);
  const [callout, setCallout] = useState<{ id: number; text: string; tone: string } | null>(null);

  // ── whose move is it? ──
  const mine = you !== null ? view.players[you] : null;
  const insuranceAsk = view.moves.includes('insurance');
  const myTurn = view.phase === 'play' && view.turn?.seat === you && you !== null;
  const waitingOnMe = myTurn || insuranceAsk;
  const banner = useTurnBanner(waitingOnMe, insuranceAsk ? 'Insurance?' : 'Your turn');
  const actor =
    view.phase === 'insurance' ? view.insurancePending[0] : view.phase === 'play' ? view.turn?.seat : undefined;

  // ── sounds and callouts for each update ──
  useEffect(() => {
    let say: { text: string; tone: string } | null = null;
    for (const e of batch.events) {
      switch (e.type) {
        case 'deal':
          sfx.deal(e.seats.length * 2 + 2);
          break;
        case 'card':
          sfx.draw();
          break;
        case 'shuffle':
          say = { text: 'Shuffling the shoe', tone: 'muted' };
          break;
        case 'turn':
          if (e.seat === you) sfx.yourTurn();
          break;
        case 'roundOver': {
          const r = e.result;
          const d = you !== null ? r.seats[you]?.delta : undefined;
          if (d !== undefined) (d >= 0 ? sfx.win : sfx.lose)();
          if (r.dealerBlackjack) say = { text: 'Dealer blackjack', tone: 'rose' };
          else if (d !== undefined && r.seats[you!]!.hands.some((h) => h.outcome === 'blackjack'))
            say = { text: 'Blackjack!', tone: 'gold' };
          else if (r.dealerBust) say = { text: 'Dealer busts', tone: 'gold' };
          else if (d !== undefined) say = d > 0 ? { text: `You win ${fmtPoints(d)}`, tone: 'gold' } : d < 0 ? { text: 'House wins', tone: 'rose' } : { text: 'Push', tone: 'muted' };
          break;
        }
      }
    }
    if (say) setCallout({ id: batch.id, ...say });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batch.id]);
  useEffect(() => {
    if (!callout) return;
    const t = setTimeout(() => setCallout((c) => (c?.id === callout.id ? null : c)), 1900);
    return () => clearTimeout(t);
  }, [callout]);

  // ── actions ──
  const act = (type: BlackjackMoveType, take?: boolean) => {
    if (type === 'insurance') return sendMove({ type: 'insurance', take: !!take });
    if (view.moves.includes(type)) sendMove({ type });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const key = e.key.toUpperCase();
      if (insuranceAsk && (key === 'Y' || key === 'N')) return act('insurance', key === 'Y');
      const hit = (Object.keys(MOVE_LABEL) as (keyof typeof MOVE_LABEL)[]).find((m) => MOVE_LABEL[m].key === key);
      if (hit) act(hit);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ── layout ──
  const delays = useMemo(() => dealDelays(view, batch.events), [batch.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const dealing = batch.events.some((e) => e.type === 'deal');
  const { sprites, boxes } = layoutBlackjack(view, { delays, dealing });
  const r = view.result;
  const over = view.phase === 'over' && r !== null;

  const deadlineActive = room.deadline !== null && room.status === 'playing';
  const now = useNow(deadlineActive);
  const iAmAway = you !== null && room.seats[you]?.kind === 'human' && (room.seats[you] as { away: boolean }).away;

  return (
    <div className="stage-wrap" ref={stageWrap} onClick={() => setEmoteOpen(false)}>
      <div className="stage bj" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <div className="felt">
          <div className="bj-felt-text">
            <span className="bj-pays">Blackjack pays 3 to 2</span>
            <span className="bj-rules">Dealer stands on all 17s · Insurance pays 2 to 1</span>
          </div>
        </div>
        {waitingOnMe && <div className={`turn-glow ${insuranceAsk ? 'fight' : ''}`} aria-hidden="true" />}

        <div className="pile-label" style={{ left: SHOE.x, top: SHOE.y + 72 }}>
          Shoe · {view.shoeCount}
        </div>
        <div className="pile-label" style={{ left: TRAY.x, top: TRAY.y + 72 }}>
          Discards
        </div>

        {/* dealer */}
        <div className="bj-dealer-label" style={{ left: DEALER.x, top: DEALER.y - 98 }}>
          Dealer
          {view.dealer.length > 0 && (
            <span className={`bj-total ${over && r!.dealerBust ? 'bust' : ''}`}>
              {over && r!.dealerBlackjack
                ? 'Blackjack'
                : over && r!.dealerBust
                  ? `Bust · ${r!.dealerTotal}`
                  : view.dealer.includes(null)
                    ? `Showing ${view.dealerTotal === 11 ? 'A' : view.dealerTotal}`
                    : view.dealerSoft && view.dealerTotal < 21
                      ? `Soft ${view.dealerTotal}`
                      : view.dealerTotal}
            </span>
          )}
        </div>

        {sprites.map((s) => (
          <SpriteView key={s.key} s={s} />
        ))}

        {/* each hand: an outline while it's being played, its total, and how it ended */}
        {boxes.map((b) => {
          const h = view.players[b.seat]!.hands[b.hand]!;
          const active = view.phase === 'play' && view.turn?.seat === b.seat && view.turn.hand === b.hand;
          const res = over ? r!.seats[b.seat]?.hands[b.hand] : undefined;
          return (
            <div key={`${b.seat}-${b.hand}`}>
              {active && (
                <div
                  className="bj-active"
                  style={{ left: b.x - b.w / 2 - 10, top: b.top - 10, width: b.w + 20, height: b.bottom - b.top + 20 }}
                />
              )}
              <div
                className={`bj-total hand ${res ? `res-${res.outcome}` : h.bust ? 'bust' : h.blackjack ? 'bj' : ''}`}
                style={{ left: b.x, top: b.top - 20 * Math.max(1, b.scale) }}
              >
                {res ? `${OUTCOME_TEXT[res.outcome]} ${res.delta !== 0 ? fmtPoints(res.delta) : ''}` : handLabel(h)}
              </div>
              {h.stake === 2 && (
                <div className="bj-chip" style={{ left: b.x + b.w / 2 + 4, top: b.bottom - 18 }} title="Doubled">
                  ×2
                </div>
              )}
            </div>
          );
        })}

        {/* seats */}
        {room.seats.map((info, seat) => {
          const spot = POS[posOf(seat, you)]!;
          if (info.kind === 'empty') {
            const amHost = you !== null && room.hostId === (room.seats[you] as { userId?: number }).userId;
            return (
              <div key={seat} className="bj-open-seat" style={{ left: spot.x, top: spot.plateY }}>
                <span>Open seat</span>
                {you === null && (
                  <button className="btn small gold" onClick={() => send({ t: 'joinRoom', code: room.code })}>
                    Sit here
                  </button>
                )}
                {amHost && (
                  <button className="btn small ghost" onClick={() => send({ t: 'addBot', seat, level: 'normal' })}>
                    Add a bot
                  </button>
                )}
              </div>
            );
          }
          const p = view.players[seat];
          const score = room.scores[seat] ?? 0;
          const active = actor === seat;
          const remaining = active && deadlineActive ? Math.max(0, room.deadline! - now) : null;
          const emote = emotes.filter((e) => e.seat === seat).at(-1);
          const ins = p?.insurance;
          return (
            <div
              key={seat}
              className={`plate bj-plate ${posOf(seat, you) === 2 && you !== null ? 'me' : ''} ${active ? 'active' : ''}`}
              style={{ left: spot.x, top: spot.plateY, ['--hue' as string]: hueFor(info.name) }}
            >
              <div className="avatar">{initials(info.name)}</div>
              <div className="plate-body">
                <div className="plate-name">
                  {seat === you ? `${info.name} (you)` : info.name}
                  {info.kind === 'bot' && <span className="tag">bot</span>}
                  {info.kind === 'human' && info.away && <span className="tag warn">away</span>}
                  {info.kind === 'human' && !info.connected && <span className="tag warn">offline</span>}
                </div>
                <div className="plate-meta">
                  <span className={`score ${score > 0 ? 'pos' : score < 0 ? 'neg' : ''}`}>{fmtPoints(score)}</span>
                  {!p && <span className="tag">next hand</span>}
                  {ins === true && <span className="tag ok">insured</span>}
                  {over && r!.seats[seat] && (
                    <span className={`bj-delta ${r!.seats[seat]!.delta > 0 ? 'pos' : r!.seats[seat]!.delta < 0 ? 'neg' : ''}`}>
                      {fmtPoints(r!.seats[seat]!.delta)}
                    </span>
                  )}
                </div>
                {remaining !== null && room.clockMs && (
                  <div className={`clock ${remaining < 10_000 ? 'low' : ''}`}>
                    <div className="clock-fill" style={{ width: `${Math.min(100, (remaining / room.clockMs) * 100)}%` }} />
                    <span>{Math.ceil(remaining / 1000)}s</span>
                  </div>
                )}
              </div>
              {emote && (
                <div key={emote.id} className="bubble">
                  {EMOTE_TEXT[emote.emote]}
                </div>
              )}
            </div>
          );
        })}

        <div className="round-chip">Hand {view.handNumber}</div>

        {/* action bar: your moves, the insurance offer, or the next-hand button */}
        <div className="bj-actions" onClick={(e) => e.stopPropagation()}>
          {over ? (
            <NextHand room={room} you={you} />
          ) : insuranceAsk ? (
            <>
              <span className="bj-prompt">Dealer shows an ace. Insurance for ½ point?</span>
              <button className="btn gold" onClick={() => act('insurance', true)}>
                Take insurance <kbd>Y</kbd>
              </button>
              <button className="btn" onClick={() => act('insurance', false)}>
                No thanks <kbd>N</kbd>
              </button>
            </>
          ) : myTurn ? (
            (Object.keys(MOVE_LABEL) as (keyof typeof MOVE_LABEL)[]).map((m) => (
              <button
                key={m}
                className={`btn ${m === 'hit' ? 'gold' : m === 'surrender' ? 'rose' : ''}`}
                disabled={!view.moves.includes(m)}
                onClick={() => act(m)}
              >
                {MOVE_LABEL[m].label} <kbd>{MOVE_LABEL[m].key}</kbd>
              </button>
            ))
          ) : (
            <span className="bj-prompt">
              {you !== null && !mine
                ? 'You’re dealt in from the next hand.'
                : actor !== undefined
                  ? view.phase === 'insurance'
                    ? `${seatName(room, actor, you)} is deciding on insurance…`
                    : `${seatName(room, actor, you)} to play…`
                  : 'Dealer’s turn…'}
            </span>
          )}
        </div>

        {/* emotes */}
        {you !== null && (
          <div className="emote-anchor" onClick={(e) => e.stopPropagation()}>
            <button className="emote-btn" onClick={() => setEmoteOpen(!emoteOpen)} aria-label="Emotes">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 5h16v10H9l-5 4z" />
              </svg>
            </button>
            {emoteOpen && (
              <div className="emote-menu">
                {EMOTES.map((e) => (
                  <button
                    key={e}
                    onClick={() => {
                      send({ t: 'emote', emote: e });
                      setEmoteOpen(false);
                    }}
                  >
                    {EMOTE_TEXT[e]}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {callout && (
          <div key={callout.id} className={`callout tone-${callout.tone}`}>
            {callout.text}
          </div>
        )}
        <TurnBanner banner={banner} />

        {iAmAway && room.status === 'playing' && (
          <div className="away-banner">
            You dropped out, so the house has been playing for you.
            <button className="btn gold" onClick={() => send({ t: 'back' })}>
              I’m back
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function NextHand({ room, you }: { room: RoomInfo; you: number | null }) {
  if (you === null) return <span className="bj-prompt">Next hand deals when the players are ready.</span>;
  const ready = room.ready[you];
  const waitingOn = room.seats
    .map((s, i) => (!room.ready[i] && s.kind === 'human' && i !== you ? s.name : null))
    .filter(Boolean);
  return (
    <>
      <button className="btn gold big" disabled={ready} onClick={() => send({ t: 'ready' })}>
        {ready ? 'Ready' : 'Deal next hand'}
      </button>
      {ready && waitingOn.length > 0 && <span className="bj-prompt">Waiting for {waitingOn.join(', ')}…</span>}
    </>
  );
}
