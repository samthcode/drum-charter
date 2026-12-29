import { describe, expect, it, vi } from 'vitest';
import {
  applyFoundLyrics,
  applySectionLyricsCopy,
  cutAtLine,
  remapLyricsAndCues,
  toggleChartPinnedLine,
  upsertLyricCue,
} from './cut';
import { newDrumSheet } from './drums';
import { MAX_PAST_LYRICS } from './lrclib-source';
import { decodeHashes, lineHash } from './lyric-fingerprint';
import { editLyricCopy, lyricCopyText } from './lyric-links';
import {
  attachLyrics,
  hydrateChartLyrics,
  matchRecord,
  withoutLyrics,
  type HydratedChart,
  type LyricFetcher,
} from './lyric-hydration';
import {
  dehydrateChartLyrics,
  LyricReferenceSchema,
  type DehydratedChart,
  type LyricReference,
} from './lyric-reference';
import { readPiece, lettered } from './lyric-wording';
import { matchSource, type LyricsMatch } from './lyrics';
import { ChartSchema, VersionSchema } from './model';
import {
  emptyLibrary,
  newChart,
  newSection,
  newSong,
  newVersion,
  sourceAnalysisKey,
  type Chart,
  type Section,
} from './model-core';
import { parseLyrics } from './sectioning';
import { resolveSetlistEntry } from './setlists';
import { dice } from './test-dice';

const CHORUS = ['Lanterns over water', 'Carry every whisper home', 'Lanterns over water, slow'];
const WORDS = [
  ...['Morning rattles gently past', 'Copper kettles hum politely', 'Nobody answers the doorbell'],
  ...CHORUS,
  ...['Winter borrowed my umbrella', 'Someone painted over Tuesday', 'Gravel under quiet wheels'],
  ...CHORUS,
  ...['Tinfoil boats in every gutter', 'Hold the ladder, hold the rope'],
  ...CHORUS,
];
const stamp = (at: number) =>
  `[${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}.00]`;
/** A record with a blank line wherever a passage starts. */
function record(lines: readonly string[] = WORDS, extra: Partial<LyricsMatch> = {}): LyricsMatch {
  return {
    id: 4321,
    title: 'Lanterns (Live)',
    artist: 'The Fixtures',
    album: '',
    duration: 180,
    instrumental: false,
    lyrics: lines.map((line, i) => (i && line === CHORUS[0] ? `\n${line}` : line)).join('\n'),
    timedLyrics: lines.map((line, i) => `${stamp(10 + i * 5)}${line}`).join('\n'),
    ...extra,
  };
}
const song = { ...newSong('Lanterns', 'The Fixtures'), duration: 180 };

/** A chart as the app builds it: cut sections, pins, written cues, scores and drummer's notes. */
function sectionedChart(match = record()): Chart {
  const chart = newChart(song.id, matchSource(match));
  chart.originalSource = structuredClone(chart.source);
  const { content } = chart;
  content.sections = [];
  content.bpm = 122;
  content.notes = 'Brushes throughout';
  for (const line of [0, 3, 6, 9, 12, 14]) cutAtLine(chart, line);
  const [verse, chorus] = content.sections;
  Object.assign(verse, { role: 'verse', bars: 12, highlight: 'amber', notes: 'Hats only' });
  Object.assign(chorus, { role: 'chorus', meter: '6/8', expression: '8+8' });
  chorus.changes = [{ id: 'change', bar: 4, bpm: 130, meter: '', note: 'Push' }];
  chorus.sheets = [newDrumSheet('4/4')];
  content.sections.splice(2, 0, {
    ...newSection('Count in', 'custom'),
    cue: true,
    notes: 'Clicks',
  });
  toggleChartPinnedLine(chart, chorus.id, chart.source.lines[3].id);
  upsertLyricCue(chart, {
    line: 4,
    placement: 'end',
    text: 'Crash here',
    sheets: [newDrumSheet('4/4')],
  });
  upsertLyricCue(chart, { line: 13, placement: 'after', text: 'Drop out' });
  chart.reviewed = true;
  return chart;
}

/** LRCLIB as `records`, by ID and by any search. */
function lrclib(...records: LyricsMatch[]) {
  return {
    byId: vi.fn<LyricFetcher['byId']>(async (id) => records.find((r) => r.id === id) ?? null),
    search: vi.fn<LyricFetcher['search']>(async () => records),
  };
}
/** Through JSON, as a share link would carry it. */
const send = (chart: Chart): DehydratedChart =>
  JSON.parse(JSON.stringify(dehydrateChartLyrics(chart)));
const receive = (sent: DehydratedChart, ...records: LyricsMatch[]) =>
  hydrateChartLyrics(sent, song, { fetcher: lrclib(...records) });
const hydrate = (chart: Chart, ...records: LyricsMatch[]) => receive(send(chart), ...records);

/** Everything about a section that is not its words. */
const music = ({ lines, cueIds, lyricRange, ...rest }: Section) => {
  void [lines, cueIds, lyricRange];
  return rest;
};
const texts = (lines: readonly { text: string }[]) => lines.map((line) => line.text);
/** Every piece of text a reference spells out. */
const typedPieces = ({ lyrics }: DehydratedChart) =>
  [lyrics?.edits, ...(lyrics?.copies ?? [])]
    .flatMap((lines) => lines?.rows ?? [])
    .flatMap((row) => (Array.isArray(row) || typeof row.wording === 'number' ? [] : row.wording))
    .filter((piece) => typeof piece === 'string');
/** A chart on `lines` whose one section holds a copy retyped as `text`. */
function retypedCopy(lines: readonly string[], text: readonly string[]): Chart {
  const chart = newChart(song.id, matchSource(record(lines)));
  chart.originalSource = structuredClone(chart.source);
  chart.content.sections = [newSection('All', 'verse', structuredClone(chart.source.lines))];
  const [section] = chart.content.sections;
  applySectionLyricsCopy(chart, section.id, editLyricCopy(section, text.join('\n')));
  return chart;
}
const pinnedTexts = ({ source, content }: Chart) =>
  content.pinnedLines?.map((line) => source.lines[line].text);
const cueTexts = ({ source, content }: Chart) =>
  content.lyricCues?.map((cue) => [cue.text, source.lines[cue.line].text]);

function matched(result: HydratedChart) {
  if (result.status === 'fallback-no-lyrics') throw new Error(`No lyrics: ${result.reason}`);
  return result;
}

/** What must hold of any chart that comes out, whatever went in. */
function expectSound(chart: Chart) {
  ChartSchema.parse(chart);
  const { lines } = chart.source;
  expect(new Set(lines.map((line) => line.id)).size).toBe(lines.length);
  let covered = 0;
  for (const section of chart.content.sections) {
    expect(new Set(section.lines.map((line) => line.id)).size).toBe(section.lines.length);
    const own = new Set(section.lines.map((line) => line.id));
    expect(section.cueIds.every((id) => own.has(id))).toBe(true);
    expect(new Set(section.cueIds).size).toBe(section.cueIds.length);
    if (!section.lyricRange) continue;
    const { start, end } = section.lyricRange;
    expect(end).toBeLessThanOrEqual(lines.length);
    if (section.cue || section.candidate) continue;
    expect(start).toBeGreaterThanOrEqual(covered);
    covered = end;
    expect(section.lines).toEqual(lines.slice(start, end));
  }
  for (const cue of chart.content.lyricCues ?? [])
    if (cue.placement === 'before') expect(cue.line).toBe(0);
  expect(chart.content.cueLines).toBeUndefined();
  const pins = chart.content.pinnedLines ?? [];
  expect(pins).toEqual([...new Set(pins)].sort((a, b) => a - b));
  for (const line of [...pins, ...(chart.content.lyricCues ?? []).map((cue) => cue.line)]) {
    expect(line).toBeGreaterThanOrEqual(0);
    expect(line).toBeLessThan(lines.length);
  }
}

