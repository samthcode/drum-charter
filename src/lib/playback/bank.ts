import type { DrawnTake } from './modelled';
import type { drawTakes } from './modelled';
import { soundUrl, type Source } from './kits';

/** One recorded or drawn stroke, ready to play. */
export type Take = {
  buffer: AudioBuffer;
  /** Where the stroke is in the buffer, in seconds. */
  offset: number;
  length: number;
  strength: number;
  loudness: number;
};

/** Where every sound file has its click. A decoder may start an MP3 a few milliseconds early or
 * late, so each file is measured from its click and every stroke lands exactly. */
const SYNC = 0.1;
function clickOffset(buffer: AudioBuffer) {
  const samples = buffer.getChannelData(0);
  const end = Math.min(samples.length, Math.round(buffer.sampleRate * 0.2));
  let at = 0;
  for (let i = 0; i < end; i++) if (Math.abs(samples[i]) > Math.abs(samples[at])) at = i;
  return at / buffer.sampleRate - SYNC;
}

type Draw = (...args: Parameters<typeof drawTakes>) => Promise<DrawnTake[]>;
let worker: Worker | undefined;
let requests = 0;
const drawInWorker: Draw = (...args) =>
  new Promise((resolve, reject) => {
    worker ??= new Worker(new URL('./modelled.worker.ts', import.meta.url));
    const id = ++requests;
    const from = worker;
    const done = () => {
      from.removeEventListener('message', heard);
      from.removeEventListener('error', failed);
    };
    const heard = ({ data }: MessageEvent<{ id: number; takes: DrawnTake[] }>) => {
      if (data.id !== id) return;
      done();
      resolve(data.takes);
    };
    const failed = (event: ErrorEvent) => {
      done();
      reject(new Error(event.message));
    };
    from.addEventListener('message', heard);
    from.addEventListener('error', failed);
    from.postMessage({ id, args });
  });

/** Loads sounds and keeps them ready. A file or a drawing is only ever fetched once. */
export function createBank(
  context: BaseAudioContext,
  {
    draw = drawInWorker,
    read = async (file: string) => {
      const response = await fetch(soundUrl(file));
      if (!response.ok) throw new Error(`Sound ${file}: ${response.status}`);
      return response.arrayBuffer();
    },
  }: { draw?: Draw; read?: (file: string) => Promise<ArrayBuffer> } = {},
) {
  const files = new Map<string, Promise<{ buffer: AudioBuffer; shift: number }>>();
  const loading = new Map<string, Promise<void>>();
  const ready = new Map<string, Take[]>();

  const file = (name: string) => {
    let found = files.get(name);
    if (!found) {
      found = read(name)
        .then((data) => context.decodeAudioData(data))
        .then((buffer) => ({ buffer, shift: clickOffset(buffer) }));
      files.set(name, found);
      // A download that failed may work next time.
      found.catch(() => files.delete(name));
    }
    return found;
  };

  const fetchTakes = async (source: Source): Promise<Take[]> => {
    if ('file' in source) {
      const { buffer, shift } = await file(source.file);
      return source.strokes.map(([start, length, strength, loudness]) => ({
        buffer,
        offset: start + shift,
        length,
        strength,
        loudness,
      }));
    }
    const { kit, voice, sound } = source.model;
    const drawn = await draw(kit, voice, sound, context.sampleRate);
    return drawn.map(({ samples, strength, loudness }) => {
      const buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.copyToChannel(samples, 0);
      return { buffer, offset: 0, length: buffer.duration, strength, loudness };
    });
  };

  return {
    /** The strokes of a sound, once loaded. */
    takes: (source: Source) => ready.get(source.id),
    load(source: Source): Promise<void> {
      let job = loading.get(source.id);
      if (!job) {
        const started = fetchTakes(source).then((takes) => {
          // It may have been let go of while it loaded.
          if (loading.get(source.id) === started) ready.set(source.id, takes);
        });
        job = started;
        loading.set(source.id, job);
        job.catch(() => loading.delete(source.id));
      }
      return job;
    },
    /** Let go of everything a new choice of kits no longer uses. */
    keep(sources: Iterable<Source>) {
      const ids = new Set<string>();
      const names = new Set<string>();
      for (const source of sources) {
        ids.add(source.id);
        if ('file' in source) names.add(source.file);
      }
      for (const id of loading.keys())
        if (!ids.has(id)) {
          loading.delete(id);
          ready.delete(id);
        }
      for (const name of files.keys()) if (!names.has(name)) files.delete(name);
    },
  };
}
export type Bank = ReturnType<typeof createBank>;
