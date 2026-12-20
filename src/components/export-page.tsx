'use client';

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import { ChevronLeft, ChevronRight, ChevronUp, Copy, Download, FileDown } from 'lucide-react';
import { chartDisplayNames, chartsForSong, mainChart, songHubHref } from '@/lib/chart-names';
import { scoreMeta, scoreName } from '@/lib/drums';
import {
  EXPORT_FORMATS,
  chartDocument,
  copyName,
  defaultPresetId,
  exportFileName,
  newLookPreset,
  presetOptions,
  resolveLook,
  type ExportFormat,
} from '@/lib/export';
import { pluralize } from '@/lib/format';
import { downloadFile } from '@/lib/library-store';
import type { Library } from '@/lib/model-core';
import { useAppSearchParams as useSearchParams } from '@/lib/navigation';
import type { Hit, Page } from '@/lib/print/display';
import { unprintable } from '@/lib/print/fonts';
import { layoutChart, layoutScore, layoutSet } from '@/lib/print/layout';
import {
  CHART_CONTROLS,
  SCORE_CONTROLS,
  SETLIST_CONTROLS,
  groupsForElement,
  hasEdits,
  lookEdits,
  sectionLook,
  type ChartLook,
  type ControlGroup,
  type LookKind,
  type ScoreLook,
  type SectionException,
  type SectionKey,
} from '@/lib/print/look';
import { chartText, scoreText, setlistText } from '@/lib/print/text';
import { resolveSetlistEntry, setlistExport } from '@/lib/setlists';
import {
  ElementView,
  ExceptionList,
  PresetPicker,
  PresetSheet,
  SummaryView,
  type AnyLook,
  type Preset,
  type Selection,
} from './export-inspector';
import { AppLink as Link } from './app-link';
import { NotFoundPage } from './not-found';
import { PillAnchorLink, PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import { PRINT_FONT_CSS, PrintPage, type HitHandlers } from './print-page';
import { useToast } from './toast';
import { EmptyState } from './ui';
import { useWorkspace } from './workspace';
import styles from './export-page.module.css';

export type ExportTarget = { kind: 'chart' | 'setlist' | 'score'; id: string };

type Groups = readonly ControlGroup<AnyLook>[];
type Sections = Record<string, SectionException>;
type Choice = { preset: string; edits: Partial<AnyLook>; sections: Sections };
type Output = { pages: () => Page[]; text: (md: boolean) => string };

type Subject = {
  kind: LookKind;
  groups: Groups;
  title: string;
  sub: string;
  backHref: string;
  backLabel: string;
  fileName: string;
  /** What this export printed with last time, if anything. */
  stored: { preset: string; edits?: object; sections?: Sections } | undefined;
  /** Section names, for single charts only: their exceptions are edited here. */
  sections: ReadonlyMap<string, string> | undefined;
  /** Why this can't be exported, if it can't. */
  blocked: string;
  produce: (look: AnyLook, sections: Sections) => Output;
  /** The first page alone, for preset thumbnails. */
  thumb: (look: AnyLook, sections: Sections) => Page | undefined;
  store: (library: Library, choice: Choice) => void;
};

/** The stored form of a choice: empty parts, and exceptions for sections since deleted, left
 * out. */
function stored(choice: Choice, names?: ReadonlyMap<string, string>) {
  const sections = Object.entries(choice.sections).filter(([id]) => names?.has(id));
  return {
    preset: choice.preset,
    ...(hasEdits(choice.edits) ? { edits: structuredClone(choice.edits) } : {}),
    ...(sections.length ? { sections: structuredClone(Object.fromEntries(sections)) } : {}),
  };
}

function useSubject(target: ExportTarget): Subject | null {
  const { library } = useWorkspace();
  // Opened from an arrangement on the song hub: Back returns there, keeping its Current.
  const hub = useSearchParams().get('hub');
  return useMemo((): Subject | null => {
    if (target.kind === 'chart') {
      const chart = library.charts.find((item) => item.id === target.id);
      const song = chart && library.songs.find((item) => item.id === chart.songId);
      if (!chart || !song) return null;
      const name = chartDisplayNames(library.charts).get(chart.id) ?? chart.content.name;
      const isMain = mainChart(library.charts, song)?.id === chart.id;
      const names = new Map(chartDocument(chart, song).sections.map((s) => [s.id, s.name]));
      const produce = (look: AnyLook, sections: Sections): Output => {
        const doc = chartDocument(chart, song, look as ChartLook, sections);
        return { pages: () => layoutChart(doc), text: (md) => chartText(doc, md) };
      };
      return {
        kind: 'chart',
        groups: CHART_CONTROLS as Groups,
        title: song.title,
        sub: isMain ? 'Main arrangement' : `${name} arrangement`,
        backHref:
          hub === null ? `/charts/${chart.id}/edit` : songHubHref(song.id, hub || undefined),
        backLabel: hub === null ? 'Back to chart' : 'Back to arrangements',
        fileName: exportFileName({
          title: song.title,
          artist: song.artist,
          arrangement: chartsForSong(library.charts, song.id).length > 1 ? name : null,
        }),
        stored: chart.exportLook,
        sections: names,
        blocked: '',
        produce,
        thumb: (look, sections) => produce(look, sections).pages()[0],
        // Export looks are presentation, not content: they never bump the chart's updatedAt.
        store: (lib, choice) => {
          const item = lib.charts.find((c) => c.id === chart.id);
          if (item) item.exportLook = stored(choice, names);
        },
      };
    }
    if (target.kind === 'setlist') {
      const setlist = library.setlists.find((item) => item.id === target.id);
      if (!setlist) return null;
      const build = (look: AnyLook) => setlistExport(library, setlist, look as ChartLook);
      const missing = setlist.entries.some((entry) => !resolveSetlistEntry(library, entry));
      return {
        kind: 'chart',
        groups: SETLIST_CONTROLS as Groups,
        title: setlist.name,
        sub: `Setlist · ${pluralize(setlist.entries.length, 'song')}`,
        backHref: `/setlists/${setlist.id}`,
        backLabel: 'Back to setlist',
        fileName: exportFileName({ title: setlist.name }),
        stored: setlist.exportLook,
        sections: undefined,
        blocked: missing
          ? 'A saved copy is missing. Restore its backup or remove the entry.'
          : setlist.entries.length
            ? ''
            : 'Add songs to this setlist to export it.',
        produce: (look) => {
          const { cover, entries } = build(look);
          return {
            pages: () => layoutSet(cover, entries, look as ChartLook),
            text: (md) => setlistText(setlist, entries, look as ChartLook, md),
          };
        },
        // The first song's first page shows what a preset looks like; every cover looks alike.
        thumb: (look) => layoutSet(null, build(look).entries.slice(0, 1), look as ChartLook)[0],
        store: (lib, choice) => {
          const item = lib.setlists.find((s) => s.id === setlist.id);
          if (item) item.exportLook = stored(choice);
        },
      };
    }
    const sheet = library.sheetMusic?.find((item) => item.id === target.id);
    if (!sheet) return null;
    const produce = (look: AnyLook): Output => ({
      pages: () => layoutScore(sheet, look as ScoreLook),
      text: (md) => scoreText(sheet, look as ScoreLook, md),
    });
    return {
      kind: 'score',
      groups: SCORE_CONTROLS as Groups,
      title: scoreName(sheet),
      sub: `Drums · ${scoreMeta(sheet)}`,
      backHref: '/sheet-music',
      backLabel: 'Back to Sheet Music',
      fileName: exportFileName({ title: scoreName(sheet) }),
      stored: library.looks?.scoreLook,
      sections: undefined,
      blocked: '',
      produce,
      thumb: (look) => produce(look).pages()[0],
      store: (lib, choice) => {
        lib.looks ??= { defaultProfile: null, presets: [] };
        lib.looks.scoreLook = stored(choice);
      },
    };
  }, [library, target.kind, target.id, hub]);
}

// A landscape phone is too short for a bottom sheet, so it gets the side-by-side layout too.
const WIDE = '(min-width: 900px), (min-width: 600px) and (max-height: 500px)';
function useWide() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener('change', notify);
      return () => query.removeEventListener('change', notify);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

/** Browsers (Safari included) name a saved PDF after the page title, so the export page is
 * titled after the export while it is open. The app's metadata can rewrite the title after
 * navigation, so put it back whenever the head changes. */
function useDocumentTitle(title: string) {
  useEffect(() => {
    const previous = document.title;
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = previous;
    };
  }, [title]);
}