describe('dehydrating', () => {
  it('leaves no lyric text anywhere in what is sent', () => {
    const chart = sectionedChart();
    chart.analysisBaseline = {
      sourceKey: sourceAnalysisKey(chart.source),
      sections: structuredClone(chart.content.sections),
    };
    const sections = structuredClone(chart.content.sections);
    chart.workspace = { mode: 'manual', baseHash: '', sections, undo: [sections], redo: [] };
    const before = structuredClone(chart);
    const sent = send(chart);
    expect(chart).toEqual(before);
    expect(sent.kind).toBe('lrclib');
    const payload = JSON.stringify(sent).toLowerCase();
    for (const word of new Set(
      WORDS.join(' ')
        .toLowerCase()
        .match(/\p{L}{4,}/gu),
    ))
      expect(payload).not.toContain(word);
    expect(ChartSchema.parse(sent.chart).content.sections).toHaveLength(7);
    expect(LyricReferenceSchema.parse(sent.lyrics)).toEqual(sent.lyrics);
    // Untouched lyrics need the ID, two bytes a line, the length and the detection flag.
    expect(sent.lyrics).toEqual({
      lrclibId: 4321,
      lineHashes: expect.any(String),
      duration: 180,
      detected: true,
    });
    expect(decodeHashes(sent.lyrics!.lineHashes)).toEqual(WORDS.map(lineHash));
  });

  it('sends only the words a person typed', () => {
    const chart = sectionedChart();
    const edited = [...WORDS];
    edited[1] = 'Copper trumpets hum politely';
    edited[7] = `${WORDS[7]} ${WORDS[8]}`; // Two lines joined into one.
    edited.splice(8, 1);
    edited.push('Goodnight Cardiff');
    remapLyricsAndCues(chart, parseLyrics(edited.join('\n'), 'lrclib'));
    const payload = JSON.stringify(send(chart));
    expect(payload).toContain('trumpets');
    expect(payload).toContain('Goodnight Cardiff');
    for (const word of ['kettles', 'Copper', 'painted', 'Tuesday', 'Gravel', 'wheels'])
      expect(payload).not.toContain(word);
  });

  it('keeps words from an edition the song has left out of section copies', () => {
    const chart = sectionedChart();
    const [verse] = chart.content.sections;
    verse.lines = structuredClone(verse.lines);
    delete verse.lyricRange;
    verse.lines.push({ id: 'typed', text: 'Shout it', stanza: 0, time: null });
    const other = record(['Different first line', ...WORDS.slice(3)], { id: 99 });
    applyFoundLyrics(chart, matchSource(other), null);
    const sent = send(chart);
    expect(sent.lyrics?.lrclibId).toBe(99);
    expect(JSON.stringify(sent)).toContain('Shout it');
    for (const word of ['rattles', 'kettles', 'doorbell'])
      expect(JSON.stringify(sent)).not.toContain(word);
  });

  it('refers to words that were only repunctuated, recased, split or joined', async () => {
    const record1 = WORDS.with(0, 'Morning rattles gently past,').with(6, "Don't re-enter, winter");
    const edited = [
      'Morning, rattles gently past!',
      'Copper kettles',
      'hum politely',
      'NOBODY ANSWERS THE DOORBELL',
      'Lanterns Over Water',
      'carry every, whisper home Lanterns over water, SLOW',
      'dont reenter - Winter',
      ...WORDS.slice(7),
    ];
    const whole = sectionedChart(record(record1));
    remapLyricsAndCues(whole, parseLyrics(edited.join('\n'), 'lrclib'));
    const copied = sectionedChart(record(record1));
    const [verse, chorus] = copied.content.sections;
    for (const [section, text] of [
      [verse, edited.slice(0, 4)],
      [chorus, edited.slice(4, 6)],
    ] as const)
      applySectionLyricsCopy(copied, section.id, editLyricCopy(section, text.join('\n')));
    for (const chart of [whole, copied]) {
      const sent = send(chart);
      expect(typedPieces(sent).join('')).not.toMatch(/[\p{L}\p{N}]/u);
      const { status, chart: back } = await hydrate(chart, record(record1));
      expect(status).toBe('exact');
      expect(texts(back.source.lines)).toEqual(texts(chart.source.lines));
      expect(back.content.sections.map((section) => texts(section.lines))).toEqual(
        chart.content.sections.map((section) => texts(section.lines)),
      );
    }
  });

  it('refers to words in scripts written without spaces', async () => {
    const lines = [
      '青い傘が駅で眠っている',
      '古い時計は笑わない',
      'แมวสีเทานั่งริมหน้าต่าง',
      '紙の船',
    ];
    const edited = [
      ...['青い傘が', '駅で眠っている'], // Split,
      '古い時計も笑わない', // one letter changed,
      'แมวสีเทา นั่งริมหน้าต่าง紙の船', // respaced and joined.
    ];
    const chart = retypedCopy(lines, edited);
    expect(typedPieces(send(chart)).join('')).toMatch(/^も\s?$/);
    const { status, chart: back } = await hydrate(chart, record(lines));
    expect(status).toBe('exact');
    expect(texts(back.content.sections[0].lines)).toEqual(edited);

    // Far from its own line, any four letters running are still the record's.
    const moved = retypedCopy(lines, [...lines, 'xyz', '傘が駅で眠っ']);
    expect(typedPieces(send(moved)).join('')).toBe('xyz');
  });

  it('counts accented letters alike however they are encoded', async () => {
    const lines = [
      'İstanbul café, tomorrow',
      'Ragged señor ﬁreworks',
      'ガラスの橋',
      'ΔΡΟΜΟΣ βροχή',
    ];
    const forms = [
      lines,
      lines.map((line) => line.normalize('NFD')),
      lines.map((line) => line.normalize('NFKC')),
      lines.map((line) => line.toLowerCase()),
    ];
    for (const line of forms) expect(line.map(lineHash)).toEqual(lines.map(lineHash));
    for (const [at, line] of lines.entries()) {
      const counts = forms.map((form) => lettered(form[at]).letters.length);
      expect(new Set(counts).size, line).toBe(1);
    }
    expect(lettered('i\u0307stanbul').letters).toHaveLength(8);
    expect(readPiece(lettered('cafe\u0301 noir'), [0, 4, 8])).toBe('noir');

    // “ς” is typed: it is no plain lower case of “Σ”.
    for (const written of forms)
      for (const typed of forms)
        for (const fetched of forms) {
          const chart = retypedCopy(written, [
            `${typed[0]}!`,
            `${typed[1].split(' ').slice(1).join(' ')} xyz`,
            `${typed[2]}?`,
            `- ${typed[3]}`,
          ]);
          expect(
            typedPieces(send(chart))
              .join('')
              .replace(/\P{L}|ς/gu, ''),
          ).toBe('xyz');
          const { chart: back } = await hydrate(chart, record(fetched));
          const plain = (text: string) => text.normalize('NFKC').toLowerCase();
          expect(texts(back.content.sections[0].lines).map(plain)).toEqual(
            texts(chart.content.sections[0].lines).map(plain),
          );
        }
  });

  it('sends a line of a person’s own exactly as they typed it', async () => {
    const own = 'Wait… ½ ﬁn ① น้ำ don´t';
    const chart = retypedCopy(WORDS, [...WORDS, own]);
    expect(typedPieces(send(chart))).toEqual([own]);
  });

  describe('after more than one edition', () => {
    const B = WORDS.map((line, i) => (i % 2 ? line : `Version two number ${i}, velvet`));
    const C = WORDS.map((line, i) => (i % 3 ? line : `Third edition number ${i}, marble`));
    const none = record([], { id: 5, instrumental: true });
    /** Every section holding a copy of its words, as when each has been edited. */
    const copyAll = (chart: Chart) => {
      for (const section of chart.content.sections) delete section.lyricRange;
    };
    const expectNoWords = (sent: DehydratedChart) => {
      const payload = JSON.stringify(sent).toLowerCase();
      for (const word of ['velvet', 'marble', 'kettles', 'whisper', 'ladder'])
        expect(payload).not.toContain(word);
    };

    it('knows a middle edition’s words from typed ones once an instrumental has replaced it', async () => {
      const chart = sectionedChart();
      applyFoundLyrics(chart, matchSource(record(B, { id: 2 })), null);
      const { lines } = chart.source;
      const verse = chart.content.sections[0];
      verse.lines = structuredClone(lines.slice(0, 3));
      const text = ['Version two number 0,', 'Velvet', 'and more', lines[1].text, 'Shout it'];
      applySectionLyricsCopy(chart, verse.id, editLyricCopy(verse, text.join('\n')));
      applyFoundLyrics(chart, matchSource(none), null);
      expect(chart.originalSource?.lrclibId).toBe(4321);
      expect(ChartSchema.parse(chart).pastLyrics?.length).toBeGreaterThan(0);
      const sent = send(chart);
      expectNoWords(sent);
      expect(sent.kind).toBe('lrclib');
      expect(sent.withheldLines).toBeGreaterThan(0);
      expect(sent.chart.pastLyrics).toBeUndefined();
      expectSound((await hydrate(chart, record())).chart);
    });

    it('does not call LRCLIB words manual when the first lyrics were', () => {
      const chart = newChart(song.id, parseLyrics('My own first line\nMy own second line'));
      chart.originalSource = structuredClone(chart.source);
      applyFoundLyrics(chart, matchSource(record(B, { id: 2 })), null);
      chart.content.sections = [newSection('All', 'verse', structuredClone(chart.source.lines))];
      applyFoundLyrics(chart, matchSource(none), null);
      const sent = send(chart);
      expectNoWords(sent);
      expect(sent).toMatchObject({ kind: 'lrclib', lyrics: null, withheldLines: B.length });
    });

    it('leaves out copies kept through two changes, in the chart and in a saved version', () => {
      const chart = sectionedChart();
      applyFoundLyrics(chart, matchSource(record(B, { id: 2 })), null);
      copyAll(chart);
      chart.content.sections[0].lines.push({ id: 'mine', text: 'Shout it', stanza: 0, time: null });
      applyFoundLyrics(chart, matchSource(record(C, { id: 3 })), null);
      const library = {
        ...emptyLibrary(),
        songs: [{ ...song, id: chart.songId }],
        charts: [chart],
      };
      const version = VersionSchema.parse(newVersion(library, chart.id));
      library.versions.push(version);
      library.charts = [];
      const entry = { id: 'entry', versionId: version.id, note: '' };
      const saved = resolveSetlistEntry(library, entry)!.chart;
      for (const sent of [send(chart), send(saved)]) {
        expectNoWords(sent);
        expect(sent.lyrics?.lrclibId).toBe(3);
        expect(JSON.stringify(sent)).toContain('Shout it');
      }
    });

    it('remembers a later edition’s lines when they are edited out of the song', () => {
      for (const first of [matchSource(record()), parseLyrics('My own first line')]) {
        for (const edit of [
          '',
          B.map((line) => line.replace(/velvet|whisper/, 'xyz')).join('\n'),
          B.slice(4).join('\n'),
        ]) {
          const chart = newChart(song.id, first);
          chart.originalSource = structuredClone(first);
          chart.content.sections = [newSection('Old', 'verse', structuredClone(first.lines))];
          const next = matchSource(record(B, { id: 2 }));
          // Detected sections hold copies and no ranges.
          const all = newSection('All', 'verse', structuredClone(next.lines));
          applyFoundLyrics(chart, next, [all]);
          expect(chart.pastLyrics).toEqual([]);
          const [section] = chart.content.sections;
          section.lines.push({ id: 'mine', text: 'Shout it', stanza: 0, time: null });
          remapLyricsAndCues(chart, parseLyrics(edit, 'lrclib'));
          // A second edit must not lose what the first one kept.
          if (edit) remapLyricsAndCues(chart, parseLyrics(`${edit}\nMore`, 'lrclib'));
          const sent = send(ChartSchema.parse(chart));
          expect(sent.kind).toBe('lrclib');
          expect(sent.withheldLines).toBeGreaterThan(0);
          expectNoWords(sent);
          if (edit) expect(JSON.stringify(sent)).toContain('Shout it');
        }
      }
    });

    it('knows short past lines that were added to, joined or edited a letter at a time', () => {
      const lines = ['Velvet sky', 'Marble', '青い傘の駅', '紙の船'];
      const chart = newChart(song.id, matchSource(record(WORDS)));
      chart.originalSource = structuredClone(chart.source);
      chart.pastLyrics = lines.map((text, i) => ({ id: `past-${i}`, text }));
      const row = (text: string, id = 'new') => ({ id, text, stanza: 0, time: null });
      const sentWith = (line: ReturnType<typeof row>) => {
        chart.content.sections = [newSection('All', 'verse', [line])];
        return send(chart);
      };
      for (const line of [
        ...['Velvet sky (x2)', 'Marble softly', 'Oh, marble velvet sky', 'velvet'].map((text) =>
          row(text),
        ),
        ...[row('青い傘の駅へ'), row('青い傘の'), row('青い窓の駅', 'past-2')],
      ])
        expect(sentWith(line), line.text).toMatchObject({ withheldLines: 1 });
      // A word inside another, or a particle, is nobody's.
      for (const text of ['Marbled halls', '私の犬', 'Shout it'])
        expect(typedPieces(sentWith(row(text)))).toEqual([text]);
    });

    it('bounds what it remembers, keeping the lines that copies hold', () => {
      const chart = newChart(song.id, matchSource(record()));
      chart.originalSource = structuredClone(chart.source);
      chart.content.sections = [newSection('All', 'verse')];
      const [section] = chart.content.sections;
      for (let id = 2; id < 7; id++) {
        const lines = Array.from({ length: 799 }, (_, i) => `Edition ${id} number ${i}`);
        applyFoundLyrics(chart, matchSource(record([...lines, 'Same every time'], { id })), null);
        section.lines.push({ ...chart.source.lines[id], id: `held-${id}` });
        ChartSchema.parse(chart);
      }
      applyFoundLyrics(chart, matchSource(record(C, { id: 9 })), null);
      const past = texts(chart.pastLyrics!);
      expect(past).toHaveLength(MAX_PAST_LYRICS);
      expect(new Set(past).size).toBe(past.length);
      for (const line of section.lines) expect(past).toContain(line.text);
      const library = {
        ...emptyLibrary(),
        songs: [{ ...song, id: chart.songId }],
        charts: [chart],
      };
      VersionSchema.parse(newVersion(library, chart.id));
      expect(
        ChartSchema.safeParse({ ...chart, pastLyrics: [...chart.pastLyrics!, section.lines[0]] })
          .success,
      ).toBe(false);
    });

    it('assumes the worst of charts that changed edition before that was kept', () => {
      const chart = sectionedChart();
      applyFoundLyrics(chart, matchSource(record(B, { id: 2, timedLyrics: '' })), null);
      copyAll(chart);
      const manual = structuredClone(chart);
      for (const next of [record(C, { id: 3 }), none]) {
        const moved = structuredClone(chart);
        applyFoundLyrics(moved, matchSource(next), null);
        delete moved.pastLyrics;
        expectNoWords(send(moved));
      }
      manual.originalSource = parseLyrics('My own');
      applyFoundLyrics(manual, matchSource(none), null);
      delete manual.pastLyrics;
      expectNoWords(send(manual));
      expect(send(manual)).toMatchObject({ kind: 'lrclib', lyrics: null });
    });

    it('leaves a person’s own words to them on an instrumental that was never anything else', () => {
      const chart = newChart(song.id, matchSource(none));
      chart.originalSource = structuredClone(chart.source);
      const line = { id: 'mine', text: 'Shout it', stanza: 0, time: null };
      chart.content.sections = [newSection('Stop', 'custom', [line])];
      expect(send(chart)).toMatchObject({ kind: 'manual', lyrics: null, withheldLines: 0 });
    });
  });

  it('tells LRCLIB lyrics from a person’s own, the demo and none at all', () => {
    const own = newChart(song.id, parseLyrics(WORDS.join('\n')));
    expect(send(own)).toMatchObject({ kind: 'manual', lyrics: null });
    expect(JSON.stringify(send(own))).not.toContain('kettles');
    expect(send(newChart(song.id, parseLyrics('A demo line', 'demo'))).kind).toBe('demo');
    expect(send(newChart(song.id))).toMatchObject({ kind: 'none', lyrics: null });
    const instrumental = record([], { instrumental: true });
    expect(send(newChart(song.id, matchSource(instrumental))).kind).toBe('none');
  });

  it('knows LRCLIB lyrics on saved versions that only kept an attribution', () => {
    const chart = sectionedChart();
    delete chart.originalSource;
    delete chart.source.lrclibId;
    chart.source.provider = 'manual';
    expect(send(chart)).toMatchObject({ kind: 'lrclib', lyrics: { lrclibId: 4321 } });
  });
});

