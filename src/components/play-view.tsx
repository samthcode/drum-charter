'use client';

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronUp, Link2Off, Minus, Plus, X } from 'lucide-react';
import { playOrder } from '@/lib/drum-form';
import { scoreName, type DrumSheet } from '@/lib/drums';
import { DUR_FAST, MOTION_EASE, MOTION_EXIT, prefersReducedMotion } from '@/lib/motion';
import { isUnderShare, leavePlay } from '@/lib/navigation';
import {
  offeredToPlay,
  parsePlayPath,
  playStart,
  setPlayStart,
  type PlaySource,
} from '@/lib/play-route';
import { scoreInChart } from '@/lib/playback/chart-tempo';
import type { Position } from '@/lib/playback/player';
import { SIZE_LIMITS } from '@/lib/playback/settings';
import { barsTogether } from '@/lib/score-repeats';
import { useWakeLock } from '@/lib/wake-lock';
import { NotFoundPage } from './not-found';
import { laySlide, layLines, pathAt, type PlayRoom, type PlaySpot } from './play-layout';
import { PlayStage } from './play-stage';
import styles from './play-view.module.css';
import { ScoreMixer, ScorePlayerBar, usePlayerPanel } from './score-player';
import { usePlayReadout } from './score-progress';
import { Segmented } from './settings-controls';
import { useScorePlayer, type ScorePlayer } from './use-score-player';
import { usePreferences } from './preferences';
import { useWorkspace } from './workspace';

/** How long the controls stay once the music starts, and after they are asked for. */
const LINGER = { start: 1400, asked: 3200 };
const STEP = 1.18;
const written = (sheet: DrumSheet) => sheet.bars.map((_, bar) => ({ bar, pass: 1 }));

/** A score filling the screen, over the page it was opened from. */
export function PlayView({ path }: { path: string }) {
  const { library } = useWorkspace();
  const { id, chartId } = parsePlayPath(path)!;
  // Paused as well, as it is still being read.
  useWakeLock(usePreferences().prefs.keepAwake !== 'off');
  // A draft stays as it was when it was opened, whatever happens to the page beneath.
  const [offered] = useState(() => offeredToPlay(path));
  const saved = useMemo((): PlaySource | null => {
    if (offered) return offered;
    if (!chartId) {
      const sheet = library.sheetMusic?.find((s) => s.id === id);
      return sheet ? { sheet } : null;
    }
    const chart = library.charts.find((c) => c.id === chartId);
    return chart ? scoreInChart(chart, id) : null;
  }, [offered, library, chartId, id]);
  const [leaving, setLeaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    if (!prefersReducedMotion())
      element.animate([{ opacity: 0, transform: 'scale(0.985)' }, {}], {
        duration: 240,
        easing: MOTION_EASE,
      });
    // Closing it hands the focus back to whatever opened it.
    return () => element.close();
  }, []);
  function leave() {
    if (leaving) return;
    setLeaving(true);
    if (prefersReducedMotion()) return leavePlay();
    dialog.current!.animate([{}, { opacity: 0 }], {
      duration: DUR_FAST,
      easing: MOTION_EXIT,
      fill: 'forwards',
    }).onfinish = leavePlay;
  }
  // Last in the page, as it is the top one of any sheets that are open.
  return createPortal(
    <dialog
      ref={dialog}
      className={styles.view}
      aria-label={saved ? scoreName(saved.sheet) : 'Score not found'}
      tabIndex={-1}
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
    >
      {saved ? (
        <Player source={saved} chartId={chartId} dialog={dialog} onLeave={leave} />
      ) : (
        <div className={styles.missing}>
          <NotFoundPage
            title={
              isUnderShare()
                ? 'This score came from a share link'
                : 'Score not found on this device'
            }
            kicker="Nothing to play"
            code={isUnderShare() ? <Link2Off size={28} aria-hidden="true" /> : undefined}
            action={
              <button type="button" className="button button-secondary" onClick={leave}>
                Go back
              </button>
            }
          >
            {isUnderShare()
              ? 'Shared scores aren’t saved automatically. Go back to return to the shared score, or open the share link again.'
              : 'It may have been deleted, or never saved. Scores live in the browser where you wrote them.'}
          </NotFoundPage>
        </div>
      )}
    </dialog>,
    // Within the shell, which sizes the sheets that open over it.
    document.querySelector('.app-shell') ?? document.body,
  );
}

