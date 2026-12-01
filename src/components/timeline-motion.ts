import { prefersReducedMotion } from '@/lib/motion';

type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
export type TimelineMotion = {
  editing: boolean;
  paired?: boolean;
  scrollTop?: number;
  centres: Map<string, number>;
  fields: Map<string, Point>;
  pills: Map<string, Box>;
  headers: Map<string, Point>;
  animations: Map<HTMLElement, Animation>;
};

const motion = { duration: 460, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
const matrix = (element: HTMLElement) => new DOMMatrixReadOnly(getComputedStyle(element).transform);

function animate(state: TimelineMotion, element: HTMLElement, keyframes: Keyframe[]) {
  state.animations.get(element)?.cancel();
  const animation = element.animate(keyframes, motion);
  state.animations.set(element, animation);
  void animation.finished
    .then(() => {
      if (state.animations.get(element) === animation) state.animations.delete(element);
    })
    .catch(() => {});
}

/** Keep text and column headers at their previous visible positions while layout changes underneath.
 *  Reads all geometry first, then dispatches all WAAPI writes to avoid layout thrashing. */
export function moveTimeline(
  rows: HTMLElement[],
  state: TimelineMotion,
  editing: boolean,
  head?: HTMLElement | null,
  paired = false,
) {
  const changedMode = state.editing !== editing;
  const changedLayout = changedMode || (state.paired !== undefined && state.paired !== paired);
  const scrollTop = rows[0]?.closest('.sheet-scroll')?.scrollTop ?? 0;
  const scrollDelta = changedMode ? scrollTop - (state.scrollTop ?? scrollTop) : 0;
  state.scrollTop = scrollTop;
  const reduced = prefersReducedMotion();
  const centres = new Map<string, number>();
  const fields = new Map<string, Point>();
  const pills = new Map<string, Box>();
  const headers = new Map<string, Point>();
  const pending: { element: HTMLElement; keyframes: Keyframe[] }[] = [];

  // Phase 1a: Measure column headers relative to viewport X and timeline Y.
  if (head) {
    const timelineRoot = head.closest<HTMLElement>('.timeline');
    const rootTop = timelineRoot?.getBoundingClientRect().top ?? 0;
    for (const col of head.querySelectorAll<HTMLElement>('[data-col]')) {
      const key = col.dataset.col!;
      const rect = col.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const transform = matrix(col);
      const next = { x: rect.left - transform.m41, y: rect.top - rootTop - transform.m42 };
      headers.set(key, next);
      if (reduced || !changedLayout) continue;
      const old = state.headers.get(key);
      if (old) {
        const dx = old.x + transform.m41 - next.x;
        const dy = old.y + transform.m42 - next.y;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          pending.push({
            element: col,
            keyframes: [
              { transform: `translate(${dx}px, ${dy}px)` },
              { transform: 'translate(0, 0)' },
            ],
          });
        }
      } else if (state.headers.size > 0) {
        pending.push({
          element: col,
          keyframes: [
            { opacity: 0, transform: 'translateX(6px)' },
            { opacity: 1, transform: 'translateX(0)' },
          ],
        });
      }
    }
  }

  // Phase 1b: Measure all rows and compute keyframes without mutating styles/animations.
  for (const row of rows) {
    const id = row.dataset.sectionId!;
    const centre = row.offsetTop + row.offsetHeight / 2;
    centres.set(id, centre);
    const previous = state.centres.get(id);
    const rowTransform = matrix(row);
    if (
      !reduced &&
      previous != null &&
      Math.abs(previous + rowTransform.m42 - centre + scrollDelta) > 0.5
    ) {
      pending.push({
        element: row,
        keyframes: [
          { transform: `translateY(${previous + rowTransform.m42 - centre + scrollDelta}px)` },
          { transform: 'translateY(0)' },
        ],
      });
    } else if (!reduced && previous == null && state.centres.size) {
      pending.push({
        element: row,
        keyframes: [
          { opacity: 0, transform: 'translateY(6px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
      });
    }
    const rowRect = row.getBoundingClientRect();
    const main = row.querySelector<HTMLElement>('.timeline-main');
    const mainRect = main?.getBoundingClientRect() ?? rowRect;
    // Measure fields relative to timeline-main so horizontal spine motion is owned solely by CSS
    // --timeline-spine-x and never double-counted or jarred on rapid toggles.
    const anchor = (element: HTMLElement, kind: string, layer: string): Point => {
      const transform = matrix(element);
      let target: HTMLElement = element;
      if (layer === 'edit')
        target =
          element.querySelector<HTMLElement>(kind === 'type' ? 'button > span' : 'input') ??
          element;
      const rect = target.getBoundingClientRect();
      const padding =
        kind === 'notes' && layer === 'edit'
          ? parseFloat(getComputedStyle(target).paddingLeft) * matrix(target).m11
          : 0;
      return {
        x:
          (kind === 'bars' ? rect.x + rect.width / 2 : rect.x + padding) -
          mainRect.x -
          transform.m41,
        y: rect.y + rect.height / 2 - mainRect.y - mainRect.height / 2 - transform.m42,
      };
    };
    for (const kind of ['type', 'bars', 'notes', 'selector']) {
      const read =
        kind === 'selector'
          ? null
          : row.querySelector<HTMLElement>(
              kind === 'type'
                ? '.timeline-section'
                : kind === 'bars'
                  ? '.timeline-bars'
                  : '.timeline-notes, .timeline-cue',
            );
      const edit = row.querySelector<HTMLElement>(
        kind === 'selector'
          ? '.timeline-selector'
          : `.timeline-${kind === 'type' ? 'type' : kind === 'bars' ? 'bar' : 'notes'}-cell`,
      );
      const active = editing ? edit : (read ?? edit);
      if (!active) continue;
      const destination = anchor(active, kind, editing || !read ? 'edit' : 'read');
      const key = `${id}:${kind}`;
      fields.set(key, destination);
      const old = state.fields.get(key);
      if (!old || reduced || !changedMode) continue;
      const departing = state.editing ? edit : read;
      const offset = departing ? matrix(departing) : new DOMMatrixReadOnly();
      const start = { x: old.x + offset.m41, y: old.y + offset.m42 };
      for (const [element, layer] of [
        [read, 'read'],
        [edit, 'edit'],
      ] as const) {
        if (!element) continue;
        const origin = anchor(element, kind, layer);
        pending.push({
          element,
          keyframes: [
            { transform: `translate(${start.x - origin.x}px, ${start.y - origin.y}px)` },
            {
              transform: `translate(${destination.x - origin.x}px, ${destination.y - origin.y}px)`,
            },
          ],
        });
      }
    }
    const pill = row.querySelector<HTMLElement>('.timeline-pill');
    if (pill && main) {
      const box = {
        x: mainRect.x - rowRect.x,
        y: mainRect.y + mainRect.height / 2 - rowRect.y - rowRect.height / 2,
        width: mainRect.width,
        height: mainRect.height,
      };
      const old = state.pills.get(id);
      pills.set(id, box);
      if (changedMode && old && !reduced && box.width > 0 && box.height > 0) {
        const transform = matrix(pill);
        const y = old.y + transform.m42 - box.y;
        const scaleY = Math.max(0.2, (old.height * transform.m22) / box.height);
        pending.push({
          element: pill,
          keyframes: [
            { transform: `translateY(${y}px) scaleY(${scaleY})` },
            { transform: 'translateY(0) scaleY(1)' },
          ],
        });
        // Start marker from its exact in-flight vertical offset so rapid toggles reverse seamlessly.
        const marker = row.querySelector<HTMLElement>('.timeline-marker-slot');
        if (marker) {
          const markerY = old.y + matrix(marker).m42 - box.y;
          if (Math.abs(markerY) > 0.5)
            pending.push({
              element: marker,
              keyframes: [
                { transform: `translateY(${markerY}px)` },
                { transform: 'translateY(0)' },
              ],
            });
        }
      }
    }
  }

  // Phase 2: Dispatch all WAAPI animations in one clean write batch.
  for (const item of pending) animate(state, item.element, item.keyframes);

  state.editing = editing;
  state.paired = paired;
  state.centres = centres;
  state.fields = fields;
  state.pills = pills;
  state.headers = headers;
}
