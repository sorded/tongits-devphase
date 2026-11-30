import {
  type Card,
  type TongitsEvent,
  type TongitsView,
  bestPartition,
  canLayOff,
  allowedDiscards,
  canGoOut,
  classifyMeld,
  findAllMelds,
  handPoints,
  orderMeld,
  sortCards,
} from '@cardhub/engine';
import { EMOTES, type Emote, type RoomInfo } from '@cardhub/protocol';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type EmoteBubble, type EventBatch, send, sendMove, toast } from '../lib/net';
import { sfx } from '../lib/sound';
import { CardView, MiniCard } from '../ui/Card';
import {
  CARD_H,
  CARD_W,
  DISCARD,
  H,
  type HandTray,
  type MeldBox,
  PLATE,
  type Rel,
  STOCK,
  type Pose,
  type Sprite,
  HAND_SCALE,
  HAND_TOP,
  HAND_X,
  HAND_Y,
  W,
  handSlots,
  layoutMelds,
  layoutTable,
  relOf,
} from './layout';
import {
  MIN_GROUP,
  type SortMode,
  dropPlan,
  isMeld,
  joinPlan,
  liveOnly,
  regroup,
  sortedGroups,
} from './groups';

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

const REASON_TEXT = { tongits: 'Tongits!', stock: 'Stock ran out', fight: 'Draw showdown' } as const;

interface Props {
  room: RoomInfo;
  view: TongitsView;
  batch: EventBatch;
  emotes: EmoteBubble[];
}

// ───────────────────────────── helpers ─────────────────────────────

