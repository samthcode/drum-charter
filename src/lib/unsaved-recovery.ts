import { ConflictError, parseTrustedLibrary, readSaved, saveLibrary } from './library-store';
import type { Library } from './model-core';
import { dropUnsaved, listUnsaved, type Unsaved } from './unsaved';

/**
 * Put back the edits earlier pages left behind, before the library opens. A copy is saved
 * first and shown only if that works, so one that cannot be saved never stands between a
 * person and the library on disk. It goes back only over the library it was made on; any
 * other is returned in `leftBehind`, still kept, to be offered as a file.
 */
export async function recoverUnsaved(
  saved: Library,
  tidy: (library: Library) => void,
): Promise<{ library: Library; leftBehind: Unsaved[] }> {
  let library = saved;
  const leftBehind: Unsaved[] = [];
  for (const kept of listUnsaved()) {
    for (let retry = true; ; retry = false) {
      const disk = await readSaved();
      library = disk.library;
      const landed = disk.saves.find((save) => save.page === kept.page);
      if (landed && landed.edit >= kept.edit) {
        dropUnsaved(kept.page);
        break;
      }
      // The page's own save may have landed after the copy was made, with earlier edits in it.
      if (library.revision !== kept.revision && library.revision !== landed?.revision) {
        leftBehind.push(kept);
        break;
      }
      try {
        const next = await parseTrustedLibrary(structuredClone(kept.library));
        tidy(next);
        library = { ...next, revision: await saveLibrary(next, library.revision, kept) };
        dropUnsaved(kept.page);
        break;
      } catch (error) {
        // Another tab opening at the same moment may have put this very copy back.
        if (retry && error instanceof ConflictError) continue;
        leftBehind.push(kept);
        break;
      }
    }
  }
  return { library, leftBehind };
}
