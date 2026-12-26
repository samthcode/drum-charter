import { playThroughSilent } from '../audio-session';
import { scheduleClick, type ClickSound, type CountInLength } from '../count-in';
import { newDrumSheet, type DrumHit, type DrumSheet, type Feel } from '../drums';
import { createBank, type Bank } from './bank';
import { BUILT_IN, soundsFor, sourcesOf, type KitChoice } from './kits';
import { openMeters, type Meters } from './meters';
import { clickGain, levelIn } from './mix';
import { createMixer, type Balance, type Mixer } from './mixer';
import { perform, type Performance, type PlayedBar, type Stroke } from './performance';
import { randomFrom, realise, type Hit } from './realise';
import { saveKit } from './offline';
import type { KitId, Part, Strip } from './settings';

/** How the player sounds, from Settings and the player itself. */
export type SoundSettings = Balance & {
  kit: KitId;
  kitParts?: Partial<Record<Part, KitId>>;
  humanise: number;
  clickSound: ClickSound;
  /** Sound even when an iPhone's silent switch is on. */
  throughSilent: boolean;
};

/** How one score is played. */
export type PlaySettings = {
  /** Quarter notes a minute at the start of the score. */
  tempo: number;
  /** 1 is the written tempo, 0.5 half of it. */
  speed: number;
  loop: boolean;
  /** An inclusive range of written bars to play. */
  range?: readonly [number, number];
  swing: number;
  feel?: Feel;
  click: boolean;
  /** Whether the click also sounds halfway through each beat. */
  clickHalves?: boolean;
  countIn: CountInLength;
  /** Raise the speed after every so many times through, up to a limit. */
  climb?: { by: number; every: number; to: number };
};

export type PlayerStatus = 'stopped' | 'loading' | 'counting' | 'playing' | 'paused';
export type PlayerState = {
  status: PlayerStatus;
  /** What is being played, as named by whoever started it. */
  owner: string | null;
  /** How many times a loop has come round, from 0. */
  round: number;
  /** The speed playing now, which a climb raises. */
  speed: number;
  /** Set when a kit could not be downloaded, and the drum machine stepped in. */
  fallback: boolean;
};
const STOPPED: PlayerState = {
  status: 'stopped',
  owner: null,
  round: 0,
  speed: 1,
  fallback: false,
};

/** Where the music is at this instant, for drawing. */
export type Position = {
  time: number;
  /** Which of the played bars this is, counting every time through. */
  index: number;
  bar: number;
  pass: number;
  /** The place last passed and the one being moved towards, in ticks from the start of the
   * written score, and how far along the way it is from 0 to 1. */
  from: number;
  to: number;
  share: number;
  /** How far through the whole performance, from 0 to 1. */
  progress: number;
  /** The number to show while counting in. */
  count?: number;
};

/** One unbroken stretch of music on the audio clock. */
type Run = {
  music: Performance;
  /** Audio time and music time it starts at, and the music time it ends at. */
  start: number;
  from: number;
  to: number;
  rate: number;
  random: () => number;
  /** The next stroke and beat to hand over. */
  stroke: number;
  beat: number;
  beats: { time: number; weight: number }[];
};
type Count = { start: number; end: number; beats: { time: number; label: number }[] };

/** Sounds are handed over this far ahead: enough to ride out a busy page, short enough that a
 * change is heard at once. A hidden page is only woken once a second, so it needs longer. */
const AHEAD = 0.18;
const AHEAD_HIDDEN = 1.6;
const PUMP_MS = 30;
/** Time to get everything ready before the first note. */
const LEAD = 0.1;
/** The limiter looks this far ahead, so everything is heard this much late. */
const LIMITER = 0.006;
/** A change made while playing takes hold this soon. */
const SWITCH = 0.03;
/** How long the sounds stay in memory after the speaker goes to sleep, in milliseconds. */
const FORGET = 50_000;
/** Let the last notes ring this long before the player counts as stopped. */
const RING_OUT = 1.2;

