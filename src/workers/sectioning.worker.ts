import { analyzeStructure } from '../lib/sectioning';
import type { LyricSource } from '../lib/model';

self.onmessage = (event: MessageEvent<{ id: string; source: LyricSource }>) => {
  try {
    const { id, source } = event.data;
    self.postMessage({
      id,
      result: analyzeStructure(source),
    });
  } catch (error) {
    self.postMessage({
      id: event.data.id,
      error:
        error instanceof Error
          ? error.message
          : 'Analysis failed. Manual slicing remains available.',
    });
  }
};