describe('exact hydration', () => {
  it('gives an untouched chart back exactly', async () => {
    const chart = sectionedChart();
    chart.analysisBaseline = {
      sourceKey: sourceAnalysisKey(chart.source),
      sections: structuredClone(chart.content.sections),
    };
    const fetcher = lrclib(record());
    const result = await hydrateChartLyrics(send(chart), song, { fetcher });
    expect(result.status).toBe('exact');
    expect(result.chart).toEqual(chart);
    expect(result.changes).toEqual({
      movedCues: 0,
      droppedCues: [],
      droppedPins: 0,
      droppedEdits: 0,
    });
    expect(result.chart.source.timing).toMatchObject({ duration: 180 });
    expect(fetcher.search).not.toHaveBeenCalled();
    expectSound(result.chart);
  });

  it('works for charts from before the ID had a field of its own', async () => {
    const chart = sectionedChart();
    delete chart.source.lrclibId;
    delete chart.originalSource!.lrclibId;
    const result = await hydrate(chart, record());
    expect(result.status).toBe('exact');
    expect(result.chart.content).toEqual(chart.content);
    expect(result.chart.source).toEqual({ ...chart.source, lrclibId: 4321 });
  });

  it('restores detected sections, which hold copies and no ranges', async () => {
    const chart = newChart(song.id, matchSource(record()));
    chart.originalSource = structuredClone(chart.source);
    const { lines } = chart.source;
    chart.content.sections = [0, 3, 6].map((start) => {
      const section = newSection('Part', 'verse', structuredClone(lines.slice(start, start + 3)));
      return { ...section, cueIds: [lines[start].id] };
    });
    chart.content.pinnedLines = [0, 3, 6];
    const sent = send(chart);
    expect(sent.lyrics?.copies).toEqual([
      { section: 0, rows: [[0, 3]], pins: [0] },
      { section: 1, rows: [[3, 6]], pins: [0] },
      { section: 2, rows: [[6, 9]], pins: [0] },
    ]);
    expect((await hydrate(chart, record())).chart).toEqual(chart);
  });

  it('restores an edited section copy with its own pins', async () => {
    const chart = sectionedChart();
    const chorus = chart.content.sections[1];
    const text = lyricCopyText(chorus.lines).replace('whisper', 'secret') + '\nAnd again';
    const copy = editLyricCopy(chorus, text);
    copy.cueIds.push(copy.lines.at(-1)!.id);
    applySectionLyricsCopy(chart, chorus.id, copy);
    expect(chorus.lyricRange).toBeUndefined();

    const { status, chart: back } = await hydrate(chart, record());
    expect(status).toBe('exact');
    const own = back.content.sections[1];
    expect(own.lyricRange).toBeUndefined();
    const plain = ({ id, ...line }: Section['lines'][number]) => ({ ...line, own: id !== '' });
    expect(own.lines.map(plain)).toEqual(chorus.lines.map(plain));
    const pinned = (section: Section) =>
      texts(section.lines.filter((line) => section.cueIds.includes(line.id)));
    expect(pinned(own)).toEqual(pinned(chorus));
    expect(pinned(own)).toContain('And again');
    // Every other section, the pins and the written cues are as they were.
    expect(back.content.sections.toSpliced(1, 1)).toEqual(chart.content.sections.toSpliced(1, 1));
    expect(back.content.pinnedLines).toEqual(chart.content.pinnedLines);
    expect(back.content.lyricCues).toEqual(chart.content.lyricCues);
    expectSound(back);
  });

  it('makes whole-song edits again on the fetched record', async () => {
    const chart = sectionedChart();
    const edited = [...WORDS];
    edited[4] = 'Carry  every whisper back home';
    edited.splice(7, 1);
    edited.splice(2, 0, '', '[Verse 2]', 'An extra line of mine');
    remapLyricsAndCues(chart, parseLyrics(edited.join('\n'), 'lrclib'));
    const { status, chart: back, changes } = await hydrate(chart, record());
    expect(status).toBe('exact');
    expect(changes.droppedEdits).toBe(0);
    const plain = (lines: Chart['source']['lines']) =>
      lines.map(({ text, stanza, time }) => ({ text, stanza, time }));
    expect(plain(back.source.lines)).toEqual(plain(chart.source.lines));
    expect(back.source.markers).toEqual(chart.source.markers);
    expect(plain(parseLyrics(back.source.raw).lines)).toEqual(plain(chart.source.lines));
    expect(back.content.sections.map((s) => s.lyricRange)).toEqual(
      chart.content.sections.map((s) => s.lyricRange),
    );
    expect(back.content.sections.map(music)).toEqual(chart.content.sections.map(music));
    expect(back.content.lyricCues).toEqual(chart.content.lyricCues);
    // It can be shared on from there with nothing lost.
    const again = await hydrate(back, record());
    expect(again.status).toBe('exact');
    expect(again.chart).toEqual(back);
    expectSound(back);
  });

  it('is exact when the lookup fails but the same record turns up in the search', async () => {
    const fetcher = lrclib(record());
    fetcher.byId.mockRejectedValue(new Error('busy'));
    const result = await hydrateChartLyrics(send(sectionedChart()), song, { fetcher });
    expect(result.status).toBe('exact');
  });

  it('keeps the words of a chart whose song moved to an instrumental edition', async () => {
    const chart = sectionedChart();
    const words = chart.content.sections.map((section) => texts(section.lines));
    applyFoundLyrics(chart, matchSource(record([], { id: 5, instrumental: true })), null);
    const { status, chart: back } = await hydrate(chart, record());
    expect(status).toBe('exact');
    expect(back.source.lines).toEqual([]);
    expect(back.content.sections.map((section) => texts(section.lines))).toEqual(words);
  });
});