/** The place in the written score at a moment of the music. */
export function placeAt(music: Performance, time: number): Position | null {
  const { bars, moments, duration } = music;
  const index = Math.max(0, lastBefore(bars, time));
  const bar = bars[index];
  if (!bar) return null;
  const i = lastBefore(moments, time);
  const start = { time: bar.time, tick: bar.ticks[0] };
  const last = moments[i];
  const from = last && last.time >= bar.time - 1e-6 ? last : start;
  const next = moments[i + 1];
  // A repeat or a jump leaps back. Run to the end of this bar rather than across the page.
  const to = next && next.time < bar.end - 1e-6 ? next : { time: bar.end, tick: bar.ticks[1] };
  const share = to.time > from.time ? (time - from.time) / (to.time - from.time) : 0;
  return {
    time,
    index,
    bar: bar.bar,
    pass: bar.pass,
    from: from.tick,
    to: to.tick,
    share: Math.max(0, Math.min(1, share)),
    progress: duration ? Math.min(1, time / duration) : 0,
  };
}
/** A written bar as played: at this place, or else in this time through, if it can be. */
function barOf({ bars }: Performance, bar: number, index = -1, pass = 1) {
  if (bars[index]?.bar === bar) return bars[index];
  return bars.find((b) => b.bar === bar && b.pass === pass) ?? bars.find((b) => b.bar === bar);
}
/** The last item at or before a time, or -1. */
function lastBefore(items: readonly { time: number }[], time: number) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (items[middle].time <= time + 1e-6) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** The same musical place in another version of the performance, or its start. */
export function samePlace(before: Performance, time: number, after: Performance): number {
  const index = Math.max(0, lastBefore(before.bars, time));
  const bar = before.bars[index];
  if (!bar) return 0;
  // After a D.C. a bar comes round again in the same pass, so only its place tells them apart.
  const same = before.bars.length === after.bars.length ? index : undefined;
  const match = barOf(after, bar.bar, same, bar.pass);
  if (!match) return 0;
  const share = Math.min(0.9999, (time - bar.time) / (bar.end - bar.time));
  return match.time + share * (match.end - match.time);
}

/** The beats of a count-in, in seconds before the music starts at this bar. */
export function countIn({ count }: PlayedBar, length: CountInLength, rate: number) {
  if (length === 'none') return [];
  let beats = count.beats.map((time) => time / rate);
  let seconds = count.length / rate;
  // One beat of warning is not enough to come in on.
  while (beats.length < 3) {
    beats = [...beats, ...beats.map((b) => b + seconds)];
    seconds *= 2;
  }
  const one = beats.map((time, i) => ({ time: time - seconds, label: i + 1 }));
  if (length === '1bar') return one;
  const early = one.map((b) => ({ ...b, time: b.time - seconds }));
  if (length === '2bars') return [...early, ...one];
  // A called count-in: "one … two … one two three four".
  const half = beats.length >= 4 && beats.length % 2 === 0 ? [0, beats.length / 2] : [0];
  return [...half.map((i, n) => ({ time: early[i].time, label: n + 1 })), ...one];
}

/** What decides where the strokes fall. */
const shapeOf = ({ tempo, range, swing, feel }: PlaySettings) =>
  JSON.stringify([tempo, range, swing, feel]);

/** What single hits sound like on their own, at the start of a quiet bar. */
const soundsOf = (hits: readonly DrumHit[]): Stroke[] => {
  const sheet = newDrumSheet('4/4');
  const [first, ...rest] = sheet.bars[0];
  sheet.bars[0] = [{ ...first, hits: hits.map((h) => ({ ...h, tick: 0 })) }, ...rest];
  return perform(sheet, { tempo: 120 }).strokes;
};

