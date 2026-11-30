import type { BlackjackEvent, BotLevel, TongitsEvent } from '@cardhub/engine';
import { GAMES, type RoomInfo } from '@cardhub/protocol';
import { useEffect, useState } from 'react';
import { BlackjackTable } from '../blackjack/Table';
import { type EventBatch, send, toast, useNet } from '../lib/net';
import { navigate } from '../lib/router';
import { TongitsTable } from '../tongits/Table';
import { hueFor, initials } from '../ui/table-kit';

export function RoomPage({ code }: { code: string }) {
  const net = useNet();
  const room = net.room?.code === code ? net.room : null;
  const [asked, setAsked] = useState(false);

  // Arriving by link: ask to sit at this table once we're connected.
  useEffect(() => {
    if (!net.online || room || asked) return;
    setAsked(true);
    send({ t: 'joinRoom', code });
  }, [net.online, room, asked, code]);

  // The server said no (bad code) or we left: go home.
  useEffect(() => {
    if (asked && net.toast?.tone === 'error' && !room && /No table/.test(net.toast.message)) {
      navigate({ page: 'home' }, true);
    }
  }, [asked, net.toast, room]);

  if (!room) {
    return (
      <div className="center-note">
        <div className="spinner" />
        Finding table {code}…
      </div>
    );
  }

  const leave = () => {
    send({ t: 'leaveRoom' });
    navigate({ page: 'home' });
  };

  if (room.status === 'lobby') return <Lobby room={room} myId={net.user?.id ?? -1} onLeave={leave} />;

  return (
    <div className="table-page">
      <div className="table-bar">
        <span className="muted">
          Table <code className="code">{room.code}</code>
          {room.spectators > 0 && <> · {room.spectators} watching</>}
          {room.you === null && <> · you’re watching</>}
        </span>
        <button className="btn ghost small" onClick={leave}>
          Leave table
        </button>
      </div>
      {net.view?.game === 'tongits' && room.game === 'tongits' ? (
        <TongitsTable
          room={room}
          view={net.view}
          batch={net.batch as EventBatch<TongitsEvent>}
          emotes={net.emotes}
        />
      ) : net.view?.game === 'blackjack' && room.game === 'blackjack' ? (
        <BlackjackTable
          room={room}
          view={net.view}
          batch={net.batch as EventBatch<BlackjackEvent>}
          emotes={net.emotes}
        />
      ) : (
        <div className="center-note">
          <div className="spinner" />
          Shuffling…
        </div>
      )}
    </div>
  );
}

function Lobby({ room, myId, onLeave }: { room: RoomInfo; myId: number; onLeave: () => void }) {
  const isHost = room.hostId === myId;
  const link = `${location.origin}${location.pathname}#/room/${room.code}`;
  const game = GAMES[room.game];
  const filled = room.seats.filter((s) => s.kind !== 'empty').length;
  const canStart = filled >= game.minToStart;
  const needsFull = game.minToStart >= game.seats;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast('Invite link copied.');
    } catch {
      toast(link);
    }
  };

  return (
    <div className="lobby">
      <div className="lobby-head">
        <div className="eyebrow">Private table · {game.name}</div>
        <h1>
          Table <span className="code-big">{room.code}</span>
        </h1>
        <p className="muted">Friends join with this code, or send them the link.</p>
        <div className="row">
          <button className="btn gold" onClick={copy}>
            Copy invite link
          </button>
          <button className="btn ghost" onClick={onLeave}>
            Leave
          </button>
        </div>
      </div>

      <div className={`seats seats-${room.seats.length}`}>
        {room.seats.map((s, i) => (
          <div key={i} className={`seat-card ${s.kind}`}>
            <div className="seat-num">Seat {i + 1}</div>
            {s.kind === 'empty' ? (
              <>
                <div className="avatar empty">?</div>
                <div className="seat-name muted">Open seat</div>
                {isHost && <BotPicker onPick={(level) => send({ t: 'addBot', seat: i, level })} />}
              </>
            ) : (
              <>
                <div className="avatar" style={{ ['--hue' as string]: hueFor(s.name) }}>
                  {initials(s.name)}
                </div>
                <div className="seat-name">
                  {s.name}
                  {s.kind === 'human' && s.userId === room.hostId && <span className="tag ok">host</span>}
                  {s.kind === 'human' && s.userId === myId && <span className="tag">you</span>}
                  {s.kind === 'bot' && <span className="tag">bot · {s.level}</span>}
                  {s.kind === 'human' && !s.connected && <span className="tag warn">offline</span>}
                </div>
                {isHost && !(s.kind === 'human' && s.userId === myId) && (
                  <button className="link" onClick={() => send({ t: 'clearSeat', seat: i })}>
                    {s.kind === 'bot' ? 'Remove bot' : 'Move to rail'}
                  </button>
                )}
              </>
            )}
          </div>
        ))}
      </div>

      <div className="lobby-foot">
        {isHost ? (
          <>
            <button className="btn gold big" disabled={!canStart} onClick={() => send({ t: 'start' })}>
              {canStart ? 'Shuffle up and deal' : needsFull ? 'Fill every seat to start' : 'Waiting for players'}
            </button>
            {!needsFull && (
              <p className="muted">
                Deal whenever you’re ready. Anyone who joins later sits in an open seat and is dealt in from the next
                hand.
              </p>
            )}
          </>
        ) : (
          <p className="muted">Waiting for the host to start…</p>
        )}
        {room.spectators > 0 && <p className="muted">{room.spectators} on the rail, watching.</p>}
      </div>
    </div>
  );
}

function BotPicker({ onPick }: { onPick: (l: BotLevel) => void }) {
  return (
    <div className="bot-picker">
      <span className="muted">Add a bot</span>
      {(['easy', 'normal', 'sharp'] as const).map((l) => (
        <button key={l} className="btn small ghost" onClick={() => onPick(l)}>
          {l}
        </button>
      ))}
    </div>
  );
}
