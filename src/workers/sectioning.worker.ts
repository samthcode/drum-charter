import { analyzeStructure, suggestSectionRoles } from '../lib/sectioning';
import type { LyricSource, Section } from '../lib/model';

self.onmessage = (
  event: MessageEvent<{ id: string; source?: LyricSource; sections?: Section[] }>,
) => {
  try {
    const { id, source, sections } = event.data;
    self.postMessage({
      id,
      result: source ? analyzeStructure(source) : suggestSectionRoles(sections ?? []),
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