it('reads nothing from places a line does not have', () => {
  const line = lettered('Paper boats');
  for (const [from, to] of [
    [-1, 2],
    [3, 3],
    [2, 99],
  ])
    expect(readPiece(line, [0, from, to])).toBeNull();
});

describe('best-guess hydration', () => {
  it('follows two corrected lines without moving anything', async () => {
    const chart = sectionedChart();
    const lines = WORDS.with(3, 'Lanterns over waters').with(13, 'Hold the ladder, keep the rope');
    const result = matched(await hydrate(chart, record(lines)));
    expect(result.status).toBe('matched');
    expect(result.match).toMatchObject({
      lrclibId: 4321,
      lines: WORDS.length,
      matchedLines: WORDS.length - 2,
      rewordedLines: 2,
    });
    expect(result.match.ratio).toBeCloseTo((WORDS.length - 2) / WORDS.length);
    expect(result.changes).toMatchObject({ movedCues: 0, droppedCues: [], droppedPins: 0 });
    expect(pinnedTexts(result.chart)).toEqual(['Lanterns over waters']);
    expect(result.chart.content.lyricCues).toEqual(chart.content.lyricCues);
    expect(texts(result.chart.content.sections[1].lines)).toEqual(lines.slice(3, 6));
  });

  it('moves everything along for an added intro line', async () => {
    const chart = sectionedChart();
    upsertLyricCue(chart, { line: 0, placement: 'before', text: 'Count four' });
    const { chart: back, changes } = matched(
      await hydrate(chart, record(['Ooh, before it all', ...WORDS])),
    );
    expect(changes).toMatchObject({ movedCues: 3, droppedCues: [], droppedPins: 0 });
    expect(pinnedTexts(back)).toEqual(pinnedTexts(chart));
    // Still between the new line and the old first one.
    expect(back.content.lyricCues![0]).toEqual({ line: 0, placement: 'after', text: 'Count four' });
    expect(cueTexts(back)?.slice(1)).toEqual(cueTexts(chart)?.slice(1));
    expect(back.content.sections.map((section) => texts(section.lines))).toEqual(
      chart.content.sections.map((section) => texts(section.lines)),
    );
    expect(back.content.sections[0].lyricRange).toEqual({ start: 1, end: 4 });
    expectSound(back);
  });

  it('drops only what stood on a line that has gone, and says what that was', async () => {
    const chart = sectionedChart();
    const [crash, dropOut] = chart.content.lyricCues!;
    const { chart: back, changes } = matched(
      await hydrate(chart, record(WORDS.filter((_, i) => i !== 13))),
    );
    // The score on a dropped cue comes back with it, for the caller to keep.
    expect(changes.droppedCues).toEqual([dropOut]);
    expect(back.content.lyricCues).toEqual([crash]);
    expect(back.content.sections.map(music)).toEqual(chart.content.sections.map(music));
    expectSound(back);
  });

  it('closes up a repeated chorus the new edition leaves out', async () => {
    const chart = sectionedChart();
    toggleChartPinnedLine(chart, chart.content.sections[4].id, chart.source.lines[9].id);
    const { chart: back } = matched(
      await hydrate(chart, record([...WORDS.slice(0, 9), ...WORDS.slice(12)])),
    );
    const words = back.content.sections.map((section) => texts(section.lines));
    expect(words.filter((lines) => !lines.length)).toHaveLength(2); // That chorus and the cue row.
    expect(words[1]).toEqual(CHORUS);
    expect(words.at(-1)).toEqual(CHORUS);
    expect(cueTexts(back)).toEqual(cueTexts(chart));
    expectSound(back);
  });

  it('puts edits back on lines that are still there and counts those that are not', async () => {
    const chart = sectionedChart();
    const edited = WORDS.with(1, 'Copper trumpets hum politely').with(7, 'We painted over Tuesday');
    remapLyricsAndCues(chart, parseLyrics([...edited, 'My own ending'].join('\n'), 'lrclib'));
    const { chart: back, changes } = matched(
      await hydrate(chart, record(['Ooh', ...WORDS.with(7, 'Someone painted on a Tuesday')])),
    );
    expect(changes.droppedEdits).toBe(1);
    expect(texts(back.source.lines)).toEqual([
      'Ooh',
      ...WORDS.with(1, edited[1]).with(7, 'Someone painted on a Tuesday'),
      'My own ending',
    ]);
    expectSound(back);
  });

  it('gives a copied passage the line it gained', async () => {
    const chart = newChart(song.id, matchSource(record()));
    const { lines } = chart.source;
    chart.content.sections = [newSection('Verse', 'verse', structuredClone(lines.slice(0, 3)))];
    const { chart: back } = matched(
      await hydrate(chart, record(WORDS.toSpliced(1, 0, 'New line'))),
    );
    expect(back.content.sections[0].lines).toEqual(back.source.lines.slice(0, 4));
  });

  it('gives each repeat of a passage its own copy of a line it gained', async () => {
    const chart = newChart(song.id, matchSource(record()));
    chart.originalSource = structuredClone(chart.source);
    const passage = chart.source.lines.slice(0, 3);
    const again = passage.map((line) => ({ ...line, id: `again-${line.id}` }));
    chart.content.sections = [newSection('Verse', 'verse', [...passage, ...again])];
    const sent = send(chart);
    sent.lyrics!.copies = [{ section: 0, rows: [[0, 3], [0, 3]], pins: [0, 0, 3] }]; // prettier-ignore
    const result = await hydrateChartLyrics(sent, song, {
      fetcher: lrclib(record(WORDS.toSpliced(1, 0, 'New line'))),
    });
    const [section] = result.chart.content.sections;
    const gained = [WORDS[0], 'New line', WORDS[1], WORDS[2]];
    expect(texts(section.lines)).toEqual([...gained, ...gained]);
    expect(section.cueIds).toEqual([section.lines[0].id, section.lines[4].id]);
    expectSound(result.chart);
  });

  it('carries pins from before they had one list, and counts each lost one once', () => {
    const { chart, lyrics } = send(sectionedChart());
    chart.content.pinnedLines = [3, 13, 13];
    chart.content.cueLines = [13, 0, 3];
    const found = matchRecord(lyrics!, [record(WORDS.filter((_, i) => i !== 13))])!;
    const { chart: back, changes } = attachLyrics(chart, lyrics!, found);
    expect(back.content.pinnedLines).toEqual([0, 3]);
    expect(changes.droppedPins).toBe(1);
    expectSound(back);
  });

  it('picks the right edition from a search when the record has gone', async () => {
    const other = WORDS.map((line, i) => (i % 3 ? line : `${line} tonight`));
    const fetcher = lrclib(
      record(['Nothing', 'like', 'this', 'song', 'at', 'all'], { id: 1 }),
      record(other, { id: 2 }),
      record(WORDS, { id: 3, duration: 300 }),
      record(WORDS, { id: 4, duration: 181 }),
      record(WORDS, { id: 5, duration: 180, timedLyrics: '' }),
    );
    const chart = sectionedChart();
    const result = matched(await hydrateChartLyrics(send(chart), song, { fetcher }));
    expect(result.status).toBe('matched');
    // Same words three times: timestamps first, then the closest length.
    expect(result.match).toMatchObject({ lrclibId: 4, ratio: 1, rewordedLines: 0 });
    expect(result.chart.source.lrclibId).toBe(4);
    expect(result.chart.content).toEqual(chart.content);
    expect(fetcher.byId).toHaveBeenCalledWith(4321, undefined);
    expect(fetcher.search).toHaveBeenCalledWith('Lanterns', 'The Fixtures', undefined);
  });

  it('searches straight away when an old chart names no record', async () => {
    const chart = sectionedChart();
    for (const source of [chart.source, chart.originalSource!]) {
      delete source.lrclibId;
      source.attribution = 'Lyrics supplied by LRCLIB';
    }
    const fetcher = lrclib(record());
    const result = await hydrateChartLyrics(send(chart), song, { fetcher });
    expect(result).toMatchObject({ status: 'matched', match: { ratio: 1, lrclibId: 4321 } });
    expect(fetcher.byId).not.toHaveBeenCalled();
  });

  it('prefers a closer edition to the drifted record it was made from', () => {
    const { lyrics } = send(sectionedChart());
    const drifted = record(WORDS.with(0, 'Changed').with(5, 'Changed too'));
    const found = matchRecord(lyrics!, [drifted, record(WORDS, { id: 7 })], 180);
    expect(found).toMatchObject({ exact: false, match: { lrclibId: 7, ratio: 1 } });
  });
});