function useStageScale(ref: React.RefObject<HTMLDivElement>) {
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

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function useStoredBool(key: string, initial: boolean) {
  const [v, setV] = useState(() => {
    const s = localStorage.getItem(key);
    return s === null ? initial : s === '1';
  });
  return [v, (next: boolean) => (localStorage.setItem(key, next ? '1' : '0'), setV(next))] as const;
}

function seatName(room: RoomInfo, seat: number, you: number | null) {
  if (seat === you) return 'You';
  const s = room.seats[seat];
  return s && s.kind !== 'empty' ? s.name : `Seat ${seat + 1}`;
}

/** Best way to take the discard: fewest leftover points afterwards. */
function bestPickup(hand: Card[], top: Card): Card[] | null {
  let best: { with: Card[]; after: number } | null = null;
  for (const meld of findAllMelds([...hand, top])) {
    if (!meld.includes(top)) continue;
    const used = meld.filter((c) => c !== top);
    const after = bestPartition(hand.filter((c) => !used.includes(c))).deadwoodPoints;
    if (!best || after < best.after || (after === best.after && used.length < best.with.length)) {
      best = { with: used, after };
    }
  }
  return best?.with ?? null;
}

/** What a drag would do if released here. */
type DropTarget =
  | { kind: 'discard'; ok: boolean }
  | { kind: 'sapaw'; box: MeldBox; ok: boolean }
  | { kind: 'group'; tray: HandTray }
  | { kind: 'meld'; ok: boolean }
  | { kind: 'hand' }
  | { kind: 'none' };

const SORT_LABEL: Record<SortMode, string> = { rank: 'A→K', suit: 'Suits' };

// ───────────────────────────── sprite ─────────────────────────────

const SpriteView = memo(function SpriteView(props: {
  s: Sprite;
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

// ───────────────────────────── table ─────────────────────────────

export function TongitsTable({ room, view, batch, emotes }: Props) {
  const you = view.you;
  const bottom = you ?? 0;
  const hand = useMemo(() => view.hand ?? [], [view.hand]);
  const stageWrap = useRef<HTMLDivElement>(null);
  const scale = useStageScale(stageWrap);

  const [sortMode, setSortMode] = useState<SortMode>(() =>
    localStorage.getItem('ch_sort') === 'suit' ? 'suit' : 'rank',
  );
  const [order, setOrder] = useState<Card[]>(() => sortCards(hand, sortMode));
  const stageRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ cards: Card[]; lead: Card; dx: number; dy: number; target: DropTarget } | null>(
    null,
  );
  const justDragged = useRef(false);
  const [selected, setSelected] = useState<Set<Card>>(new Set());
  const [autoGroup, setAutoGroup] = useStoredBool('ch_autogroup', true);
  const [autoSort, setAutoSort] = useStoredBool('ch_autosort', true);
  const [groups, setGroups] = useState<Card[][]>(() => (autoGroup ? regroup([], hand) : []));
  const [callout, setCallout] = useState<{ id: number; text: string; tone: string } | null>(null);
  const [turnBanner, setTurnBanner] = useState<{ id: number; text: string; fight: boolean } | null>(null);
  const wasWaiting = useRef(false);
  const [showResult, setShowResult] = useState(false);
  const [emoteOpen, setEmoteOpen] = useState(false);
  const [pileOpen, setPileOpen] = useState(false);

  // ── keep local hand order in sync with what the server says we hold ──
  const handOrder = useMemo(() => {
    const held = new Set(hand);
    const kept = order.filter((c) => held.has(c));
    return [...kept, ...hand.filter((c) => !kept.includes(c))];
  }, [order, hand]);
  const sel = useMemo(() => new Set([...selected].filter((c) => hand.includes(c))), [selected, hand]);
  const selList = handOrder.filter((c) => sel.has(c));
  // Groups only keep cards you still hold, and dissolve once they get too small.
  const liveGroups = useMemo(() => liveOnly(groups, hand), [groups, hand]);
  const grouped = useMemo(() => new Set(liveGroups.flat()), [liveGroups]);
  // Cards in a group that is a real meld move as one unit; other groups are just for organising.
  const meldGrouped = useMemo(() => new Set(liveGroups.filter(isMeld).flat()), [liveGroups]);
  const loose = handOrder.filter((c) => !grouped.has(c));

  // ── react to each server update: sounds, callouts, deal resets ──
  const origins = useMemo(() => {
    const m = new Map<Card, number>();
    for (const e of batch.events) {
      if (e.type === 'discard') m.set(e.card, e.seat);
      if (e.type === 'meld' || e.type === 'sapaw' || e.type === 'pickDiscard') e.cards.forEach((c) => m.set(c, e.seat));
    }
    return m;
  }, [batch]);
  const dealing = batch.events.some((e) => e.type === 'deal');

  useLayoutEffect(() => {
    if (dealing) {
      setOrder(sortCards(hand, sortMode));
      setGroups(autoGroup ? regroup([], hand) : []);
      setSelected(new Set());
      setShowResult(false);
    } else {
      const drew = batch.events.some((e) => e.type === 'drawStock' && e.seat === you);
      const took = batch.events.some((e) => e.type === 'pickDiscard' && e.seat === you);
      if (drew || took) {
        // New card in hand: it may complete or extend a meld.
        let next = liveOnly(groups, hand);
        if (autoGroup) next = regroup(next, hand);
        if (drew && autoSort) {
          next = sortedGroups(next, hand, sortMode);
          setOrder(sortCards(hand, sortMode));
        }
        setGroups(next);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batch.id]);

  useEffect(() => {
    let say: { text: string; tone: string } | null = null;
    const name = (s: number) => seatName(room, s, you);
    for (const e of batch.events as TongitsEvent[]) {
      switch (e.type) {
        case 'deal':
          sfx.deal(14);
          break;
        case 'drawStock':
          sfx.draw();
          break;
        case 'discard':
        case 'sapaw':
          sfx.place();
          break;
        case 'meld':
        case 'pickDiscard':
          sfx.meld();
          break;
        case 'callDraw':
          sfx.call();
          say = { text: `${name(e.seat)} called Draw!`, tone: 'gold' };
          break;
        case 'challenge':
          say = { text: `${name(e.seat)} ${e.seat === you ? 'fight' : 'fights'}!`, tone: 'rose' };
          break;
        case 'fold':
          if (!e.auto) say = { text: `${name(e.seat)} ${e.seat === you ? 'fold' : 'folds'}`, tone: 'muted' };
          break;
        case 'turn':
          if (e.seat === you) sfx.yourTurn();
          break;
        case 'roundOver': {
          const r = e.result;
          if (you !== null) (r.winner === you ? sfx.win : sfx.lose)();
          say =
            r.reason === 'tongits'
              ? { text: 'Tongits!', tone: 'gold' }
              : r.reason === 'stock'
                ? { text: 'The stock is out', tone: 'muted' }
                : { text: 'Showdown!', tone: 'rose' };
          setTimeout(() => setShowResult(true), 1400);
          break;
        }
      }
    }
    if (say) setCallout({ id: batch.id, ...say });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batch.id]);

  useEffect(() => {
    if (!callout) return;
    const t = setTimeout(() => setCallout((c) => (c?.id === callout.id ? null : c)), 1700);
    return () => clearTimeout(t);
  }, [callout]);

  // A reconnect straight into a finished round shows the results at once.
  useEffect(() => {
    if (view.phase === 'over' && batch.events.length === 0) setShowResult(true);
  }, [view.phase, batch.events.length]);

  // ── whose move is it? ──
  const me = you !== null ? view.players[you] : undefined;
  const myTurn = you !== null && view.turn === you && (view.phase === 'draw' || view.phase === 'play');
  const drawPhase = myTurn && view.phase === 'draw';
  const playPhase = myTurn && view.phase === 'play';
  const fightPending = view.phase === 'fight' ? view.fight!.pending[0] : undefined;
  const myFight = you !== null && fightPending === you;
  // The game is waiting on you: banner when it starts, glow for as long as it lasts.
  const waitingOnMe = myTurn || myFight;
  useEffect(() => {
    if (waitingOnMe && !wasWaiting.current) {
      setTurnBanner({ id: Date.now(), text: myFight ? 'Fight or fold?' : 'Your turn', fight: myFight });
    }
    wasWaiting.current = waitingOnMe;
  }, [waitingOnMe, myFight]);
  useEffect(() => {
    if (!turnBanner) return;
    const t = setTimeout(() => setTurnBanner((b) => (b?.id === turnBanner.id ? null : b)), 1500);
    return () => clearTimeout(t);
  }, [turnBanner]);
  const canCallDraw = drawPhase && !!me?.exposed && !me.fightBlocked;
  const top = view.discard.at(-1);
  const pickup = drawPhase && top !== undefined ? bestPickup(hand, top) : null;
  // Every card in your hand that could make a meld with the discard lights up.
  const pickable = useMemo(() => {
    if (!drawPhase || top === undefined) return new Set<Card>();
    const withTop = findAllMelds([...hand, top]).filter((m) => m.includes(top));
    return new Set(withTop.flat().filter((c) => c !== top));
  }, [drawPhase, top, hand]);
  const selMeld = selList.length >= 3 ? classifyMeld(selList) : null;
  const layOffTargets = playPhase && selList.length > 0 ? view.melds.filter((m) => canLayOff(m.cards, selList)) : [];
  const partition = useMemo(() => (hand.length ? bestPartition(hand) : null), [hand]);
  // Loose cards are all that count at the end; melds you're holding are free.
  const myScore = partition?.deadwoodPoints ?? 0;
  const inMelds = hand.length - (partition?.deadwood.length ?? 0);
  // Cards that fit a meld on the table have to be laid off, not thrown.
  const allowed = useMemo(() => new Set(allowedDiscards(hand, view.melds)), [hand, view.melds]);
  const blocked = new Set(playPhase ? hand.filter((c) => !allowed.has(c)) : []);
  const selBlocked = selList.length === 1 && blocked.has(selList[0]!);
  // Everything but (at most) one card is in melds: you can go out.
  const canOut = playPhase && canGoOut(hand);

  // ── actions ──
  const toggle = (c: Card) => {
    if (justDragged.current) return;
    sfx.select();
    setSelected((s) => {
      const next = new Set([...s].filter((x) => hand.includes(x)));
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });
  };
  const clearSel = () => setSelected(new Set());
  const drawStock = () => drawPhase && sendMove({ type: 'drawStock' });
  const takeDiscard = () => {
    if (!drawPhase || top === undefined) return;
    const withCards = selList.length > 0 ? selList : pickup;
    if (!withCards || !classifyMeld([top, ...withCards])) {
      sfx.error();
      return toast(
        selList.length > 0 ? 'Those cards don’t make a meld with the discard.' : 'The discard doesn’t make a meld with your hand.',
        'error',
      );
    }
    sendMove({ type: 'pickDiscard', with: withCards });
    clearSel();
  };
  const meld = () => {
    if (!playPhase || !selMeld) return;
    sendMove({ type: 'meld', cards: selList });
    clearSel();
  };
  const discard = (card?: Card) => {
    const c = card ?? (selList.length === 1 ? selList[0] : undefined);
    if (!playPhase || c === undefined) return;
    if (blocked.has(c)) {
      sfx.error();
      return toast('That card fits a meld on the table. Lay it off (sapaw) instead.', 'error');
    }
    sendMove({ type: 'discard', card: c });
    clearSel();
  };
  const goOut = () => {
    if (!canOut) return;
    sendMove({ type: 'tongits' });
    clearSel();
  };
  const canGroup = selList.length >= MIN_GROUP;
  const groupSelected = () => {
    if (!canGroup) return;
    const group = selMeld ? orderMeld(selList) : sortCards(selList, sortMode);
    setGroups((g) => [...liveOnly(g.map((x) => x.filter((c) => !sel.has(c))), hand), group]);
    clearSel();
  };
  const ungroup = (cards: Card[]) => {
    setGroups((g) => g.filter((x) => !cards.every((c) => x.includes(c))));
    clearSel();
  };
  /** Clicking any card of a group picks up the whole group (or puts it back down). */
  const toggleGroup = (cards: Card[]) => {
    if (justDragged.current) return;
    sfx.select();
    setSelected((s) =>
      cards.every((c) => s.has(c)) ? new Set([...s].filter((c) => !cards.includes(c))) : new Set(cards),
    );
  };
  const groupOf = (card: Card) => liveGroups.find((g) => g.includes(card));
  const toggleAutoGroup = () => {
    const next = !autoGroup;
    setAutoGroup(next);
    setGroups(next ? regroup(groups, hand) : []);
  };
  const toggleAutoSort = () => setAutoSort(!autoSort);
  /** Sort always tucks cards into groups they fit, whether or not auto-group is on. */
  const sortNext = () => {
    const next: SortMode = sortMode === 'rank' ? 'suit' : 'rank';
    setGroups(sortedGroups(groups, hand, next));
    setOrder(sortCards(hand, next));
    setSortMode(next);
    localStorage.setItem('ch_sort', next);
  };

  // ── drag and drop: reorder, group, discard, lay off, or meld ──
  /** What dropping these cards at this stage point would do. */
  const dropTargetAt = (px: number, py: number, cards: Card[], trays: HandTray[]): DropTarget => {
    if (Math.abs(px - DISCARD.x) < 70 && Math.abs(py - DISCARD.y) < 85) {
      return { kind: 'discard', ok: playPhase && cards.length === 1 && !blocked.has(cards[0]!) };
    }
    if (Math.abs(px - STOCK.x) < 70 && Math.abs(py - STOCK.y) < 85) return { kind: 'none' };
    const pad = 14;
    const box = layoutMelds(view.melds, bottom).find(
      (b) => px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad,
    );
    if (box) return { kind: 'sapaw', box, ok: playPhase && canLayOff(box.meld.cards, cards) };
    if (py >= HAND_TOP) {
      const tray = trays.find((t) => px >= t.x0 - 10 && px <= t.x1 + 10 && !cards.every((c) => t.cards.includes(c)));
      return tray ? { kind: 'group', tray } : { kind: 'hand' };
    }
    if (py < 0 || py > H || px < 0 || px > W) return { kind: 'none' };
    return { kind: 'meld', ok: playPhase && isMeld(cards) };
  };
  const notYet = () => {
    sfx.error();
    toast(drawPhase ? 'Draw a card first.' : 'Wait for your turn.', 'error');
  };

  const startDrag = (card: Card, e: React.PointerEvent) => {
    if (e.button !== 0 || you === null) return;
    // Dragging one of several selected cards carries the whole selection.
    const cards = sel.has(card) && sel.size > 1 ? selList : [card];
    const x0 = e.clientX;
    const y0 = e.clientY;
    const startGroups = liveGroups;
    const startLoose = loose;
    const startTrays = handSlots(startGroups, startLoose).trays;
    let moved = false;
    const delta = (ev: PointerEvent) => ({ dx: (ev.clientX - x0) / scale, dy: (ev.clientY - y0) / scale });
    const targetOf = (ev: PointerEvent): DropTarget => {
      const r = stageRef.current?.getBoundingClientRect();
      if (!r) return { kind: 'hand' };
      return dropTargetAt((ev.clientX - r.left) / scale, (ev.clientY - r.top) / scale, cards, startTrays);
    };
    const onMove = (ev: PointerEvent) => {
      const d = delta(ev);
      if (!moved && Math.hypot(d.dx, d.dy) < 6) return;
      moved = true;
      setDrag({ cards, lead: card, ...d, target: targetOf(ev) });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDrag(null);
      if (!moved) return;
      // Swallow the click that the browser fires right after a drag.
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false), 0);

      const t = targetOf(ev);
      switch (t.kind) {
        case 'hand': {
          const x = handSlots(startGroups, startLoose).x.get(card)! + delta(ev).dx;
          const plan = dropPlan(cards, x, startGroups, startLoose);
          setGroups(plan.groups);
          setOrder([...plan.groups.flat(), ...plan.loose]);
          return;
        }
        case 'group': {
          const plan = joinPlan(cards, t.tray.cards, startGroups, startLoose);
          setGroups(plan.groups);
          setOrder([...plan.groups.flat(), ...plan.loose]);
          return clearSel();
        }
        case 'discard':
          if (!playPhase) return notYet();
          if (cards.length !== 1) {
            sfx.error();
            return toast('Drag a single card to discard it.', 'error');
          }
          return discard(cards[0]);
        case 'sapaw':
          if (!playPhase) return notYet();
          if (!t.ok) {
            sfx.error();
            return toast('Those cards don’t fit that meld.', 'error');
          }
          sendMove({ type: 'sapaw', meldId: t.box.meld.id, cards });
          return clearSel();
        case 'meld':
          if (!playPhase) return notYet();
          if (!t.ok) {
            sfx.error();
            return toast(
              cards.length < 3 ? 'A meld needs at least 3 cards. Select them, then drag.' : 'Those cards aren’t a meld.',
              'error',
            );
          }
          sendMove({ type: 'meld', cards });
          return clearSel();
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const sapaw = (box: MeldBox) => {
    if (!layOffTargets.includes(box.meld)) return;
    sendMove({ type: 'sapaw', meldId: box.meld.id, cards: selList });
    clearSel();
  };

  // Keyboard: Enter melds/discards, Escape clears, D draws.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'Escape') {
        if (pileOpen) return setPileOpen(false);
        clearSel();
      }
      if (e.key.toLowerCase() === 'd') drawStock();
      if (e.key === 'Enter') {
        if (selMeld) meld();
        else if (selList.length === 1) discard();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // While dragging, the other cards slide aside to show where it will land.
  let shownGroups = liveGroups;
  let shownLoose = loose;
  const dragPoses = new Map<Card, Pose>();
  const dragging = drag !== null && drag.cards.every((c) => hand.includes(c));
  if (drag && dragging) {
    const x = handSlots(liveGroups, loose).x.get(drag.lead)! + drag.dx;
    const plan =
      drag.target.kind === 'hand'
        ? dropPlan(drag.cards, x, liveGroups, loose)
        : drag.target.kind === 'group'
          ? joinPlan(drag.cards, drag.target.tray.cards, liveGroups, loose)
          : null;
    if (plan) {
      shownGroups = plan.groups;
      shownLoose = plan.loose;
    }
    const li = drag.cards.indexOf(drag.lead);
    drag.cards.forEach((c, i) =>
      dragPoses.set(c, {
        x: x + (i - li) * 34,
        y: HAND_Y - 20 + drag.dy,
        rot: (i - li) * 2,
        scale: 1.06 * HAND_SCALE,
        z: 980 + i,
      }),
    );
  }
  const dragOk = (t: DropTarget) => ('ok' in t ? t.ok : true);
  const layout = layoutTable({
    view,
    round: room.round,
    handGroups: shownGroups,
    handLoose: shownLoose,
    selected: sel,
    origins,
    dealing,
  });
  const melds = layout.melds;
  const sprites = dragPoses.size
    ? layout.sprites.map((sp) => {
        const p = sp.zone === 'hand' && sp.card !== null ? dragPoses.get(sp.card) : undefined;
        return p ? { ...sp, pose: p } : sp;
      })
    : layout.sprites;

  const deadlineActive = room.deadline !== null && room.status === 'playing';
  const now = useNow(deadlineActive);
  const activeSeat = view.phase === 'fight' ? fightPending : view.phase === 'over' ? undefined : view.turn;
  const mySeatInfo = you !== null ? room.seats[you] : undefined;
  const iAmAway = mySeatInfo?.kind === 'human' && mySeatInfo.away;

  return (
    <div className="stage-wrap" ref={stageWrap} onClick={() => setEmoteOpen(false)}>
      <div className="stage" ref={stageRef} style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <div className="felt">
          <div className="felt-logo">
            <span>Tongits</span>
          </div>
        </div>
        {you !== null && waitingOnMe && <div className={`turn-glow ${myFight ? 'fight' : ''}`} aria-hidden="true" />}
        <div className="pile-label stock-label" style={{ left: STOCK.x, top: STOCK.y + 70 }}>
          Stock · {view.stockCount}
        </div>
        <button
          className="pile-label pile-btn"
          style={{ left: DISCARD.x, top: DISCARD.y + 66 }}
          onClick={(e) => {
            e.stopPropagation();
            setPileOpen(true);
          }}
          disabled={view.discard.length === 0}
          title="See every card in the discard pile"
        >
          {view.discard.length === 0 ? 'Discard' : `View all (${view.discard.length})`}
        </button>

        {/* stock hit area */}
        <button
          className={`hit stock-hit ${drawPhase ? 'live' : ''}`}
          style={{ left: STOCK.x - 44, top: STOCK.y - 66, width: 88, height: 120 }}
          onClick={drawStock}
          disabled={!drawPhase}
          aria-label="Draw from the stock"
        />

        {sprites.map((s) => {
          if (s.zone === 'hand') {
            const cls = [
              'mine',
              sel.has(s.card!) ? 'selected' : '',
              meldGrouped.has(s.card!) ? 'grouped' : '',
              blocked.has(s.card!) && !meldGrouped.has(s.card!) ? 'blocked' : '',
              pickable.has(s.card!) ? 'pickable' : '',
              dragPoses.has(s.card!) ? 'dragging' : '',
            ].join(' ');
            return (
              <SpriteView
                key={s.key}
                s={s}
                className={cls}
                onClick={() => {
                  // A meld group is picked up whole; cards in your other groups are picked one by one.
                  const g = groupOf(s.card!);
                  if (g && isMeld(g)) toggleGroup(g);
                  else toggle(s.card!);
                }}
                onDoubleClick={() => !meldGrouped.has(s.card!) && discard(s.card!)}
                onPointerDown={(e) => startDrag(s.card!, e)}
              />
            );
          }
          if (s.zone === 'discard' && s.card === top) {
            return (
              <SpriteView
                key={s.key}
                s={s}
                className={`discard-top ${drawPhase && (pickup || selList.length) ? 'live' : ''}`}
                onClick={takeDiscard}
              />
            );
          }
          return <SpriteView key={s.key} s={s} />;
        })}

        {/* your groups: a tray behind each cluster; click a meld group's card to pick up the whole group */}
        {you !== null &&
          layout.trays.map((t) => {
            const kind = classifyMeld(t.cards);
            const dropHere =
              drag?.target.kind === 'group' && drag.cards.every((c) => t.cards.includes(c)) ? 'drop-ok' : '';
            return (
              <div
                key={t.cards.join('-')}
                className={`group-tray ${kind ? '' : 'loose'} ${kind && t.cards.every((c) => sel.has(c)) ? 'picked' : ''} ${dropHere}`}
                style={{
                  left: t.x0 - 10,
                  top: HAND_Y - (CARD_H * HAND_SCALE) / 2 - 36,
                  width: t.x1 - t.x0 + 20,
                  height: CARD_H * HAND_SCALE + 48,
                }}
              >
                <span className="tray-label">
                  {kind === 'run' ? 'Run · 0 pts' : kind === 'set' ? 'Set · 0 pts' : `Group · ${handPoints(t.cards)} pts`}
                </span>
                <button className="tray-x" onClick={() => ungroup(t.cards)} aria-label="Ungroup" title="Ungroup">
                  ✕
                </button>
              </div>
            );
          })}

        {/* drag targets on the felt: the discard pile and the meld area */}
        {drag && dragging && drag.target.kind === 'discard' && (
          <div
            className={`drop-ring ${dragOk(drag.target) ? 'ok' : 'bad'}`}
            style={{ left: DISCARD.x - 56, top: DISCARD.y - 74, width: 112, height: 148 }}
          >
            <span>{dragOk(drag.target) ? 'Discard' : 'Can’t discard'}</span>
          </div>
        )}
        {drag && dragging && drag.target.kind === 'meld' && (
          <div className={`drop-zone ${dragOk(drag.target) ? 'ok' : 'bad'}`}>
            <span>{dragOk(drag.target) ? 'Drop to lay down the meld' : 'Not a meld'}</span>
          </div>
        )}

        {/* meld outlines: owner tint + sapaw targets */}
        {melds.map((box) => {
          const target = layOffTargets.includes(box.meld);
          const hover =
            drag && dragging && drag.target.kind === 'sapaw' && drag.target.box.meld.id === box.meld.id
              ? dragOk(drag.target)
                ? 'drop-ok'
                : 'drop-bad'
              : '';
          return (
            <button
              key={box.meld.id}
              className={`meld-box ${target ? 'target' : ''} ${hover} owner-${relOf(box.meld.owner, bottom)}`}
              style={{ left: box.x - 6, top: box.y - 6, width: box.w + 12, height: box.h + 12 }}
              onClick={() => sapaw(box)}
              disabled={!target}
              aria-label={target ? 'Lay off onto this meld' : 'Exposed meld'}
            >
              {target && <span className="meld-tag">Sapaw</span>}
            </button>
          );
        })}

        {/* seats */}
        {view.players.map((p) => {
          const rel = relOf(p.seat, bottom);
          return (
            <SeatPlate
              key={p.seat}
              rel={rel}
              room={room}
              seat={p.seat}
              you={you}
              handCount={p.handCount}
              exposed={p.exposed}
              blocked={p.fightBlocked}
              active={activeSeat === p.seat}
              isDealer={view.dealer === p.seat}
              remaining={activeSeat === p.seat && deadlineActive ? Math.max(0, room.deadline! - now) : null}
              emote={emotes.filter((e) => e.seat === p.seat).at(-1)}
            />
          );
        })}

        <div className="round-chip">
          Round {room.round} <span className="dot">·</span> Turn {view.turnNumber}
        </div>

        {/* bottom-right action dock */}
        {you !== null && (
          <div className="dock" onClick={(e) => e.stopPropagation()}>
            <div className="dock-points">
              <span className="num">{myScore}</span>
              <span className="lbl">
                points if the round ended now
                {inMelds > 0 && <em> · {inMelds} cards safe in melds</em>}
              </span>
            </div>
            <div className="dock-prompt">
              {drawPhase &&
                (pickup
                  ? 'Draw from the stock, or take the discard: your glowing cards make a meld with it.'
                  : 'Your turn. Draw from the stock.')}
              {playPhase &&
                !canOut &&
                (selList.length === 0
                  ? 'Select or drag cards to meld, lay off, or discard.'
                  : selMeld
                    ? `That’s a ${selMeld}. Lay it down!`
                    : layOffTargets.length > 0
                      ? 'Click a glowing meld to lay off (sapaw).'
                      : selBlocked
                        ? 'That card fits a meld on the table, so it can’t be thrown. Lay it off.'
                        : selList.length === 1
                          ? 'Discard it, or select more.'
                        : 'Not a meld yet.')}
              {!myTurn && view.phase !== 'over' && view.phase !== 'fight' && `${seatName(room, view.turn, you)} to play…`}
              {view.phase === 'fight' && !myFight && 'Draw called. Waiting on answers…'}
            </div>
            <div className="dock-buttons">
              {drawPhase && (
                <button className="btn gold" disabled={!canCallDraw} onClick={() => sendMove({ type: 'callDraw' })} title={
                  !me?.exposed ? 'You need an exposed meld to call Draw' : me.fightBlocked ? 'Someone laid off on your meld; you can’t call Draw this turn' : 'End the round now: lowest hand wins'
                }>
                  Call Draw
                </button>
              )}
              {playPhase && (
                <>
                  {canOut && (
                    <button className="btn gold tongits-btn" onClick={goOut}>
                      Tongits!
                    </button>
                  )}
                  <button className="btn" disabled={!selMeld} onClick={meld}>
                    Meld
                  </button>
                  <button
                    className="btn rose"
                    disabled={selList.length !== 1 || selBlocked}
                    onClick={() => discard()}
                    title={selBlocked ? 'That card fits a meld on the table: lay it off instead' : undefined}
                  >
                    Discard
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* hand tools: one row centred above your hand */}
        {you !== null && hand.length > 0 && (
          <div className="hand-tools" style={{ left: HAND_X }} onClick={(e) => e.stopPropagation()}>
            <button className="btn sort-btn" onClick={sortNext} title="Sort your hand (or drag cards into any order)">
              Sort <span>▸ {SORT_LABEL[sortMode === 'rank' ? 'suit' : 'rank']}</span>
            </button>
            <button className="btn" onClick={groupSelected} disabled={!canGroup} title="Select 2 or more cards, then group them">
              Group
            </button>
            <span className="sep" />
            <button
              className={`btn toggle ${autoGroup ? 'on' : ''}`}
              role="switch"
              aria-checked={autoGroup}
              onClick={toggleAutoGroup}
              title="Group melds in your hand automatically"
            >
              <span className="switch" aria-hidden="true" />
              Auto-group
            </button>
            <button
              className={`btn toggle ${autoSort ? 'on' : ''}`}
              role="switch"
              aria-checked={autoSort}
              onClick={toggleAutoSort}
              title="Sort your hand every time you draw from the stock"
            >
              <span className="switch" aria-hidden="true" />
              Auto-sort
            </button>
          </div>
        )}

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
        {turnBanner && (
          <div key={turnBanner.id} className={`turn-banner ${turnBanner.fight ? 'fight' : ''}`} role="status">
            {turnBanner.text}
          </div>
        )}

        {pileOpen && (
          <div className="modal-scrim" onClick={() => setPileOpen(false)}>
            <div className="panel discard-panel" onClick={(e) => e.stopPropagation()}>
              <div className="discard-head">
                <div>
                  <div className="eyebrow">Discard pile</div>
                  <h2>
                    {view.discard.length} card{view.discard.length === 1 ? '' : 's'}
                  </h2>
                </div>
                <button className="icon-btn" onClick={() => setPileOpen(false)} aria-label="Close">
                  ✕
                </button>
              </div>
              <p className="muted">Oldest first. The last card is the one on top.</p>
              {view.discard.length === 0 ? (
                <p className="empty-hand">The pile is empty.</p>
              ) : (
                <div className="discard-grid">
                  {view.discard.map((c, i) => (
                    <div key={c} className={`discard-cell ${i === view.discard.length - 1 ? 'top' : ''}`}>
                      <MiniCard card={c} />
                      {i === view.discard.length - 1 && <span className="top-tag">top</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {myFight && view.fight && (
          <div className="modal-scrim">
            <div className="panel fight-panel">
              <div className="eyebrow">Showdown</div>
              <h2>{seatName(room, view.fight.caller, you)} called Draw</h2>
              <p>
                Lowest hand wins. Your loose cards come to <strong>{myScore}</strong> points. Fold and you pay the
                base; fight and lose, you pay extra.
              </p>
              <div className="row">
                <button className="btn rose big" onClick={() => sendMove({ type: 'challenge' })}>
                  Fight
                </button>
                <button className="btn big" onClick={() => sendMove({ type: 'fold' })}>
                  Fold
                </button>
              </div>
            </div>
          </div>
        )}

        {iAmAway && room.status === 'playing' && (
          <div className="away-banner">
            You dropped out, so the house has been playing for you.
            <button className="btn gold" onClick={() => send({ t: 'back' })}>
              I’m back
            </button>
          </div>
        )}

        {view.phase === 'over' && view.result && showResult && <ResultPanel room={room} view={view} />}
      </div>
    </div>
  );
}

// ───────────────────────────── seat plate ─────────────────────────────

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

function SeatPlate(props: {
  rel: Rel;
  room: RoomInfo;
  seat: number;
  you: number | null;
  handCount: number;
  exposed: boolean;
  blocked: boolean;
  active: boolean;
  isDealer: boolean;
  remaining: number | null;
  emote?: EmoteBubble;
}) {
  const { room, seat, rel } = props;
  const info = room.seats[seat]!;
  const name = info.kind === 'empty' ? 'Empty' : info.name;
  const score = room.scores[seat] ?? 0;
  const pos = PLATE[rel];
  return (
    <div
      className={`plate rel-${rel} ${props.active ? 'active' : ''}`}
      style={{ left: pos.x, top: pos.y, ['--hue' as string]: hueFor(name) }}
    >
      <div className="avatar">
        {initials(name)}
        {props.isDealer && <span className="dealer-chip" title="Dealer">D</span>}
      </div>
      <div className="plate-body">
        <div className="plate-name">
          {seat === props.you ? `${name} (you)` : name}
          {info.kind === 'bot' && <span className="tag">bot · {info.level}</span>}
          {info.kind === 'human' && info.away && <span className="tag warn">away</span>}
          {info.kind === 'human' && !info.connected && <span className="tag warn">offline</span>}
        </div>
        <div className="plate-meta">
          <span className={`score ${score > 0 ? 'pos' : score < 0 ? 'neg' : ''}`}>
            {score > 0 ? '+' : ''}
            {score}
          </span>
          <span className="count" title={`${props.handCount} cards in hand`}>
            <b>{props.handCount}</b> {props.handCount === 1 ? 'card' : 'cards'}
          </span>
          {props.exposed ? (
            <span className="tag ok" title="Has an exposed meld">open</span>
          ) : (
            <span className="tag warn" title="No meld exposed: burned if the round ends now">no meld</span>
          )}
          {props.blocked && (
            <span className="tag" title="Someone laid off on their meld: can’t call Draw this turn">
              blocked
            </span>
          )}
        </div>
        {props.remaining !== null && room.clockMs && (
          <div className={`clock ${props.remaining < 10_000 ? 'low' : ''}`}>
            <div className="clock-fill" style={{ width: `${Math.min(100, (props.remaining / room.clockMs) * 100)}%` }} />
            <span>{Math.ceil(props.remaining / 1000)}s</span>
          </div>
        )}
      </div>
      {props.emote && (
        <div key={props.emote.id} className="bubble">
          {EMOTE_TEXT[props.emote.emote]}
        </div>
      )}
    </div>
  );
}

// ───────────────────────────── results ─────────────────────────────

/** A revealed hand: melds held in hand (free, worth 0) first and outlined, then loose cards. */
function RevealedHand({ cards }: { cards: Card[] }) {
  const { melds, deadwood } = bestPartition(cards);
  return (
    <>
      {melds.map((m, i) => (
        <span key={i} className="free-meld" title="Meld held in hand: worth 0">
          {m.map((c) => (
            <MiniCard key={c} card={c} />
          ))}
        </span>
      ))}
      {sortCards(deadwood).map((c) => (
        <MiniCard key={c} card={c} />
      ))}
    </>
  );
}

function ResultPanel({ room, view }: { room: RoomInfo; view: TongitsView }) {
  const r = view.result!;
  const you = view.you;
  const winnerName = seatName(room, r.winner, you);
  const ready = you !== null && room.ready[you];
  const waitingOn = room.seats
    .map((s, i) => (!room.ready[i] && s.kind === 'human' ? (i === you ? null : s.name) : null))
    .filter(Boolean);
  return (
    <div className="modal-scrim">
      <div className="panel result-panel">
        <div className="eyebrow">
          Round {room.round} · {REASON_TEXT[r.reason]}
        </div>
        <h2>{r.winner === you ? 'You take the round!' : `${winnerName} takes the round`}</h2>
        <div className="result-rows">
          {r.hands.map((cards, seat) => {
            const d = r.deltas[seat]!;
            return (
              <div key={seat} className={`result-row ${seat === r.winner ? 'winner' : ''}`}>
                <div className="who">
                  <strong>{seatName(room, seat, you)}</strong>
                  <div className="tags">
                    {seat === r.winner && <span className="tag ok">winner</span>}
                    {r.burned[seat] && <span className="tag warn">burned</span>}
                    {r.challengers.includes(seat) && <span className="tag">fought</span>}
                  </div>
                </div>
                <div className="result-cards">
                  {cards.length === 0 ? (
                    <span className="empty-hand">empty hand</span>
                  ) : (
                    <RevealedHand cards={cards} />
                  )}
                </div>
                <div className="pts">{r.handPoints[seat]} pts</div>
                <div className={`delta ${d > 0 ? 'pos' : d < 0 ? 'neg' : ''}`}>
                  {d > 0 ? '+' : ''}
                  {d}
                </div>
                <div className="total">{room.scores[seat]}</div>
              </div>
            );
          })}
        </div>
        {you !== null ? (
          <div className="row">
            <button className="btn gold big" disabled={ready} onClick={() => send({ t: 'ready' })}>
              {ready ? 'Ready' : 'Next round'}
            </button>
            {ready && waitingOn.length > 0 && <span className="muted">Waiting for {waitingOn.join(', ')}…</span>}
          </div>
        ) : (
          <p className="muted">Next round starts when the players are ready.</p>
        )}
      </div>
    </div>
  );
}