type PdfJob = { pages: Page[]; bytes?: Uint8Array; promise: Promise<Uint8Array> };

function makePdf(pages: Page[], title: string): PdfJob {
  const job: PdfJob = {
    pages,
    promise: import('@/lib/print/pdf').then(({ writePdf }) => writePdf(pages, { title })),
  };
  job.promise.then(
    (bytes) => {
      job.bytes = bytes;
    },
    () => {},
  );
  return job;
}

/** Share sheets suit phones and tablets; a desktop browser downloads instead. */
function shareable(file: File) {
  return (
    typeof navigator.share === 'function' &&
    window.matchMedia('(pointer: coarse)').matches &&
    navigator.canShare?.({ files: [file] }) === true
  );
}

export function ExportPage({ target }: { target: ExportTarget }) {
  const { ready } = useWorkspace();
  const subject = useSubject(target);
  if (!ready) return null;
  if (!subject)
    return (
      <NotFoundPage title="Nothing to export here">
        This {target.kind === 'score' ? 'score' : target.kind} isn’t saved on this device.
      </NotFoundPage>
    );
  return <ExportEditor key={`${target.kind}:${target.id}`} subject={subject} />;
}

const PERSIST_MS = 400;

function ExportEditor({ subject }: { subject: Subject }) {
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const wide = useWide();
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [choice, setChoice] = useState<Choice>(() => {
    const resolved = resolveLook(subject.kind, library, subject.stored);
    return {
      preset: resolved.preset.id,
      edits: resolved.edits,
      sections: subject.stored?.sections ?? {},
    };
  });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [opened, setOpened] = useState<ControlGroup<AnyLook> | 'page' | null>(null);
  const [scope, setScope] = useState<'all' | 'section'>('all');
  const [hovered, setHovered] = useState<ControlGroup<AnyLook> | 'page' | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [managing, setManaging] = useState(false);
  const [saving, setSaving] = useState(false);

  // Memoised, so hovering or selecting doesn't lay the pages out again.
  const { preset, look } = useMemo(
    () =>
      resolveLook(subject.kind, { looks: library.looks }, choice) as {
        preset: { id: string; name: string; look: AnyLook; mine: boolean };
        look: AnyLook;
      },
    [subject.kind, library.looks, choice],
  );
  const dirty = hasEdits(choice.edits);
  const options = useMemo(
    () => presetOptions(subject.kind, { looks: library.looks }),
    [subject.kind, library.looks],
  );
  // Charts and setlists start from the default preset (Stand unless one is chosen).
  const defaultId =
    subject.kind === 'chart' ? defaultPresetId(subject.kind, { looks: library.looks }) : undefined;

  // Persist each change at once, except a slider drag, which writes once it settles.
  const gentle = useRef(false);
  const latest = useRef({ subject, choice });
  useEffect(() => {
    latest.current = { subject, choice };
  }, [subject, choice]);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (!pending.current) return;
    clearTimeout(pending.current);
    pending.current = null;
    const { subject, choice } = latest.current;
    mutate((lib) => subject.store(lib, choice));
  }, [mutate]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(flush, gentle.current ? PERSIST_MS : 0);
    gentle.current = false;
  }, [choice, flush]);
  useEffect(() => {
    // Leaving the page (or the tab) saves at once.
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  // Layout follows the controls a beat behind, so sliders stay smooth on long charts.
  const deferredLook = useDeferredValue(look);
  const deferredSections = useDeferredValue(choice.sections);
  const output = useMemo(
    () => subject.produce(deferredLook, deferredSections),
    [subject, deferredLook, deferredSections],
  );
  const pages = useMemo(() => (format === 'pdf' ? output.pages() : []), [output, format]);
  const text = useMemo(
    () => (format === 'pdf' ? '' : output.text(format === 'markdown')),
    [output, format],
  );
  const missing = useMemo(() => unprintable(pages), [pages]);

  const thumbs = useMemo(
    () =>
      options.map((option): Preset => ({
        id: option.id,
        name: option.name,
        mine: option.mine,
        // Each preset as saved, without this chart's own exceptions.
        thumb: subject.thumb(option.look, {}),
      })),
    [options, subject],
  );
  const currentPreset = thumbs.find((item) => item.id === preset.id) ?? thumbs[0];

  useDocumentTitle(subject.fileName);

  // The PDF is made in the background as the preview settles, so tapping Save PDF can hand it
  // to the share sheet straight away (sharing has to follow the tap without a wait).
  const pdf = useRef<PdfJob | null>(null);
  useEffect(() => {
    if (format !== 'pdf' || subject.blocked || !pages.length) return;
    const timer = setTimeout(() => {
      if (pdf.current?.pages !== pages) pdf.current = makePdf(pages, subject.fileName);
    }, 700);
    return () => clearTimeout(timer);
  }, [pages, format, subject.blocked, subject.fileName]);

  const deliver = useCallback(
    (bytes: Uint8Array) => {
      const name = `${subject.fileName}.pdf`;
      const file = new File([bytes as BlobPart], name, { type: 'application/pdf' });
      const download = () => {
        downloadFile(name, file, 'application/pdf');
        showToast('PDF downloaded');
      };
      if (!shareable(file)) return download();
      navigator.share({ files: [file] }).catch((error: unknown) => {
        // Closing the share sheet is a choice, not a failure.
        if ((error as { name?: string })?.name !== 'AbortError') download();
      });
    },
    [subject.fileName, showToast],
  );

  async function savePdf() {
    if (subject.blocked || !pages.length) return;
    let job = pdf.current;
    if (job?.pages !== pages) job = pdf.current = makePdf(pages, subject.fileName);
    if (job.bytes) return deliver(job.bytes);
    setSaving(true);
    try {
      deliver(await job.promise);
    } catch {
      pdf.current = null;
      showToast('Couldn’t make the PDF. Check your connection and try again.', { tone: 'notice' });
    } finally {
      setSaving(false);
    }
  }

  const markdown = format === 'markdown';
  function downloadText() {
    downloadFile(
      `${subject.fileName}.${markdown ? 'md' : 'txt'}`,
      text,
      markdown ? 'text/markdown;charset=utf-8' : undefined,
    );
    showToast(markdown ? 'Markdown downloaded' : 'Plain text downloaded');
  }
  function copyText() {
    void navigator.clipboard?.writeText(text).then(
      () => showToast(markdown ? 'Markdown copied' : 'Plain text copied'),
      () => showToast('Couldn’t copy. Use Download instead.', { tone: 'notice' }),
    );
  }

  /* ── Changing the look ── */

  // With a single section, "only this section" would be the same as every section.
  const selectedSection = subject.sections && subject.sections.size > 1 && selection?.section;
  const sectionScoped = scope === 'section' && selectedSection;
  function setValue(key: string, value: unknown, drag = false) {
    gentle.current = drag;
    setChoice((previous) => {
      if (sectionScoped) {
        const id = selectedSection.id;
        const next: SectionException = { ...previous.sections[id] };
        // Matching every section is no exception at all.
        if ((look as Record<string, unknown>)[key] === value) delete next[key as SectionKey];
        else (next as Record<string, unknown>)[key] = value;
        const sections = { ...previous.sections };
        if (Object.keys(next).length) sections[id] = next;
        else delete sections[id];
        return { ...previous, sections };
      }
      const nextLook = { ...look, [key]: value } as AnyLook;
      return { ...previous, edits: lookEdits(nextLook, preset.look) };
    });
  }
  function removeException(id: string, key: SectionKey) {
    setChoice((previous) => {
      const next = { ...previous.sections[id] };
      delete next[key];
      const sections = { ...previous.sections };
      if (Object.keys(next).length) sections[id] = next;
      else delete sections[id];
      return { ...previous, sections };
    });
  }
  function resetSection(id: string, name: string) {
    setChoice((previous) => {
      const sections = { ...previous.sections };
      delete sections[id];
      return { ...previous, sections };
    });
    showToast(`${name} follows every section again`);
  }

  /* ── Presets ── */

  function pickPreset(id: string) {
    setChoice((previous) => ({ ...previous, preset: id, edits: {} }));
  }
  function revert() {
    setChoice((previous) => ({ ...previous, edits: {} }));
    showToast(`Back to ${preset.name}`);
  }
  function save() {
    if (preset.mine) {
      mutate((lib) => {
        const saved = lib.looks?.presets.find((item) => item.id === preset.id);
        if (!saved) return;
        if (subject.kind === 'score') saved.score = look as ScoreLook;
        else saved.look = look as ChartLook;
      });
      setChoice((previous) => ({ ...previous, edits: {} }));
      showToast(`Saved “${preset.name}”`);
      return;
    }
    const name = copyName(
      preset.name,
      options.map((option) => option.name),
    );
    const created = newLookPreset(subject.kind, name, look);
    mutate((lib) => {
      lib.looks ??= { defaultProfile: null, presets: [] };
      lib.looks.presets.push(created);
    });
    setChoice((previous) => ({ ...previous, preset: created.id, edits: {} }));
    showToast(`Saved as “${name}”`, {
      action: { label: 'Rename', onClick: () => setManaging(true) },
    });
  }
  function rename(name: string) {
    mutate((lib) => {
      const saved = lib.looks?.presets.find((item) => item.id === preset.id);
      if (saved) saved.name = name;
    });
  }
  function makeDefault(on: boolean) {
    mutate((lib) => {
      lib.looks ??= { defaultProfile: null, presets: [] };
      if (on) lib.looks.defaultPreset = preset.id;
      else delete lib.looks.defaultPreset;
    });
  }
  function deletePreset() {
    const presets = library.looks?.presets ?? [];
    const index = presets.findIndex((item) => item.id === preset.id);
    if (index < 0) return;
    const removed = structuredClone(presets[index]);
    const wasDefault = library.looks?.defaultPreset === removed.id;
    const before = choice;
    mutate((lib) => {
      if (!lib.looks) return;
      lib.looks.presets = lib.looks.presets.filter((item) => item.id !== removed.id);
      if (lib.looks.defaultPreset === removed.id) delete lib.looks.defaultPreset;
    });
    // The library here is from before the delete, so a deleted default falls back by hand.
    const fallback = wasDefault ? options[0].id : defaultPresetId(subject.kind, library);
    setChoice((previous) => ({ ...previous, preset: fallback, edits: {} }));
    showToast(`Deleted “${removed.name}”`, {
      action: {
        label: 'Undo',
        onClick: () => {
          mutate((lib) => {
            lib.looks ??= { defaultProfile: null, presets: [] };
            if (lib.looks.presets.some((item) => item.id === removed.id)) return;
            lib.looks.presets.splice(Math.min(index, lib.looks.presets.length), 0, removed);
            if (wasDefault) lib.looks.defaultPreset = removed.id;
          });
          setChoice(before);
        },
      },
    });
  }

  /* ── Selection and highlighting ── */

  const close = useCallback(() => {
    setSelection(null);
    setOpened(null);
    setScope('all');
  }, []);
  useEffect(() => {
    if (!selection && !opened) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, opened, close]);

  function pick(hit: Hit) {
    setSelection({ el: hit.el, section: hit.section });
    setOpened(null);
    setScope('all');
    setCollapsed(false);
  }
  const openGroups: Groups = selection
    ? groupsForElement(subject.groups, selection.el)
    : opened === 'page'
      ? subject.groups.filter((group) => group.page)
      : opened
        ? [opened]
        : [];
  const inspecting = openGroups.length > 0;
  // Each view starts at its top, with its heading and way back in sight.
  const sheet = useRef<HTMLDivElement>(null);
  const view = `${selection?.el}:${selection?.section?.id}:${opened === 'page' ? 'page' : opened?.name}`;
  // Going back to the summary returns to where it was.
  const summaryTop = useRef(0);
  useLayoutEffect(() => {
    sheet.current?.scrollTo({ top: inspecting ? 0 : summaryTop.current });
  }, [view, inspecting]);
  const lit = useCallback(
    (hit: Hit) => {
      if (selection) {
        if (scope === 'section' && selection.section)
          return hit.section?.id === selection.section.id;
        return hit.el === selection.el;
      }
      const group = hovered ?? (opened && wide ? opened : null);
      if (!group) return false;
      if (group === 'page' || group.page) return hit.el === 'page';
      return group.elements.includes(hit.el);
    },
    [selection, scope, hovered, opened, wide],
  );

  /* ── Rendering ── */

  const isPdf = format === 'pdf';
  const summary = subject.blocked
    ? 'Can’t export yet'
    : isPdf
      ? // Count and paper only, so a phone's narrow dock never cuts them off; the format is shown
        // above and the orientation on the page itself.
        `${pluralize(pages.length, 'page')} · ${look.paper}`
      : pluralize(text.split('\n').length - 1, 'line');
  const exceptionSection = selectedSection ? choice.sections[selectedSection.id] : undefined;
  const title =
    selection?.el === 'page' || opened === 'page'
      ? 'Page & type'
      : openGroups.map((group) => group.name).join(' & ');

  const inspector = (
    <div className={styles.inspector}>
      {missing.length > 0 && !inspecting && (
        <p className={styles.notice}>
          The PDF can’t draw {missing.slice(0, 6).join(' ')}
          {missing.length > 6 ? ' and more' : ''}: the print fonts don’t include{' '}
          {missing.length > 1 ? 'them' : 'it'}, so the PDF shows a box instead.
        </p>
      )}
      {inspecting ? (
        <ElementView
          title={title}
          groups={openGroups}
          look={look}
          sectionLook={sectionLook(look as ChartLook, exceptionSection)}
          format={format}
          section={selectedSection || undefined}
          scope={scope}
          hasException={Boolean(exceptionSection)}
          onScope={setScope}
          onBack={close}
          onChange={setValue}
          onResetSection={() =>
            selectedSection && resetSection(selectedSection.id, selectedSection.name)
          }
        />
      ) : (
        <SummaryView
          groups={subject.groups}
          look={look}
          onOpen={(group) => {
            setOpened(group);
            setHovered(null);
          }}
          onHover={wide ? setHovered : () => {}}
          exceptions={
            subject.sections && (
              <ExceptionList
                exceptions={choice.sections}
                names={subject.sections}
                groups={subject.groups}
                onRemove={removeException}
              />
            )
          }
        >
          <PresetPicker
            presets={thumbs}
            current={currentPreset}
            defaultId={defaultId}
            dirty={dirty}
            onPick={pickPreset}
            onRevert={revert}
            onSave={save}
            onManage={() => setManaging(true)}
          />
        </SummaryView>
      )}
    </div>
  );

  const preview = subject.blocked ? (
    <div className={`${styles.stage} ${styles.blocked}`}>
      <EmptyState
        title="Nothing to export yet"
        action={
          <Link className="button button-secondary" href={subject.backHref}>
            {subject.backLabel}
          </Link>
        }
      >
        {subject.blocked}
      </EmptyState>
    </div>
  ) : isPdf ? (
    wide ? (
      <div className={styles.canvas} onClick={close}>
        {pages.map((laid, index) => (
          <div key={index} className={styles.paper}>
            <PrintPage
              page={laid}
              label={`Page ${index + 1} of ${pages.length}`}
              isLit={lit}
              onPick={pick}
            />
          </div>
        ))}
      </div>
    ) : (
      <PageStrip pages={pages} first={preset.id} isLit={lit} onPick={pick} />
    )
  ) : (
    <div className={styles.stage}>
      <pre
        className={styles.text}
        tabIndex={0}
        aria-label={`${markdown ? 'Markdown' : 'Plain text'} output`}
      >
        {text}
      </pre>
    </div>
  );

  return (
    <div
      className={`page ${styles.page}`}
      data-wide={wide || undefined}
      data-inspecting={inspecting || undefined}
      data-collapsed={(collapsed && !wide) || undefined}
    >
      <style>{PRINT_FONT_CSS}</style>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1 className={styles.title}>{subject.title}</h1>
          <p className={styles.sub}>{subject.sub}</p>
        </div>
        <div className={`${styles.segment} ${styles.formats}`} role="group" aria-label="Format">
          {EXPORT_FORMATS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={styles.segmentItem}
              aria-pressed={format === item.value}
              // The visible abbreviation leads the name, so voice control can say what it sees.
              aria-label={item.short === item.label ? undefined : `${item.short}, ${item.label}`}
              onClick={() => setFormat(item.value)}
            >
              {item.short}
            </button>
          ))}
        </div>
      </header>
      <div className={styles.body}>
        {preview}
        <aside className={styles.sheet} aria-label="Export settings">
          {!wide && <SheetHandle collapsed={collapsed} onChange={setCollapsed} />}
          <div
            ref={sheet}
            id="export-settings"
            className={styles.scroller}
            inert={collapsed && !wide}
            onScroll={(event) => {
              if (!inspecting) summaryTop.current = event.currentTarget.scrollTop;
            }}
          >
            {inspector}
          </div>
        </aside>
      </div>
      <PillDock
        className={styles.dock}
        anchor={
          <PillAnchorLink href={subject.backHref} label={subject.backLabel} divided>
            <ChevronLeft size={20} aria-hidden="true" />
          </PillAnchorLink>
        }
        idle={
          <>
            <span className="pill-mode-hint">{summary}</span>
            {isPdf ? (
              <PillHeroButton disabled={Boolean(subject.blocked) || saving} onClick={savePdf}>
                <FileDown size={15} aria-hidden="true" />
                {saving ? 'Preparing…' : 'Save PDF'}
              </PillHeroButton>
            ) : (
              <>
                <PillIconCell
                  label={`Download ${markdown ? 'Markdown' : 'plain text'} file`}
                  disabled={Boolean(subject.blocked)}
                  onClick={downloadText}
                >
                  <Download size={18} aria-hidden="true" />
                </PillIconCell>
                <PillHeroButton disabled={Boolean(subject.blocked)} onClick={copyText}>
                  <Copy size={15} aria-hidden="true" />
                  Copy
                </PillHeroButton>
              </>
            )}
          </>
        }
      />
      {managing && currentPreset && (
        <PresetSheet
          preset={currentPreset}
          isDefault={defaultId === currentPreset.id}
          canDefault={
            subject.kind !== 'chart'
              ? 'no'
              : currentPreset.id === options[0].id && defaultId === currentPreset.id
                ? 'fallback'
                : 'yes'
          }
          onClose={() => setManaging(false)}
          onRename={rename}
          onDefault={makeDefault}
          onDelete={deletePreset}
        />
      )}
    </div>
  );
}