describe('chart-only fallback', () => {
  const wrong = record(
    WORDS.map((line, i) => (i < 6 ? line : `Unrelated words number ${i}`)),
    { id: 88 },
  );
  function expectChartOnly(result: HydratedChart, chart: Chart) {
    expect(result.status).toBe('fallback-no-lyrics');
    const { content, source } = result.chart;
    expect(source).toEqual(newChart('').source);
    expect(content.sections.map(music)).toEqual(chart.content.sections.map(music));
    for (const section of content.sections) {
      expect(section).toMatchObject({ lines: [], cueIds: [] });
      expect(section.lyricRange).toBeUndefined();
    }
    const { sections, pinnedLines, lyricCues, ...rest } = chart.content;
    expect(content).toEqual({ ...rest, sections: content.sections });
    expect(result.changes.droppedCues).toEqual(lyricCues);
    expect(result.changes.droppedPins).toBe(pinnedLines?.length);
    expect(sections.flatMap((section) => section.sheets ?? [])).toHaveLength(1);
    expectSound(result.chart);
  }

  it('refuses a different song and keeps all the music', async () => {
    const chart = sectionedChart();
    const result = await hydrate(chart, wrong);
    expectChartOnly(result, chart);
    expect(result).toMatchObject({ reason: 'no-match' });
  });

  it('says when LRCLIB could not be reached, and works on the next try', async () => {
    const chart = sectionedChart();
    chart.view = 'lyrics';
    chart.gigPinnedView = 'lyrics';
    const sent = send(chart);
    const offline = async () => {
      throw new Error('You’re offline.');
    };
    const result = await hydrateChartLyrics(sent, song, {
      fetcher: { byId: offline, search: offline },
    });
    expectChartOnly(result, chart);
    expect(result).toMatchObject({ reason: 'unavailable' });
    expect(result.chart.view).toBeUndefined();
    expect(result.chart.gigPinnedView).toBeUndefined();
    const retry = await hydrateChartLyrics(sent, song, { fetcher: lrclib(record()) });
    expect(retry.chart).toEqual(chart);
  });

  it('has nothing to look up for a person’s own lyrics', async () => {
    const fetcher = lrclib(record());
    const own = newChart(song.id, parseLyrics(WORDS.join('\n')));
    const result = await hydrateChartLyrics(send(own), song, { fetcher });
    expect(result).toMatchObject({ status: 'fallback-no-lyrics', reason: 'no-reference' });
    expect(result.chart).toEqual(withoutLyrics(own).chart);
    expect(fetcher.byId).not.toHaveBeenCalled();
    expect(fetcher.search).not.toHaveBeenCalled();
  });

  it('only trusts very short songs when every line agrees', async () => {
    const short = (lines: string[], id = 4321) => record(lines, { id });
    const chart = (lines: string[]) => newChart(song.id, matchSource(short(lines)));
    // The same record is the same record, however short.
    expect((await hydrate(chart(['Hey']), short(['Hey']))).status).toBe('exact');
    // Another record with one matching line could be anything.
    expect((await hydrate(chart(['Hey']), short(['Hey'], 6))).status).toBe('fallback-no-lyrics');
    const pair = ['Hey now', 'Go home'];
    expect((await hydrate(chart(pair), short(pair, 6))).status).toBe('matched');
    expect((await hydrate(chart(pair), short(['Hey now', 'Stay'], 6))).status).toBe(
      'fallback-no-lyrics',
    );
  });

  it('stops for an aborted signal instead of falling back', async () => {
    const controller = new AbortController();
    const fetcher = lrclib(record());
    fetcher.byId.mockImplementation(async (_id, signal) => {
      controller.abort();
      signal!.throwIfAborted();
      return null;
    });
    const work = hydrateChartLyrics(send(sectionedChart()), song, {
      fetcher,
      signal: controller.signal,
    });
    await expect(work).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher.search).not.toHaveBeenCalled();
  });

  it('survives damaged references and records', async () => {
    const chart = sectionedChart();
    const sent = send(chart);
    const good = sent.lyrics!;
    for (const lyrics of [
      {},
      'text',
      { ...good, lineHashes: '' },
      { ...good, lineHashes: 'A' },
      { ...good, lineHashes: '<script>' },
      { ...good, lrclibId: -1 },
      { ...good, copies: [{ section: 1e9, rows: [] }] },
    ])
      expect(
        await hydrateChartLyrics({ chart: sent.chart, lyrics: lyrics as never }, song, {
          fetcher: lrclib(record()),
        }),
      ).toMatchObject({ status: 'fallback-no-lyrics', reason: 'no-reference' });
    const broken = [null, {}, record(['x'.repeat(5001)]), record(Array(900).fill('Too many'))];
    const fetcher = { byId: async () => broken[0], search: async () => broken } as never;
    expect((await hydrateChartLyrics(sent, song, { fetcher })).status).toBe('fallback-no-lyrics');
  });
});

