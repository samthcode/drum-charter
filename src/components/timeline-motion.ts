type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
export type TimelineMotion = {
  editing: boolean;
  scrollTop?: number;
  centres: Map<string, number>;
  fields: Map<string, Point>;
  pills: Map<string, Box>;
  animations: Map<HTMLElement, Animation>;
};

const motion = { duration: 320, easing: 'cubic-bezier(.22,1,.36,1)' };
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

/** Keep text at its previous visible position while the row's layout changes underneath it. */
export function moveTimeline(rows: HTMLElement[], state: TimelineMotion, editing: boolean) {
  const changedMode = state.editing !== editing;
  const scrollTop = rows[0]?.closest('.sheet-scroll')?.scrollTop ?? 0;
  const scrollDelta = changedMode ? scrollTop - (state.scrollTop ?? scrollTop) : 0;
  state.scrollTop = scrollTop;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const centres = new Map<string, number>();
  const fields = new Map<string, Point>();
  const pills = new Map<string, Box>();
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
      animate(state, row, [
        { transform: `translateY(${previous + rowTransform.m42 - centre + scrollDelta}px)` },
        { transform: 'translateY(0)' },
      ]);
    } else if (!reduced && previous == null && state.centres.size) {
      animate(state, row, [
        { opacity: 0, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ]);
    }
    const rowRect = row.getBoundingClientRect();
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
          rowRect.x -
          transform.m41,
        y: rect.y + rect.height / 2 - rowRect.y - rowRect.height / 2 - transform.m42,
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
        animate(state, element, [
          { transform: `translate(${start.x - origin.x}px, ${start.y - origin.y}px)` },
          { transform: `translate(${destination.x - origin.x}px, ${destination.y - origin.y}px)` },
        ]);
      }
    }
    const pill = row.querySelector<HTMLElement>('.timeline-pill');
    const main = row.querySelector<HTMLElement>('.timeline-main');
    if (pill && main) {
      const rect = main.getBoundingClientRect();
      const box = {
        x: rect.x - rowRect.x,
        y: rect.y + rect.height / 2 - rowRect.y - rowRect.height / 2,
        width: rect.width,
        height: rect.height,
      };
      const old = state.pills.get(id);
      pills.set(id, box);
      if (changedMode && old && !reduced) {
        const transform = matrix(pill);
        const y = old.y + transform.m42 - box.y;
        animate(state, pill, [
          {
            transform: `translate(${old.x + transform.m41 - box.x}px, ${old.y + transform.m42 - box.y}px) scale(${(old.width * transform.m11) / box.width}, ${(old.height * transform.m22) / box.height})`,
          },
          { transform: 'translate(0, 0) scale(1)' },
        ]);
        // Share the pill's vertical motion, while the spine owns the horizontal axis.
        const marker = row.querySelector<HTMLElement>('.timeline-marker-slot');
        if (marker)
          animate(state, marker, [
            { transform: `translateY(${y}px)` },
            { transform: 'translateY(0)' },
          ]);
      }
    }
  }
  state.editing = editing;
  state.centres = centres;
  state.fields = fields;
  state.pills = pills;
}