/** Plays scores. There is one for the whole app, so two scores never sound at once. */
export function createPlayer() {
  let context: AudioContext | null = null;
  let mixer: Mixer;
  let bank: Bank;
  let clicks: GainNode;
  let state = STOPPED;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<PlayerState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  let sound: SoundSettings | null = null;
  let playing: PlaySettings | null = null;
  let sheet: DrumSheet | null = null;
  let runs: Run[] = [];
  let count: Count | null = null;
  /** Music time to carry on from after a pause. */
  let held: { music: Performance; time: number } | null = null;
  let timer = 0;
  let resting = 0;
  let cancelClicks: { time: number; counted: boolean; cancel: () => void }[] = [];
  let round = 0;
  /** Music on its way: its sounds are still loading, or the speaker is still waking. */
  let pending: { music: Performance; from: number; counting: CountInLength } | null = null;
  /** How the count under way is counted. */
  let counted: CountInLength = 'none';
  /** Bumped by every start and stop, so a slow download cannot start stale music. */
  let ticket = 0;
  let seeds = 1;
  let swaps = 0;
  /** The kit auditioning has got ready. */
  let prepared = '';
  let meters: Meters | null = null;
  let release: (() => void) | null = null;

  function open(): AudioContext | null {
    if (!context) {
      const Context =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return null;
      context = new Context({ latencyHint: 'interactive' });
      bank = createBank(context);
      mixer = createMixer(context, bank);
      clicks = context.createGain();
      clicks.connect(mixer.side);
      context.onstatechange = () => {
        // A call, Siri or another app took the speaker. Wait to be asked again.
        if (context!.state !== 'running' && (state.status === 'playing' || count)) pause();
      };
      if (sound) applySound(sound);
    }
    return context;
  }
  /** Must run inside a tap: phones only let sound start from one. */
  function wake(): AudioContext | null {
    if (!open()) return null;
    window.clearTimeout(resting);
    if (context!.state !== 'running') void context!.resume().catch(() => undefined);
    return context;
  }
  function claimSpeaker(on: boolean) {
    // The new hold first, so that the speaker is never let go of in between.
    const before = release;
    release = on && sound?.throughSilent ? playThroughSilent() : null;
    before?.();
    if (!on) rest();
  }
  /** Let the audio hardware sleep once the last cymbal has died away, then give back the memory
   * the sounds take. They are decoded again from the saved files when next needed. */
  function rest() {
    window.clearTimeout(resting);
    resting = window.setTimeout(() => {
      void context?.suspend().catch(() => undefined);
      resting = window.setTimeout(() => {
        if (runs.length || pending) return;
        mixer.clear();
        bank.keep([]);
        prepared = '';
      }, FORGET);
    }, 8000);
  }

  const kitOf = ({ kit, kitParts }: SoundSettings): KitChoice => ({ kit, parts: kitParts });
  const kitNow = () => (state.fallback ? BUILT_IN : kitOf(sound!));
  const load = (strokes: readonly Stroke[], kit: KitChoice) =>
    Promise.all(soundsFor(strokes, kit).map(bank.load));
  const lacks = (strokes: readonly Stroke[], kit: KitChoice) =>
    soundsFor(strokes, kit).some((source) => !bank.takes(source));
  /** Change to a kit, and let go of the sounds of the one before. */
  function switchTo(kit: KitChoice) {
    mixer.setKit(kit);
    bank.keep(sourcesOf(kit));
  }
  function applySound(next: SoundSettings, glide = 0) {
    mixer.setMix(next, glide);
    clicks.gain.value = clickGain(levelIn(next.levels, 'click'));
  }

  const make = (to: DrumSheet, { tempo, range, swing, feel }: PlaySettings) => {
    const last = to.bars.length - 1;
    const within =
      range && ([Math.min(range[0], last), Math.min(range[1], last)] as [number, number]);
    return perform(to, { tempo, range: within, swing, feel });
  };
  const rateOf = (music: Performance) => (playing!.tempo / music.tempo) * state.speed;

  function addRun(music: Performance, start: number, from: number) {
    const near = (items: readonly { time: number }[]) => {
      const i = items.findIndex((item) => item.time >= from - 1e-6);
      return i < 0 ? items.length : i;
    };
    const beats = music.bars.flatMap((bar) => bar.beats);
    const run: Run = {
      music,
      start,
      from,
      to: music.duration,
      rate: rateOf(music),
      random: randomFrom(seeds++ * 7919),
      stroke: near(music.strokes),
      beat: near(beats),
      beats,
    };
    runs.push(run);
    // Come in partway through a roll that has already begun.
    for (const stroke of music.strokes.slice(0, run.stroke)) {
      if (!stroke.length || stroke.time + stroke.length <= from) continue;
      for (const hit of hitsOf(stroke, run)) {
        const time = start + (stroke.time - from) / run.rate + hit.offset;
        if (time >= start) mixer.strike(hit, time, run.random);
      }
    }
  }
  const endOf = (run: Run) => run.start + (run.to - run.from) / run.rate;

  /** Hand everything up to the horizon over to the audio clock. */
  function pump() {
    if (!context || !playing || !runs.length) return;
    const now = context.currentTime;
    const horizon = now + (document.hidden ? AHEAD_HIDDEN : AHEAD);
    for (let i = 0; i < runs.length; i++) {
      const run = runs[i];
      const at = (time: number) => run.start + (time - run.from) / run.rate;
      const { strokes } = run.music;
      while (run.stroke < strokes.length && strokes[run.stroke].time < run.to - 1e-6) {
        const stroke = strokes[run.stroke];
        const time = at(stroke.time);
        if (time > horizon) break;
        run.stroke++;
        // The page slept through this one. Skip it rather than play a burst.
        if (time < now - 0.12) continue;
        for (const hit of hitsOf(stroke, run))
          mixer.strike(hit, Math.max(now, time + hit.offset), run.random);
      }
      while (run.beat < run.beats.length && run.beats[run.beat].time < run.to - 1e-6) {
        const beat = run.beats[run.beat];
        const time = at(beat.time);
        if (time > horizon) break;
        run.beat++;
        if (playing.click && time > now - 0.05 && (beat.weight < 3 || playing.clickHalves))
          click(Math.max(time, now + 0.004), beat.weight);
      }
      if (i === runs.length - 1 && endOf(run) < horizon + 0.1 && playing.loop) nextRound(run);
    }
    // Forget stretches that are over, keeping the one being heard.
    while (runs.length > 1 && endOf(runs[0]) < now - 0.3) runs.shift();
    cancelClicks = cancelClicks.filter((c) => c.time > now);
    if (count && now >= count.end) {
      count = null;
      set({ status: 'playing' });
    }
    if (round !== state.round && now >= (runs.at(-1)?.start ?? 0))
      set({ round, speed: state.speed });
    if (now > endOf(runs.at(-1)!) + (playing.loop ? 0 : RING_OUT) && !playing.loop) finish();
  }
  const hitsOf = (stroke: Stroke, run: Run): Hit[] =>
    realise(stroke, {
      rate: run.rate,
      humanise: sound!.humanise,
      random: run.random,
      has: mixer.has,
    });
  function click(time: number, weight: number, counted = false) {
    const cancel = scheduleClick(context!, time, {
      sound: sound!.clickSound,
      accent: weight === 0,
      strength: weight === 3 ? 0.38 : weight === 2 ? 0.78 : 1,
      output: clicks,
    });
    cancelClicks.push({ time, counted, cancel });
  }
  function nextRound(run: Run) {
    round++;
    const climb = playing!.climb;
    if (climb && round % climb.every === 0 && state.speed < climb.to)
      state = { ...state, speed: Math.min(climb.to, state.speed + climb.by) };
    addRun(run.music, endOf(run), 0);
  }

  function stopTimer() {
    window.clearInterval(timer);
    timer = 0;
  }
  function silence() {
    for (const { cancel } of cancelClicks) cancel();
    cancelClicks = [];
    mixer?.hush();
    runs = [];
    count = null;
    pending = null;
    stopTimer();
  }
  function finish() {
    stopTimer();
    runs = [];
    held = null;
    claimSpeaker(false);
    set({ status: 'stopped' });
  }

  async function begin(music: Performance, from: number, counting: CountInLength) {
    const audio = context!;
    const mine = ++ticket;
    const stale = () => mine !== ticket;
    const { strokes } = music;
    pending = { music, from, counting };
    // Another kit can be chosen while this one is still on its way.
    for (let kit; kit !== JSON.stringify(kitNow());) {
      const choice = kitNow();
      kit = JSON.stringify(choice);
      if (lacks(strokes, choice) && state.status !== 'loading') set({ status: 'loading' });
      try {
        await load(strokes, choice);
      } catch {
        if (stale()) return;
        // Offline without this kit, most likely. The drum machine always works.
        if (kit === JSON.stringify(kitNow())) state = { ...state, fallback: true };
      }
      // A phone's speaker can take a moment to wake.
      for (let i = 0; i < 40 && audio.state !== 'running' && !stale(); i++)
        await new Promise((resolve) => setTimeout(resolve, 25));
      if (stale()) return;
    }
    // Another bar can be chosen in that time as well.
    from = pending!.from;
    pending = null;
    applySound(sound!);
    switchTo(kitNow());
    if (audio.state !== 'running') {
      held = { music, time: from };
      set({ status: 'paused' });
      return;
    }
    let start = audio.currentTime + LEAD;
    runs = [];
    count = null;
    const rate = rateOf(music);
    const bar = music.bars[Math.max(0, lastBefore(music.bars, from))];
    const beats = bar ? countIn(bar, counting, rate) : [];
    counted = counting;
    if (beats.length) {
      const zero = start - beats[0].time;
      count = {
        start,
        end: zero,
        beats: beats.map((b) => ({ time: zero + b.time, label: b.label })),
      };
      for (const b of count.beats) click(b.time, b.label === 1 ? 0 : 1, true);
      start = zero;
    }
    addRun(music, start, from);
    held = null;
    set({ status: count ? 'counting' : 'playing' });
    pump();
    stopTimer();
    timer = window.setInterval(pump, PUMP_MS);
    if (!state.fallback) keep(kitNow());
  }
  /** Save the rest of the kit quietly, so another score plays with no signal. */
  function keep(kit: KitChoice) {
    const saving = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
    if (!saving?.saveData) void saveKit(kit).catch(() => undefined);
  }

  /** Get the rest of a kit ready to answer quickly. A recorded one is only saved on the device: a
   * file takes a moment to decode when its drum is first struck, and a whole kit takes a lot of
   * memory. A kit drawn here takes little, but longer to draw. */
  function prepare(kit: KitChoice) {
    const key = JSON.stringify(kit);
    if (key === prepared) return;
    prepared = key;
    keep(kit);
    void (async () => {
      for (const source of sourcesOf(kit)) {
        if (prepared !== key) return;
        if ('model' in source && !source.id.endsWith(':mallet'))
          await bank.load(source).catch(() => undefined);
      }
    })();
  }

  /** The sounding run and the music time in it, as heard from the speaker. */
  function heard() {
    if (!context || !runs.length) return null;
    const { outputLatency = 0, baseLatency = 0 } = context;
    const time = context.currentTime - LIMITER - Math.min(0.35, outputLatency || baseLatency);
    const run = runs.findLast((r) => r.start <= time) ?? runs[0];
    return {
      run,
      clock: time,
      time: Math.min(run.to, run.from + Math.max(0, time - run.start) * run.rate),
    };
  }

  function play(
    owner: string,
    next: {
      sheet: DrumSheet;
      play: PlaySettings;
      sound: SoundSettings;
      bar?: number;
      index?: number;
    },
  ) {
    if (!wake()) return;
    // A kit still on its way for what played before must not reach this.
    swaps++;
    if (state.status !== 'stopped') silence();
    ({ sheet, play: playing, sound } = next);
    round = 0;
    state = { ...STOPPED, owner, speed: playing.speed };
    applySound(sound);
    claimSpeaker(true);
    const music = make(sheet, playing);
    const from = next.bar === undefined ? 0 : (barOf(music, next.bar, next.index)?.time ?? 0);
    void begin(music, from, playing.countIn);
  }
  function pause() {
    if (state.status !== 'playing' && state.status !== 'counting' && state.status !== 'loading')
      return;
    const at = heard();
    ticket++;
    // Stopped while counting in, it starts again from the same place.
    if (at) held = { music: at.run.music, time: count ? at.run.from : at.time };
    else if (pending?.from) held = { music: pending.music, time: pending.from };
    silence();
    claimSpeaker(false);
    set({ status: held ? 'paused' : 'stopped' });
  }
  function resume() {
    if (state.status !== 'paused' || !held || !wake()) return;
    claimSpeaker(true);
    // Coming back in needs only one bar's warning, from the top of a bar.
    const { music, time } = held;
    const counting = playing!.countIn === 'none' ? 'none' : '1bar';
    const bar = music.bars[Math.max(0, lastBefore(music.bars, time))];
    void begin(music, counting === 'none' ? time : bar.time, counting);
  }
  function stop(owner?: string) {
    if (owner && state.owner !== owner) return;
    ticket++;
    swaps++;
    if (state.status === 'stopped' && !pending) return;
    silence();
    held = null;
    claimSpeaker(false);
    set({ status: 'stopped', round: 0 });
  }
  /** Go to a bar, playing on if it was playing. A bar played more than once needs its place among
   * the played bars. Without one it stays in the same time through if it can. */
  function seek(bar: number, index?: number) {
    const at = heard();
    const music = pending?.music ?? at?.run.music ?? held?.music;
    if (!music) return;
    const here = placeAt(music, pending?.from ?? at?.time ?? held!.time);
    const to = barOf(music, bar, index, here?.pass);
    if (!to) return;
    if (pending) {
      pending.from = to.time;
      if (held) held = { music, time: to.time };
      set({});
      return;
    }
    if (state.status === 'paused') {
      held = { music, time: to.time };
      set({});
      return;
    }
    silence();
    void begin(music, to.time, 'none');
  }
  /** Change the score or how it is played, without missing a beat. */
  function update(next: { sheet?: DrumSheet; play?: PlaySettings; sound?: SoundSettings }) {
    if (next.sound) {
      const kits = (s: SoundSettings | null) => s && JSON.stringify([s.kit, s.kitParts]);
      const changed = kits(sound) !== kits(next.sound);
      if (changed) state = { ...state, fallback: false };
      sound = next.sound;
      if (context) {
        applySound(sound, context.currentTime);
        // Music on its way looks at the kit again before it starts.
        if (changed && state.status !== 'stopped' && !pending) void swapKit();
        if (state.status === 'playing') claimSpeaker(true);
      }
    }
    if (!playing || !sheet || (state.status === 'stopped' && !pending)) {
      playing = next.play ?? playing;
      return;
    }
    const before = playing;
    let changed = !!next.sheet && next.sheet !== sheet;
    sheet = next.sheet ?? sheet;
    playing = next.play ?? playing;
    if (before.click && !playing.click) for (const c of cancelClicks) if (!c.counted) c.cancel();
    // Speeding up leaves the speed raised. Turned off, it goes back to the one chosen.
    if (playing.speed !== before.speed || (before.climb && !playing.climb)) {
      changed ||= state.speed !== playing.speed;
      state = { ...state, speed: playing.speed };
    }
    changed ||= shapeOf(playing) !== shapeOf(before);
    // A click or the next count-in leaves the music as it is, and so does a loop until it ends.
    const looped = playing.loop !== before.loop && !count && runs.length > 0;
    if (!changed && !looped) return;
    const fresh = make(sheet, playing);
    if (pending || count) {
      // Not started yet: count in again with the new music, to the same place.
      const { music, from, counting } = pending ?? {
        music: runs[0].music,
        from: runs[0].from,
        counting: counted,
      };
      silence();
      void begin(fresh, samePlace(music, from, fresh), counting);
      return;
    }
    if (state.status === 'paused' && held) {
      held = { music: fresh, time: samePlace(held.music, held.time, fresh) };
      set({});
      return;
    }
    if (!context || !runs.length) return;
    const now = context.currentTime + SWITCH;
    const run = runs.findLast((r) => r.start <= now) ?? runs[0];
    const time = Math.max(run.from, run.from + (now - run.start) * run.rate);
    const place =
      time >= run.to - 1e-6 ? 0 : samePlace(run.music, Math.min(time, run.to - 1e-6), fresh);
    mixer.cancelFrom(now);
    for (const c of cancelClicks) if (c.time >= now) c.cancel();
    run.to = Math.min(run.to, time);
    run.stroke = run.music.strokes.length;
    run.beat = run.beats.length;
    runs = runs.filter((r) => r.start <= now);
    addRun(fresh, now, place);
    set({});
    if (lacks(fresh.strokes, kitNow())) void swapKit();
    pump();
  }
  /** Bring in another kit, or more of this one, while playing. The old one plays on until it is
   * ready. If it cannot be had, the drum machine steps in. */
  async function swapKit() {
    const mine = ++swaps;
    const strokes = runs.at(-1)?.music.strokes ?? held?.music.strokes ?? [];
    try {
      await load(strokes, kitNow());
    } catch {
      if (mine !== swaps) return;
      state = { ...state, fallback: true };
      set({});
      await load(strokes, BUILT_IN).catch(() => undefined);
    }
    if (mine !== swaps) return;
    switchTo(kitNow());
    if (!state.fallback) keep(kitNow());
  }

  // Leave enough queued to last until a hidden page is next woken.
  document.addEventListener('visibilitychange', pump);

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    state: () => state,
    play,
    pause,
    resume,
    stop,
    seek,
    update,
    position(): Position | null {
      const at = heard();
      if (count && at && context) {
        const place = placeAt(at.run.music, at.run.from);
        const beat = count.beats.findLast((b) => b.time <= at.clock);
        return place && { ...place, count: beat?.label ?? 0 };
      }
      const [music, time] = at ? [at.run.music, at.time] : held ? [held.music, held.time] : [];
      return music ? placeAt(music, time!) : null;
    },
    /** The bars being played, in the order they sound. */
    music: () => runs.at(-1)?.music ?? held?.music ?? null,
    /** How loud a strip is just now, from 0 to 1. Call `unmeter` once nothing shows it. */
    meter(strip: Strip) {
      if (context) meters ??= openMeters(context, { ...mixer.taps, click: clicks });
      return meters?.read(strip) ?? 0;
    },
    unmeter() {
      meters?.close();
      meters = null;
    },
    /** Play single hits at once, to hear a drum as it is written. */
    async audition(hits: readonly DrumHit[], settings: SoundSettings) {
      if (!wake() || pending || state.status === 'playing' || state.status === 'counting') return;
      const asked = context!.currentTime;
      sound ??= settings;
      applySound(settings);
      const kit = kitOf(settings);
      const strokes = soundsOf(hits);
      const ready = await load(strokes, kit).then(
        () => true,
        () => load(strokes, BUILT_IN).then(() => false),
      );
      prepare(kit);
      // Something else began while this loaded, or it would answer too late to make sense.
      if (runs.length || pending) return;
      rest();
      if (context!.currentTime - asked > 0.35) return;
      mixer.setKit(ready ? kit : BUILT_IN);
      // Keep what stood in for a missing sound, or it would be made afresh every time.
      bank.keep([...sourcesOf(kit), ...sourcesOf(BUILT_IN)]);
      const now = context!.currentTime + 0.005;
      for (const stroke of strokes)
        for (const hit of realise(stroke, { has: mixer.has }))
          mixer.strike(hit, now + (stroke.grace ? 0.09 : 0) + hit.offset);
    },
  };
}
export type Player = ReturnType<typeof createPlayer>;