describe('random charts', () => {
  const NOUNS = 'river candle engine pocket window orchard signal carpet harbour thunder'.split(
    ' ',
  );
  const VERBS = 'follows borrows paints forgets carries answers folds measures'.split(' ');

  function randomLines(seed: number) {
    const { pick, upTo, chance } = dice(seed);
    const line = () => `${pick(NOUNS)} ${pick(VERBS)} ${chance(0.5) ? 'the ' : ''}${pick(NOUNS)}`;
    const hook = Array.from({ length: 1 + upTo(3) }, line);
    return Array.from({ length: 1 + upTo(6) }, () =>
      chance(0.4) ? hook : Array.from({ length: 1 + upTo(4) }, line),
    ).flat();
  }

  function randomChart(seed: number, lines: string[]): Chart {
    const { pick, upTo, chance } = dice(seed + 1);
    const chart = newChart(song.id, matchSource(record(lines)));
    chart.originalSource = structuredClone(chart.source);
    chart.content.sections = [];
    for (let at = 0; at < lines.length; at += 1 + upTo(5)) if (chance(0.8)) cutAtLine(chart, at);
    for (const [i, line] of chart.source.lines.entries()) {
      const holder = chart.content.sections.find((s) => s.lines.some((l) => l.id === line.id));
      if (holder && chance(0.25)) toggleChartPinnedLine(chart, holder.id, line.id);
      if (chance(0.2))
        upsertLyricCue(chart, {
          line: i,
          placement: pick(['end', 'after']),
          text: `Cue ${i}`,
          ...(chance(0.3) && { sheets: [newDrumSheet('4/4')] }),
        });
    }
    for (const section of [...chart.content.sections]) {
      if (chance(0.3)) section.sheets = [newDrumSheet('4/4')];
      if (!chance(0.25) || !section.lines.length) continue;
      const text = texts(section.lines);
      text[upTo(text.length - 1)] += chance(0.5) ? ' again' : '\nmy own words';
      applySectionLyricsCopy(chart, section.id, editLyricCopy(section, text.join('\n')));
    }
    if (chance(0.3)) {
      const text = texts(chart.source.lines);
      if (chance(0.5)) text[upTo(text.length - 1)] = 'something typed here';
      if (chance(0.5)) text.splice(upTo(text.length), 0, '', 'an added line');
      if (chance(0.5) && text.length > 2) text.splice(upTo(text.length - 1), 1);
      if (text.some(Boolean)) remapLyricsAndCues(chart, parseLyrics(text.join('\n'), 'lrclib'));
    }
    if (chance(0.3))
      chart.content.sections.splice(upTo(2), 0, {
        ...newSection('Stop'),
        cue: true,
        notes: 'Stop',
      });
    return chart;
  }

  it('come back whole from the same record', async () => {
    for (let seed = 1; seed <= 250; seed++) {
      const lines = randomLines(seed);
      const chart = randomChart(seed, lines);
      // Edits add only words of their own, so none of the record's may be sent with them.
      const sent = send(chart);
      const payload = JSON.stringify(sent);
      expect([...NOUNS, ...VERBS].filter((word) => payload.includes(word))).toEqual([]);
      const { status, chart: back, changes } = await receive(sent, record(lines));
      expect(status, `seed ${seed}`).toBe('exact');
      expect(changes, `seed ${seed}`).toEqual({
        movedCues: 0,
        droppedCues: [],
        droppedPins: 0,
        droppedEdits: 0,
      });
      expectSound(back);
      const shown = ({ source, content }: Chart) => ({
        lines: source.lines.map(({ text, stanza, time }) => [text, stanza, time]),
        sections: content.sections.map((section) => ({
          ...music(section),
          range: section.lyricRange,
          words: section.lines.map(({ text, stanza, time }) => [text, stanza, time]),
          pins: section.lines.map((line) => section.cueIds.includes(line.id)),
        })),
        pins: content.pinnedLines,
        cues: content.lyricCues,
      });
      expect(shown(back), `seed ${seed}`).toEqual(shown(chart));
    }
  });

  it('never send a word of the record, however its lines are retyped', async () => {
    for (let seed = 1; seed <= 400; seed++) {
      const { pick, upTo, chance } = dice(seed + 4);
      const lines = randomLines(seed);
      const retyped = lines.flatMap((line, at) => {
        const words = line.split(' ');
        const cut = 1 + upTo(words.length - 2);
        return pick([
          () => [line],
          () => [line.toUpperCase()],
          () => [words.map((word) => word[0].toUpperCase() + word.slice(1)).join(' ')],
          () => [`“${words.join(', ')}!”`],
          () => [words.slice(0, cut).join(' '), words.slice(cut).join('  ')],
          () => [`${line}; ${lines[at + 1] ?? line}`],
          () => [`${words.slice(0, cut).join(' ')} xyz ${words.slice(cut).join('-')}`],
          () => (chance(0.5) ? [] : ['xyz']),
        ])();
      });
      if (!retyped.length) continue;
      const chart = newChart(song.id, matchSource(record(lines)));
      chart.originalSource = structuredClone(chart.source);
      chart.content.sections = [newSection('All', 'verse', structuredClone(chart.source.lines))];
      if (chance(0.5)) {
        const [section] = chart.content.sections;
        applySectionLyricsCopy(chart, section.id, editLyricCopy(section, retyped.join('\n')));
      } else remapLyricsAndCues(chart, parseLyrics(retyped.join('\n'), 'lrclib'));
      const sent = send(chart);
      const payload = JSON.stringify(sent).toLowerCase();
      expect(
        [...NOUNS, ...VERBS].filter((word) => payload.includes(word)),
        `seed ${seed}`,
      ).toEqual([]);
      const { status, chart: back } = await receive(sent, record(lines));
      expect(status).toBe('exact');
      expect(texts(back.source.lines)).toEqual(texts(chart.source.lines));
      expect(texts(back.content.sections[0].lines)).toEqual(texts(chart.content.sections[0].lines));
    }
  });

  it('never send four letters running of a record written without spaces', async () => {
    const parts =
      '川 蝋燭 機関車 窓 果樹園 が は を に 歌う 忘れる 運んだ カーペット ソファー'.split(' ');
    for (let seed = 1; seed <= 300; seed++) {
      const { pick, upTo } = dice(seed + 5);
      const line = () => Array.from({ length: 3 + upTo(5) }, () => pick(parts)).join('');
      const lines = Array.from({ length: 2 + upTo(8) }, line);
      const retyped = lines.flatMap((line, at) => {
        const cut = 1 + upTo(line.length - 2);
        const [start, end] = [line.slice(0, cut), line.slice(cut)];
        return pick([
          () => [line],
          () => [start, end],
          () => [`${start}x${end}`],
          () => [`${start}x${end.slice(1)}`],
          () => [`${line}${lines[at + 1] ?? ''}`],
          () => ['xyz', pick(lines).slice(2), 'xyz'],
        ])();
      });
      const text = retyped.filter(Boolean);
      const chart = retypedCopy(lines, text);
      const sent = send(chart);
      for (const piece of typedPieces(sent))
        for (let at = 0; at + 4 <= piece.length; at++)
          expect(lines.join('\n'), `seed ${seed}`).not.toContain(piece.slice(at, at + 4));
      const { chart: back } = await receive(sent, record(lines));
      expect(texts(back.content.sections[0].lines), `seed ${seed}`).toEqual(text);
    }
  });

  it('stay sound when the record has drifted, and never put a cue on other words', async () => {
    const statuses = { exact: 0, matched: 0, 'fallback-no-lyrics': 0 };
    for (let seed = 1; seed <= 400; seed++) {
      const { pick, upTo, chance } = dice(seed + 2);
      const lines = randomLines(seed);
      const chart = randomChart(seed, lines);
      const drifted = [...lines];
      for (let n = upTo(4); n > 0; n--) {
        const at = upTo(drifted.length);
        if (chance(0.4)) drifted.splice(at, 1);
        else if (chance(0.5)) drifted.splice(at, 0, `${pick(NOUNS)} ${n} ${pick(VERBS)}`);
        else if (drifted[at]) drifted[at] += 's';
      }
      if (!drifted.length) continue;
      const result = await hydrate(chart, record(drifted));
      statuses[result.status]++;
      const { chart: back, changes } = result;
      expectSound(back);
      expect(back.content.sections.map(music)).toEqual(chart.content.sections.map(music));
      const cues = chart.content.lyricCues ?? [];
      expect((back.content.lyricCues?.length ?? 0) + changes.droppedCues.length).toBe(cues.length);
      if (result.status === 'fallback-no-lyrics') continue;
      if (result.match.rewordedLines + changes.droppedEdits > 0) continue;
      const was = new Map(cueTexts(chart)?.map(([cue, line]) => [cue, line]));
      for (const [cue, line] of cueTexts(back) ?? []) expect(line).toBe(was.get(cue));
    }
    expect(Math.min(...Object.values(statuses))).toBeGreaterThan(10);
  });

  it('hold up against references and charts that make no sense', async () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { pick, upTo, chance } = dice(seed + 3);
      const lines = randomLines(seed);
      const sent = send(randomChart(seed, lines));
      const reference = sent.lyrics!;
      const row = () =>
        pick([
          [upTo(799), upTo(800)] as [number, number],
          { as: upTo(40), wording: upTo(40) },
          {
            wording: [[upTo(20), upTo(9), upTo(9)], ' and '] as [[number, number, number], string],
          },
          { as: upTo(20), wording: 'x'.repeat(upTo(3)).split('') },
        ]);
      const rows = () => ({
        rows: Array.from({ length: upTo(12) }, row),
        ...(chance(0.5) && { stanzas: Array.from({ length: upTo(9) }, () => upTo(60_000)) }),
        ...(chance(0.5) && { times: [null, 4, null] }),
      });
      if (chance(0.6))
        reference.edits = { ...rows(), markers: [{ at: upTo(900), name: 'Verse', role: 'verse' }] };
      if (chance(0.6))
        reference.copies = Array.from({ length: upTo(4) }, () => ({
          section: upTo(12),
          ...rows(),
          pins: [upTo(20), upTo(20)],
        }));
      const { content } = sent.chart;
      if (chance(0.5)) content.pinnedLines = [upTo(799), upTo(5), upTo(5)];
      if (chance(0.5)) content.lyricCues = [{ line: upTo(799), placement: 'before', text: 'Cue' }];
      for (const section of content.sections) {
        const start = upTo(chance(0.5) ? 800 : 12);
        if (chance(0.4)) section.lyricRange = { start, end: start + upTo(800 - start) };
        if (chance(0.1)) section.candidate = true;
      }
      const result = await hydrateChartLyrics(
        { chart: ChartSchema.parse(sent.chart), lyrics: LyricReferenceSchema.parse(reference) },
        song,
        { fetcher: lrclib(record(lines)) },
      );
      expect(result.status).toBe('exact');
      expectSound(result.chart);
    }
  });

  it('withholds an edited second repeat of a short past line across edits and saved versions', () => {
    const editionA = record(
      ['Opening lantern line', 'Second bridge line', 'Closing harbour line'],
      { id: 101 },
    );
    const editionB = record(
      ['Hold me tight now', 'Verse line under glass', 'Hold me tight now', 'Outro line across bay'],
      { id: 202 },
    );

    // Path 1: whole-song edit after an edition switch (editing the 2nd repeat in a section copy).
    const chart = newChart(song.id, matchSource(editionA));
    chart.originalSource = structuredClone(chart.source);
    applyFoundLyrics(chart, matchSource(editionB), [
      { ...newSection('Chorus 1'), lines: [structuredClone(matchSource(editionB).lines[0])] },
      { ...newSection('Verse 1'), lines: [structuredClone(matchSource(editionB).lines[1])] },
      { ...newSection('Chorus 2'), lines: [structuredClone(matchSource(editionB).lines[2])] },
      { ...newSection('Outro'), lines: [structuredClone(matchSource(editionB).lines[3])] },
    ]);
    const chorus2 = chart.content.sections[2];
    applySectionLyricsCopy(chart, chorus2.id, editLyricCopy(chorus2, 'Hold me right now'));
    remapLyricsAndCues(
      chart,
      parseLyrics('Verse line under glass\nOutro line across bay', 'lrclib'),
    );
    const sentAfterEdit = dehydrateChartLyrics(chart);
    expect(JSON.stringify(sentAfterEdit)).not.toContain('Hold me right now');
    expect(sentAfterEdit.withheldLines).toBeGreaterThan(0);

    // Path 2: single-edition chart saved to a ChartVersion (drops originalSource).
    const single = newChart(song.id, matchSource(editionB));
    single.originalSource = structuredClone(single.source);
    single.content.sections = [];
    cutAtLine(single, 0);
    cutAtLine(single, 1);
    cutAtLine(single, 2);
    cutAtLine(single, 3);
    const secondChorus = single.content.sections[2];
    applySectionLyricsCopy(
      single,
      secondChorus.id,
      editLyricCopy(secondChorus, 'Hold me right now'),
    );
    remapLyricsAndCues(
      single,
      parseLyrics('Verse line under glass\nOutro line across bay', 'lrclib'),
    );
    const library = emptyLibrary();
    library.songs.push({ ...song, id: single.songId });
    library.charts.push(single);
    const version = VersionSchema.parse(newVersion(library, single.id));
    library.versions.push(version);
    library.charts = [];
    const frozen = resolveSetlistEntry(library, {
      id: 'e1',
      versionId: version.id,
      note: '',
    })!.chart;
    const sentFromVersion = dehydrateChartLyrics(frozen);
    expect(JSON.stringify(sentFromVersion)).not.toContain('Hold me right now');
    expect(sentFromVersion.withheldLines).toBeGreaterThan(0);
  });

  it('bounds rebuildCopy promptly on crafted alternating row ranges', async () => {
    const originalLines = Array.from({ length: 650 }, (_, i) => `Song line number ${i}`);
    const driftedLines = [
      originalLines[0],
      ...Array.from({ length: 140 }, (_, i) => `Inserted bridge line ${i}`),
      ...originalLines.slice(1),
    ];
    const base = newChart(song.id, matchSource(record(originalLines, { id: 707 })));
    base.originalSource = structuredClone(base.source);
    base.content.sections = Array.from({ length: 30 }, (_, i) => newSection(`Part ${i + 1}`));
    const sent = dehydrateChartLyrics(base);
    const crafted: LyricReference = {
      ...sent.lyrics!,
      copies: Array.from({ length: 30 }, (_, section) => ({
        section,
        rows: Array.from({ length: 40 }, (_, k): [number, number] =>
          k % 2 === 0 ? [0, 1] : [640, 641],
        ),
      })),
    };
    const started = performance.now();
    const result = await hydrateChartLyrics(
      { chart: ChartSchema.parse(sent.chart), lyrics: LyricReferenceSchema.parse(crafted) },
      song,
      { fetcher: lrclib(record(driftedLines, { id: 707 })) },
    );
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.status).toBe('matched');
    expectSound(result.chart);
  });

  it('withholds colliding line-N IDs across old editions and references edited repeats still in the song', () => {
    // F14 & F15: old charts where edition A (originalSource) and edition B (source) share line-N IDs.
    const editionA = matchSource(
      record(['Old lantern line one', 'Old lantern line two', 'Old lantern line three'], {
        id: 111,
      }),
    );
    const editionB = matchSource(
      record(['Paper boats drifting down', 'Nobody answers my doorbell', 'Silver harbour bells'], {
        id: 222,
      }),
    );
    const colliding = newChart(song.id, structuredClone(editionB));
    colliding.originalSource = structuredClone(editionA);
    colliding.content.sections = [
      { ...newSection('Verse 1'), lines: structuredClone(editionB.lines.slice(0, 2)) },
      { ...newSection('Outro'), lines: [structuredClone(editionB.lines[2])] },
    ];

    // Legacy chart without pastLyrics switched to instrumental: must never classify as manual or leak.
    const legacyInstrumental = structuredClone(colliding);
    legacyInstrumental.source = parseLyrics('', 'lrclib');
    legacyInstrumental.source.attribution = 'Lyrics: LRCLIB · Instrumental (333)';
    const sentLegacy = dehydrateChartLyrics(legacyInstrumental);
    expect(sentLegacy.kind).toBe('lrclib');
    expect(sentLegacy.withheldLines).toBe(3);
    expect(JSON.stringify(sentLegacy)).not.toContain('Paper boats');

    // Editing through remapLyricsAndCues on colliding IDs must still withhold edition B lines.
    const editedColliding = structuredClone(colliding);
    applySectionLyricsCopy(
      editedColliding,
      editedColliding.content.sections[0].id,
      editLyricCopy(
        editedColliding.content.sections[0],
        'Paper boats drifting down\nNobody answers my doorbell\nmy own cue',
      ),
    );
    remapLyricsAndCues(editedColliding, parseLyrics('Silver harbour bells', 'lrclib'));
    const sentEdited = dehydrateChartLyrics(editedColliding);
    expect(JSON.stringify(sentEdited)).not.toContain('Paper boats');
    expect(JSON.stringify(sentEdited)).not.toContain('doorbell');
    expect(sentEdited.withheldLines).toBe(3);

    // F16: edited repeat of short-word line while another occurrence stays in the song.
    const repeated = record(
      ['We can go on now', 'Verse line under glass', 'We can go on now', 'Outro line across bay'],
      { id: 444 },
    );
    const repeatChart = newChart(song.id, matchSource(repeated));
    repeatChart.originalSource = structuredClone(repeatChart.source);
    repeatChart.content.sections = [];
    cutAtLine(repeatChart, 0);
    cutAtLine(repeatChart, 1);
    cutAtLine(repeatChart, 2);
    cutAtLine(repeatChart, 3);
    const second = repeatChart.content.sections[2];
    applySectionLyricsCopy(repeatChart, second.id, editLyricCopy(second, 'We can go in now'));
    remapLyricsAndCues(
      repeatChart,
      parseLyrics('We can go on now\nVerse line under glass\nOutro line across bay', 'lrclib'),
    );
    const lib = emptyLibrary();
    lib.songs.push({ ...song, id: repeatChart.songId });
    lib.charts.push(repeatChart);
    const ver = VersionSchema.parse(newVersion(lib, repeatChart.id));
    lib.versions.push(ver);
    lib.charts = [];
    const frozenRepeat = resolveSetlistEntry(lib, {
      id: 'e-rep',
      versionId: ver.id,
      note: '',
    })!.chart;
    const sentRepeat = dehydrateChartLyrics(frozenRepeat);
    expect(JSON.stringify(sentRepeat)).not.toContain('We can go in now');
    expect(sentRepeat.withheldLines).toBe(0);

    // F17: song edit (or edition change) removes the 2nd repeat BEFORE the copy is edited.
    const songEditFirst = newChart(song.id, structuredClone(editionA));
    songEditFirst.originalSource = structuredClone(songEditFirst.source);
    applyFoundLyrics(songEditFirst, matchSource(repeated), [
      { ...newSection('Chorus 1'), lines: [structuredClone(matchSource(repeated).lines[0])] },
      { ...newSection('Verse 1'), lines: [structuredClone(matchSource(repeated).lines[1])] },
      { ...newSection('Chorus 2'), lines: [structuredClone(matchSource(repeated).lines[2])] },
      { ...newSection('Outro'), lines: [structuredClone(matchSource(repeated).lines[3])] },
    ]);
    remapLyricsAndCues(
      songEditFirst,
      parseLyrics('We can go on now\nVerse line under glass\nOutro line across bay', 'lrclib'),
    );
    applySectionLyricsCopy(
      songEditFirst,
      songEditFirst.content.sections[2].id,
      editLyricCopy(songEditFirst.content.sections[2], 'We can go in now'),
    );
    const sentReverse = dehydrateChartLyrics(songEditFirst);
    expect(JSON.stringify(sentReverse)).not.toContain('We can go in now');
    expect(sentReverse.withheldLines).toBe(0);

    // F18: colliding line-N IDs across pastLyrics must all be checked by pastIds in wordingWriter.
    const legacyA = matchSource(
      record(['We can go on now', 'Old bridge across bay', 'Old closing lantern'], { id: 501 }),
    );
    const legacyB = matchSource(
      record(['Other opening line', 'Other verse line', 'Other closing line'], { id: 502 }),
    );
    const legacyC = matchSource(
      record(['Fresh song line one', 'Fresh song line two', 'Fresh song line three'], { id: 503 }),
    );
    const multiCollide = newChart(song.id, structuredClone(legacyB));
    multiCollide.originalSource = structuredClone(legacyA);
    multiCollide.content.sections = [
      { ...newSection('Verse 1'), lines: structuredClone(legacyA.lines) },
    ];
    applyFoundLyrics(multiCollide, structuredClone(legacyC), null);
    applySectionLyricsCopy(
      multiCollide,
      multiCollide.content.sections[0].id,
      editLyricCopy(
        multiCollide.content.sections[0],
        'We can go in now\nOld bridge across bay\nOld closing lantern',
      ),
    );
    const sentMulti = dehydrateChartLyrics(multiCollide);
    expect(JSON.stringify(sentMulti)).not.toContain('We can go in now');
    expect(sentMulti.withheldLines).toBe(3);
  });
});
