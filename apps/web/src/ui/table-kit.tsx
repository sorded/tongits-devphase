import type { Emote, RoomInfo } from '@cardhub/protocol';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CardView } from './Card';
import { CARD_H, CARD_W, H, type StageSprite, W } from './stage';

/** Pieces every table shares: stage scaling, card sprites, clocks, avatars and the "your move" cues. */

export const EMOTE_TEXT: Record<Emote, string> = {
  nice: 'Nice one!',
  gg: 'GG',
  wow: 'Whoa!',
  haha: 'Haha',
  hurry: 'Tick tock…',
  oops: 'Oops',
  fire: 'On fire!',
  cry: 'Unlucky…',
};

/** Scale factor that fits the 1600×900 stage inside the wrapper element. */
export function useStageScale(ref: React.RefObject<HTMLDivElement>) {
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(Math.min(el.clientWidth / W, el.clientHeight / H)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return scale;
}

/** The current time, ticking 4× a second while `active`. */
export function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** A boolean setting remembered in localStorage. */
export function useStoredBool(key: string, initial: boolean) {
  const [v, setV] = useState(() => {
    const s = localStorage.getItem(key);
    return s === null ? initial : s === '1';
  });
  return [v, (next: boolean) => (localStorage.setItem(key, next ? '1' : '0'), setV(next))] as const;
}

export function seatName(room: RoomInfo, seat: number, you: number | null) {
  if (seat === you) return 'You';
  const s = room.seats[seat];
  return s && s.kind !== 'empty' ? s.name : `Seat ${seat + 1}`;
}

const AVATAR_HUES = [12, 38, 152, 188, 215, 268, 320, 350];
export function hueFor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length]!;
}
export function initials(name: string) {
  const parts = name.replace(/\(bot\)/i, '').trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? (parts[1]?.[0] ?? '') : '')).toUpperCase();
}

/** One card on the stage. It flies in from its spawn pose the first time, then glides between poses. */
export const SpriteView = memo(function SpriteView(props: {
  s: StageSprite;
  className?: string;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onPointerDown?: (e: React.PointerEvent) => void;
}) {
  const { s } = props;
  const [arrived, setArrived] = useState(!s.spawn);
  const mountedAt = useRef(performance.now());
  useLayoutEffect(() => {
    if (arrived) return;
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setArrived(true));
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const p = arrived ? s.pose : s.spawn!.pose;
  const faceUp = arrived ? s.faceUp : s.spawn!.faceUp;
  // The spawn delay staggers only the first flight (the deal), never later moves.
  const delay = s.spawn && performance.now() - mountedAt.current < 100 ? s.spawn.delay : 0;
  return (
    <div
      className={`sprite zone-${s.zone} ${props.className ?? ''}`}
      style={{
        transform: `translate(${p.x - CARD_W / 2}px, ${p.y - CARD_H / 2}px) rotate(${p.rot}deg) scale(${p.scale})`,
        zIndex: p.z,
        transitionDelay: `${delay}ms`,
        ['--flip-delay' as string]: `${delay + 120}ms`,
      }}
      onClick={props.onClick}
      onDoubleClick={props.onDoubleClick}
      onPointerDown={props.onPointerDown}
    >
      <div className="lift">
        <CardView card={s.card} faceUp={faceUp} />
      </div>
    </div>
  );
});

/**
 * "It's your move" cue: a big banner when the game starts waiting on you
 * (about 1.5s), with the text for what you're being asked.
 */
export function useTurnBanner(waitingOnMe: boolean, text: string, alert = false) {
  const [banner, setBanner] = useState<{ id: number; text: string; alert: boolean } | null>(null);
  const was = useRef(false);
  useEffect(() => {
    if (waitingOnMe && !was.current) setBanner({ id: Date.now(), text, alert });
    was.current = waitingOnMe;
  }, [waitingOnMe, text, alert]);
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner((b) => (b?.id === banner.id ? null : b)), 1500);
    return () => clearTimeout(t);
  }, [banner]);
  return banner;
}

export function TurnBanner({ banner }: { banner: { id: number; text: string; alert: boolean } | null }) {
  if (!banner) return null;
  return (
    <div key={banner.id} className={`turn-banner ${banner.alert ? 'fight' : ''}`} role="status">
      {banner.text}
    </div>
  );
}

/** Points with halves (Blackjack pays 3:2), signed: "+1.5", "−1", "0". */
export function fmtPoints(n: number, signed = true) {
  const abs = Math.abs(n);
  const body = Number.isInteger(abs) ? String(abs) : abs.toFixed(1);
  if (n === 0) return '0';
  return n > 0 ? (signed ? `+${body}` : body) : `−${body}`;
}