/** The pages one at a time on a phone: swipe between them, or use the arrows beside the page. */
function PageStrip({
  pages,
  first,
  isLit,
  onPick,
}: {
  pages: readonly Page[];
  /** A change (a new preset) starts again from the first page. */
  first: string;
} & HitHandlers) {
  const strip = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(0);
  const current = Math.min(shown, pages.length - 1);
  const go = useCallback((index: number, smooth = true) => {
    const element = strip.current;
    if (!element) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollTo({
      left: index * element.clientWidth,
      behavior: smooth && !still ? 'smooth' : 'instant',
    });
  }, []);
  useEffect(() => go(0, false), [first, go]);
  const count = pages.length;

  return (
    <div className={styles.stage}>
      <div className={styles.stripFrame}>
        <div
          ref={strip}
          className={styles.strip}
          onScroll={(event) => {
            const element = event.currentTarget;
            setShown(Math.round(element.scrollLeft / element.clientWidth));
          }}
        >
          {pages.map((laid, index) => (
            <div key={index} className={styles.slide}>
              <div
                className={styles.paper}
                style={{ '--ratio': laid.width / laid.height } as CSSProperties}
              >
                <PrintPage
                  page={laid}
                  label={`Page ${index + 1} of ${count}`}
                  isLit={isLit}
                  onPick={onPick}
                />
              </div>
            </div>
          ))}
        </div>
        {count > 1 && (
          <>
            <button
              type="button"
              className={`${styles.arrow} ${styles.previous}`}
              aria-label="Previous page"
              disabled={current === 0}
              onClick={() => go(current - 1)}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`${styles.arrow} ${styles.next}`}
              aria-label="Next page"
              disabled={current >= count - 1}
              onClick={() => go(current + 1)}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      {count <= 1 ? (
        <p className={styles.pager}>1 page</p>
      ) : count <= 8 ? (
        <div className={styles.pager} role="group" aria-label="Preview page">
          {pages.map((_, index) => (
            <button
              key={index}
              type="button"
              className={styles.dot}
              aria-label={`Page ${index + 1}`}
              aria-current={index === current ? 'page' : undefined}
              onClick={() => go(index)}
            />
          ))}
        </div>
      ) : (
        <p className={styles.pager}>
          {current + 1} / {count}
        </p>
      )}
    </div>
  );
}

/** The settings sheet's grabber: tap it, or drag it down or up, to hide or show the settings. */
function SheetHandle({
  collapsed,
  onChange,
}: {
  collapsed: boolean;
  onChange: (collapsed: boolean) => void;
}) {
  const start = useRef<number | null>(null);
  const dragged = useRef(false);
  const end = () => {
    start.current = null;
  };
  return (
    <button
      type="button"
      className={styles.handle}
      aria-expanded={!collapsed}
      aria-controls="export-settings"
      aria-label={collapsed ? 'Show settings' : 'Hide settings'}
      onPointerDown={(event) => {
        start.current = event.clientY;
        dragged.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (start.current === null) return;
        const moved = event.clientY - start.current;
        if (Math.abs(moved) < 16) return;
        dragged.current = true;
        onChange(moved > 0);
        end();
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onClick={(event) => {
        // A drag has already chosen; a keyboard press (no pointer) always toggles.
        if (dragged.current && event.detail !== 0) return;
        onChange(!collapsed);
      }}
    >
      <span className={styles.grabber} aria-hidden="true" />
      {collapsed && (
        <span className={styles.handleLabel} aria-hidden="true">
          <ChevronUp size={14} />
          Settings
        </span>
      )}
    </button>
  );
}
