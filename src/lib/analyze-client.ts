import type { LyricSource, Section } from './model';
import { uid } from './uid';

export function analyzeInWorker(source: LyricSource, signal?: AbortSignal): Promise<Section[]> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Analysis cancelled.'));
      return;
    }
    const worker = new Worker(new URL('../workers/sectioning.worker.ts', import.meta.url));
    const id = uid();
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.terminate();
    };
    const abort = () => {
      cleanup();
      reject(new Error('Analysis cancelled. Your current sections are unchanged.'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Analysis timed out. Try manual slicing; your lyrics are unchanged.'));
    }, 10_000);
    signal?.addEventListener('abort', abort, { once: true });
    worker.onerror = () => {
      cleanup();
      reject(new Error('The analyzer could not start. Manual slicing is still available.'));
    };
    worker.onmessage = (event) => {
      if (event.data.id !== id) return;
      cleanup();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.result);
    };
    worker.postMessage({ id, source });
  });
}