function Player({
  source: { sheet, tempo, player: lender },
  chartId,
  dialog,
  onLeave,
}: {
  source: PlaySource;
  chartId?: string;
  dialog: React.RefObject<HTMLDialogElement | null>;
  onLeave: () => void;
}) {
  const [start] = useState(playStart);
  const player = useScorePlayer({
    owner: `full:${chartId ?? ''}:${sheet.id}`,
    sheet,
    chartId,
    mixOwner: lender?.mixing.owner,
    tempo,
    session: lender?.session,
  });
  const { memory, range, climb, active, running } = player;
  const { panel, setPanel } = usePlayerPanel();
  const picking = panel === 'loop' && !!range;
  const loops = memory.loop || !!climb;
  const played = useMemo(
    () =>
      range
        ? written(sheet).filter(({ bar }) => bar >= range[0] && bar <= range[1])
        : playOrder(sheet),
    [sheet, range],
  );
  // Bars can only be chosen from the page as it is written.
  const order = useMemo(() => (picking ? written(sheet) : played), [picking, sheet, played]);

  const room = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState<PlayRoom | null>(null);
  useLayoutEffect(() => {
    const element = room.current!;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width && height)
        setSpace((old) =>
          old?.width === width && old.height === height ? old : { width, height },
        );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const { follow, size } = memory;
  const lay = useMemo(
    () => (size: number) => {
      if (!space) return null;
      return follow === 'slide'
        ? laySlide(sheet, order, space, { size, loops, stepped: prefersReducedMotion() })
        : layLines(sheet, order, space, { size, loops });
    },
    [sheet, order, space, follow, loops],
  );
  const layout = useMemo(() => lay(size), [lay, size]);

  /** Where to start, among the bars as they are played. */
  const [chosen, setCursor] = useState(() => {
    if (!start) return 0;
    const { bar, index = -1 } = start;
    if (played[index]?.bar === bar) return index;
    return Math.max(
      0,
      played.findIndex((o) => o.bar === bar),
    );
  });
  const cursor = Math.min(chosen, played.length - 1);
  const cursorBar = played[cursor].bar;
  const onPage = !layout
    ? 0
    : layout.order[cursor]?.bar === cursorBar && !layout.still
      ? cursor
      : Math.max(
          0,
          layout.order.findIndex((o) => o.bar === cursorBar),
        );

  function goTo(index: number) {
    setCursor(index);
    if (active) player.seek(played[index].bar, index);
  }
  function onBar(spot: PlaySpot) {
    if (picking) {
      const end = spot.endBar ?? spot.bar;
      const single = range && barsTogether(sheet, range[0], range[0])[1] === range[1];
      const next: [number, number] =
        !range || !single || (spot.bar >= range[0] && end <= range[1])
          ? barsTogether(sheet, spot.bar, end)
          : barsTogether(sheet, Math.min(range[0], spot.bar), Math.max(range[1], end));
      return player.setRange(next);
    }
    if (!layout?.still) return goTo(spot.index);
    // On a page that keeps still a bar stays in the time through being played.
    setCursor(played.findIndex((o) => o.bar === spot.bar));
    if (active) player.seek(spot.bar);
  }
  const view: ScorePlayer = {
    ...player,
    toggle: () => (active ? player.toggle() : player.start(cursorBar, cursor)),
  };

  // Carry on with music that was already going when this was opened.
  const begin = useEffectEvent(() => {
    // Only once: coming back to it later starts quietly.
    if (playStart()?.playing) view.toggle();
    setPlayStart(null);
  });
  const end = useEffectEvent(() => lender?.adopt(player.session));
  useEffect(() => {
    begin();
    return () => end();
  }, []);

  const { shown, ask } = useQuietControls(running, !!panel, dialog);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(''), 3200);
    return () => window.clearTimeout(timer);
  }, [note]);
  function resize(by: number) {
    if (!layout) return;
    const next = Math.max(
      SIZE_LIMITS[0],
      Math.min(SIZE_LIMITS[1], Math.round(layout.scale * by * 100)),
    );
    const scale = lay(next)?.scale ?? layout.scale;
    if (by > 1 && scale < layout.scale * 1.03)
      return setNote('That’s as large as it goes with the next bar in view.');
    if (by < 1 && scale > layout.scale * 0.97) return setNote('That’s as small as it goes.');
    setNote('');
    player.remember({ size: Math.round(scale * 100) });
  }

  /** Seconds since the bar being played began. */
  function sinceBar({ index, time }: Position) {
    const music = player.music();
    const bar = music?.bars[index];
    return bar ? ((time - bar.time) * music.tempo) / (player.tempo * player.speedNow) : 0;
  }
  function move(by: number, line: boolean) {
    if (!layout) return;
    const at = player.position();
    const here = at && played[at.index]?.bar === at.bar ? at.index : cursor;
    let to = here + by;
    if (line && layout.mode === 'slide') to = here + by * 4;
    else if (line) {
      const { bar } = played[here];
      const tick = at?.from ?? layout.tickOf(bar);
      const path = pathAt(layout, { index: here, bar, from: tick, to: tick, share: 0 });
      const next = layout.paths[path + by];
      if (!next) to = by < 0 ? 0 : here;
      else if (layout.still) to = played.findIndex((o) => o.bar === layout.order[next.first].bar);
      else to = next.first;
    }
    // Well into a bar, back means its start.
    else if (by < 0 && at && running && sinceBar(at) > 1) to = here;
    if (loops) to = (to + played.length) % played.length;
    goTo(Math.max(0, Math.min(played.length - 1, to)));
  }
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (panel === 'mix') return;
    if (event.target instanceof Element && event.target.closest('input')) return;
    const act = {
      ArrowRight: () => move(1, false),
      ArrowLeft: () => move(-1, false),
      ArrowDown: () => move(1, true),
      ArrowUp: () => move(-1, true),
      Home: () => goTo(0),
      '+': () => resize(STEP),
      '=': () => resize(STEP),
      '-': () => resize(1 / STEP),
    }[event.key];
    if (!act) return;
    event.preventDefault();
    act();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  return (
    <>
      <div ref={room} className={styles.room}>
        {layout && (
          <PlayStage
            sheet={sheet}
            layout={layout}
            moving={running}
            shown={active}
            loops={loops && !picking}
            cursor={onPage}
            position={player.position}
            music={player.music}
            selection={picking ? range : undefined}
            barAction={picking ? 'Loop' : active ? 'Play from' : 'Start from'}
            onBar={onBar}
            onEmpty={() => ask(!shown)}
            covered={shown}
          />
        )}
      </div>
      <CountIn player={player} />
      <Handle player={player} hidden={shown} onShow={() => ask(true)} />
      <div
        className={styles.controls}
        data-hidden={!shown || undefined}
        inert={!shown}
        data-play-controls=""
      >
        {(note || (layout && !layout.ahead)) && (
          <p className={styles.note} role="status">
            {note ||
              `The next bar doesn’t fit on this screen.${
                space && space.height > space.width ? ' Try turning it on its side.' : ''
              }`}
          </p>
        )}
        <div className={styles.surface}>
          <ScorePlayerBar player={view} sheet={sheet} panel={panel} onPanel={setPanel} />
          <div className={`${styles.actions} pill-sheet-bar`}>
            <button
              type="button"
              className="pill-anchor pill-vdiv"
              aria-label="Close full screen"
              title="Close full screen"
              onClick={onLeave}
            >
              <X size={18} aria-hidden="true" />
            </button>
            <h2>{scoreName(sheet)}</h2>
            <Segmented
              label="How the music moves"
              value={follow}
              options={[
                { value: 'lines', label: 'Lines' },
                { value: 'slide', label: 'Sliding' },
              ]}
              onChange={(follow) => player.remember({ follow })}
            />
            <div className={styles.size} role="group" aria-label="Size">
              <Resize label="Smaller" onClick={() => resize(1 / STEP)}>
                <Minus size={17} aria-hidden="true" />
              </Resize>
              <button
                type="button"
                className={styles.auto}
                aria-pressed={!size}
                aria-label="Size to suit the screen"
                title="Size to suit the screen"
                onClick={() => player.remember({ size: 0 })}
              >
                Auto
              </button>
              <Resize label="Larger" onClick={() => resize(STEP)}>
                <Plus size={17} aria-hidden="true" />
              </Resize>
            </div>
          </div>
        </div>
      </div>
      {panel === 'mix' && <ScoreMixer player={view} sheet={sheet} onClose={() => setPanel(null)} />}
    </>
  );
}

function Resize({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={styles.resize}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Keeps the controls away while the music plays, unless something needs them. */
function useQuietControls(
  running: boolean,
  held: boolean,
  dialog: React.RefObject<HTMLDialogElement | null>,
) {
  /** Bumped by whatever should keep them for a little longer. */
  const [asked, setAsked] = useState({ on: true, wait: LINGER.asked });
  const [was, setWas] = useState(running);
  if (was !== running) {
    setWas(running);
    setAsked({ on: true, wait: running ? LINGER.start : LINGER.asked });
  }
  const quiet = running && !held;
  /** Whether the keyboard is being used to go through the controls. */
  const tabbed = useRef(false);
  useEffect(() => {
    // Whoever started the music with a key is about to play, not to press more of them.
    if (running) tabbed.current = false;
  }, [running]);
  useEffect(() => {
    if (!quiet || !asked.on) return;
    const hide = () => {
      const controls = dialog.current?.querySelector('[data-play-controls]');
      // Someone going through them by keyboard is still there. The focus alone does not say so, as
      // it starts on Play, and nor does a pointer, which is left over whatever it last pressed.
      if (tabbed.current && controls?.contains(document.activeElement)) {
        timer = window.setTimeout(hide, 1000);
        return;
      }
      if (controls?.contains(document.activeElement)) dialog.current?.focus();
      setAsked((a) => ({ ...a, on: false }));
    };
    let timer = window.setTimeout(hide, asked.wait);
    return () => window.clearTimeout(timer);
  }, [quiet, asked, dialog]);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const tab = (event: KeyboardEvent) => {
      if (event.key === 'Tab') tabbed.current = true;
    };
    const keep = (event: PointerEvent) => {
      if (event.type === 'pointerdown') tabbed.current = false;
      const inside = (event.target as Element).closest?.('[data-play-controls]');
      if (event.type === 'pointerdown' ? inside : event.pointerType === 'mouse')
        setAsked({ on: true, wait: LINGER.asked });
    };
    // The button that brings them back lets go of the focus, so the key may go to the page.
    window.addEventListener('keydown', tab);
    element.addEventListener('pointermove', keep);
    element.addEventListener('pointerdown', keep);
    return () => {
      window.removeEventListener('keydown', tab);
      element.removeEventListener('pointermove', keep);
      element.removeEventListener('pointerdown', keep);
    };
  }, [dialog]);
  return {
    shown: !quiet || asked.on,
    ask: (on: boolean) => setAsked({ on, wait: LINGER.asked }),
  };
}

/** What is left on show while the music plays: where it is, and a way back to the controls. */
function Handle({
  player,
  hidden,
  onShow,
}: {
  player: ScorePlayer;
  hidden: boolean;
  onShow: () => void;
}) {
  const { bar, pass, count } = usePlayReadout(player);
  return (
    <button
      type="button"
      className={styles.handle}
      data-hidden={hidden || undefined}
      inert={hidden}
      aria-label="Show controls"
      onClick={onShow}
    >
      <ChevronUp size={14} aria-hidden="true" />
      {count === undefined && (
        <span>
          Bar {bar + 1}
          {pass > 1 && ` · ${pass}×`}
        </span>
      )}
    </button>
  );
}

function CountIn({ player }: { player: ScorePlayer }) {
  const { count } = usePlayReadout(player);
  if (!count) return null;
  return (
    <p className={styles.count} aria-hidden="true">
      <span key={count}>{count}</span>
    </p>
  );
}
