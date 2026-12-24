import { describe, expect, it, vi } from 'vitest';
import { cutAtLine, resolveSectionLines, toggleChartPinnedLine, upsertLyricCue } from '../cut';
import { MARKS, newDrumSheet, type DrumSheet } from '../drums';
import { DrumSheetSchema } from '../drum-schema';
import { hydrateChartLyrics, withoutLyrics } from '../lyric-hydration';
import { matchSource, type LyricsMatch } from '../lyrics';
import { newChart, newSection, newSong, type Chart, type Section } from '../model';
import { parseLyrics } from '../sectioning';
import { packText, toBase64Url } from './bytes';
import { decodeShare, encodeShare, type SharedItem, type Sharing } from './codec';

const WORDS = [
  ...['Morning rattles gently past', 'Copper kettles hum politely', 'Nobody answers the doorbell'],
  ...['Lanterns over water', 'Carry every whisper home', 'Lanterns over water, slow'],
  ...['Winter borrowed my umbrella', 'Someone painted over Tuesday', 'Gravel under quiet wheels'],
];
const record: LyricsMatch = {
  id: 4321,
  title: 'Lanterns',
  artist: 'The Fixtures',
  album: 'Porchlight',
  duration: 180,
  instrumental: false,
  lyrics: WORDS.join('\n'),
  timedLyrics: WORDS.map((line, i) => `[00:${10 + i * 5}.00]${line}`).join('\n'),
};
const song = {
  ...newSong('Lanterns', 'The Fixtures'),
  duration: 180,
  provider: 'itunes' as const,
  providerId: '99',
  artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music/a/b/100x100bb.jpg',
};

/** One of everything a score can hold. */
function fullScore(): DrumSheet {
  const sheet = newDrumSheet('4/4');
  sheet.name = 'Kitchen sink';
  const [bar] = sheet.bars;
  bar[0] = {
    division: 4,
    hits: [
      { tick: 0, drum: 'kick' },
      { tick: 0, drum: 'crash', technique: 'choke' },
      { tick: 12, drum: 'snare', mark: 'ghost', hand: 'L' },
      { tick: 24, drum: 'snare', technique: 'rimshot', mark: 'accent', hand: 'R' },
      { tick: 36, drum: 'high', stroke: 'drag', graceFrom: 'snare' },
    ],
  };
  bar[1] = {
    division: 2,
    hits: [
      { tick: 0, drum: 'hat', technique: 'half-open' },
      { tick: 32, drum: 'snare', stroke: 'buzz' },
    ],
    split: [{ division: 1 }, { division: 3 }],
  };
  bar[2] = { division: 3, hits: [{ tick: 16, drum: 'pedal', technique: 'splash' }] };
  sheet.bars.push(structuredClone(bar), structuredClone(bar));
  sheet.signs = [{ bar: 1, kind: 'one' }];
  sheet.jumps = [{ bar: 2, kind: 'fine' }];
  sheet.expressions = [
    { at: { bar: 0, beat: 0, tick: 0 }, kind: 'tempo', bpm: 93, unit: 'quarter' },
    { at: { bar: 0, beat: 0, tick: 0 }, kind: 'dynamic', value: 'mf' },
    {
      at: { bar: 2, beat: 0, tick: 0 },
      kind: 'crescendo',
      end: { bar: 2, beat: 3, tick: 0 },
    },
    { at: { bar: 2, beat: 0, tick: 0 }, kind: 'text', text: 'Dig in', below: true },
  ];
  sheet.polyrhythms = [
    { bar: 2, beat: 3, beats: 1, steps: 5, hits: [{ tick: 2, drum: 'cowbell', mark: MARKS[0] }] },
  ];
  return DrumSheetSchema.parse(sheet);
}

function arranged(chart: Chart): Chart {
  const { content } = chart;
  content.sections = [];
  Object.assign(content, { bpm: 122, bpmAuto: false, notes: 'Brushes throughout', name: 'Live' });
  for (const line of [0, 3, 6]) cutAtLine(chart, line);
  const [verse, chorus, outro] = content.sections;
  Object.assign(verse, { role: 'verse', bars: 12, barsAuto: true, barsConfident: false });
  Object.assign(chorus, { role: 'chorus', meter: '6/8', expression: '8+8', notes: 'Hats only' });
  Object.assign(chorus, { highlight: 'amber', bpmScope: 'section', pickupBeats: 1, bpm: 90 });
  Object.assign(outro, { name: 'Vamp out', titleMode: 'custom', role: 'custom' });
  chorus.changes = [{ id: 'change', bar: 4, bpm: 130, meter: '', note: 'Push' }];
  chorus.sheets = [fullScore()];
  content.sections.splice(1, 0, {
    ...newSection('Count in', 'custom'),
    cue: true,
    notes: 'Clicks',
  });
  toggleChartPinnedLine(chart, chorus.id, chart.source.lines[3].id);
  upsertLyricCue(chart, { line: 4, placement: 'end', text: 'Crash here', sheets: [fullScore()] });
  chart.reviewed = true;
  return chart;
}
const lrclibChart = () => {
  const chart = newChart(song.id, matchSource(record));
  chart.originalSource = structuredClone(chart.source);
  chart.pastLyrics = [{ id: 'gone', text: 'Tinfoil boats in every gutter' }];
  chart.workspace = {
    mode: 'manual',
    baseHash: '',
    sections: [newSection('x', 'verse', chart.source.lines)],
    undo: [],
    redo: [],
  };
  return arranged(chart);
};
const typedChart = () =>
  arranged(
    newChart(
      song.id,
      parseLyrics(`[Verse]\n${record.timedLyrics.replace(/\n(.*Lanterns)/, '\n\n$1')}`),
    ),
  );

const all = { lyrics: true, artwork: true };
const send = async (item: Sharing, options = all) => decodeShare(await encodeShare(item, options));
/** The JSON inside a link, as anybody could read it. */
async function inside(fragment: string) {
  const bytes = Uint8Array.from(
    atob(fragment.slice(2).replace(/-/g, '+').replace(/_/g, '/')),
    (c) => c.charCodeAt(0),
  );
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}
const only = (item: SharedItem) => {
  if (item.kind !== 'chart') throw new Error(item.kind);
  return item.charts[0];
};
/** Without IDs, which are made afresh. */
const anonymous = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (key, v: unknown) => (key === 'id' ? undefined : v)));
/** What a player reads of a section. */
const music = ({
  name,
  role,
  bars,
  bpm,
  meter,
  expression,
  notes,
  highlight,
  changes,
  sheets,
  cue,
}: Section) =>
  anonymous({ name, role, bars, bpm, meter, expression, notes, highlight, changes, sheets, cue });
const texts = (chart: Chart) =>
  chart.content.sections.map((s) => resolveSectionLines(s, chart.source).map((line) => line.text));

describe('share links', () => {
  it('carry a score whole, but for what belongs to one device', async () => {
    const sheet = {
      ...fullScore(),
      folder: 'Mine',
      scale: 80,
      sourceId: 'elsewhere',
      hidden: true,
    };
    const item = await send({ kind: 'score', sheet });
    if (item.kind !== 'score') throw new Error(item.kind);
    expect(anonymous(item.sheet)).toEqual(anonymous(fullScore()));
  });

  it('carry every metre and grouping', async () => {
    for (const meter of ['3/8', '7/8', '12/8', '5/4'] as const) {
      const sheet = newDrumSheet(meter);
      sheet.bars[0][0].hits.push({ tick: 24, drum: 'ride' });
      sheet.bars.push(structuredClone(sheet.bars[0]));
      const item = await send({ kind: 'score', sheet });
      expect(item.kind === 'score' && anonymous(item.sheet)).toEqual(anonymous(sheet));
    }
  });

  it('carry an LRCLIB chart whose words come back from LRCLIB', async () => {
    const chart = lrclibChart();
    const { chart: bare, lyrics, song: sent } = only(await send({ kind: 'chart', song, chart }));
    expect(sent).toMatchObject({
      title: 'Lanterns',
      providerId: '99',
      artworkUrl: song.artworkUrl,
    });
    expect(bare.source.lines).toEqual([]);
    const byId = vi.fn(async () => record);
    const back = await hydrateChartLyrics({ chart: bare, lyrics }, sent, {
      fetcher: { byId, search: async () => [] },
    });
    expect(back.status).toBe('exact');
    expect(byId).toHaveBeenCalledWith(4321, undefined);
    expect(texts(back.chart)).toEqual(texts(chart));
    expect(back.chart.content.sections.map(music)).toEqual(chart.content.sections.map(music));
    expect(back.chart.content.pinnedLines).toEqual([3]);
    expect(anonymous(back.chart.content.lyricCues)).toEqual(anonymous(chart.content.lyricCues));
  });

  it('never hold a word of LRCLIB’s', async () => {
    const chart = lrclibChart();
    for (const lyrics of [true, false]) {
      const entry = { song, chart, note: '' };
      for (const item of [
        { kind: 'chart', song, chart },
        { kind: 'setlist', name: 'Friday', notes: '', entries: [entry, entry] },
      ] satisfies Sharing[]) {
        const text = await inside(await encodeShare(item, { lyrics, artwork: true }));
        // The title is a word of the first chorus.
        const words = new Set(
          [...WORDS, chart.pastLyrics![0].text]
            .join(' ')
            .toLowerCase()
            .match(/\w{5,}/g),
        );
        words.delete('lanterns');
        for (const word of words) expect(text.toLowerCase()).not.toContain(word);
      }
    }
  });

  it('carry typed lyrics, with their times, headings, pins and cues', async () => {
    const chart = typedChart();
    const back = only(await send({ kind: 'chart', song, chart }));
    expect(back.lyrics).toBeNull();
    const line = ({ text, stanza, time }: Chart['source']['lines'][number]) => [text, stanza, time];
    expect(back.chart.source.lines.map(line)).toEqual(chart.source.lines.map(line));
    expect(back.chart.source.markers).toEqual(chart.source.markers);
    expect(texts(back.chart)).toEqual(texts(chart));
    expect(back.chart.content.sections.map(music)).toEqual(chart.content.sections.map(music));
    expect(back.chart.content.pinnedLines).toEqual([3]);
    expect(back.chart.content.lyricCues).toHaveLength(1);
    // Opening and saving the lyrics changes nothing.
    expect(parseLyrics(back.chart.source.raw).lines.map((l) => [l.text, l.stanza])).toEqual(
      chart.source.lines.map((l) => [l.text, l.stanza]),
    );
  });

  it('carry a section’s own copy of typed lyrics', async () => {
    const chart = typedChart();
    const section = chart.content.sections[0];
    delete section.lyricRange;
    section.lines = [
      chart.source.lines[1],
      { id: 'mine', text: 'Only in this verse', stanza: 0, time: null },
      chart.source.lines[1],
    ].map((line, i) => ({ ...line, id: i === 2 ? 'again' : line.id }));
    section.cueIds = ['mine'];
    const back = only(await send({ kind: 'chart', song, chart })).chart.content.sections[0];
    expect(back.lines.map((l) => l.text)).toEqual(section.lines.map((l) => l.text));
    expect(back.cueIds).toEqual([back.lines[1].id]);
    expect(new Set(back.lines.map((l) => l.id)).size).toBe(3);
  });

  it('leave typed lyrics out when asked, or when the chart keeps them in', async () => {
    const chart = typedChart();
    const kept = typedChart();
    kept.source.permitted = false;
    for (const [sent, options] of [
      [chart, { ...all, lyrics: false }],
      [kept, all],
    ] as const) {
      const item = { kind: 'chart', song, chart: sent } as const;
      expect(await inside(await encodeShare(item, options))).not.toContain('kettles');
      const back = only(await send(item, options));
      expect(back.lyrics).toBeNull();
      expect(back.chart.content.sections.map(music)).toEqual(
        withoutLyrics(sent).chart.content.sections.map(music),
      );
    }
  });

  it('carry a setlist in order, with each chart once', async () => {
    const a = lrclibChart();
    const b = typedChart();
    b.id = 'another';
    const item = await send({
      kind: 'setlist',
      name: 'Friday',
      notes: 'Doors at seven',
      entries: [
        { song, chart: a, note: 'Straight in', pinnedView: 'lyrics' },
        { song, chart: b, note: '' },
        { song, chart: a, note: 'Encore' },
      ],
    });
    if (item.kind !== 'setlist') throw new Error(item.kind);
    expect(item).toMatchObject({ name: 'Friday', notes: 'Doors at seven' });
    expect(item.entries).toEqual([
      { chart: 0, note: 'Straight in', pinnedView: 'lyrics' },
      { chart: 1, note: '' },
      { chart: 0, note: 'Encore' },
    ]);
    expect(item.charts).toHaveLength(2);
    expect(item.charts[0].song.id).toBe(item.charts[1].song.id);
  });

  it('keeps distinct archived versions of a deleted chart apart in a setlist', async () => {
    const first = typedChart();
    first.content.sections[0].notes = 'FIRST';
    const second = structuredClone(first);
    second.content.sections[0].notes = 'SECOND';
    const item = await send({
      kind: 'setlist',
      name: 'Archived gig',
      notes: '',
      entries: [
        { song, chart: first, note: 'Take 1' },
        { song, chart: second, note: 'Take 2' },
      ],
    });
    if (item.kind !== 'setlist') throw new Error(item.kind);
    expect(item.charts).toHaveLength(2);
    expect(item.entries.map((entry) => entry.chart)).toEqual([0, 1]);
    expect(item.charts.map((c) => c.chart.content.sections[0].notes)).toEqual(['FIRST', 'SECOND']);
  });

  it('carries a setlist of several full-length scores (>500 bars and >20,000 hits total)', async () => {
    const entries = Array.from({ length: 15 }, (_, i) => {
      const s = { ...newSong(`Track ${i}`, 'The Fixtures'), duration: 200 };
      const c = newChart(s.id);
      const sheet = newDrumSheet('4/4');
      for (const beat of sheet.bars[0]) {
        beat.hits.push(
          { tick: 0, drum: 'hat' },
          { tick: 0, drum: 'kick' },
          { tick: 24, drum: 'hat' },
          { tick: 24, drum: 'snare' },
        );
      }
      sheet.bars = Array.from({ length: 110 }, () => structuredClone(sheet.bars[0]));
      c.content.sections = [{ ...newSection('Main', 'verse'), bars: 110, sheets: [sheet] }];
      return { song: s, chart: c, note: '' };
    });
    const item = await send({ kind: 'setlist', name: 'Full set', notes: '', entries });
    if (item.kind !== 'setlist') throw new Error(item.kind);
    expect(item.charts).toHaveLength(15);
    expect(item.charts[14].chart.content.sections[0].sheets![0].bars).toHaveLength(110);
  });

  it('keep the placements of one score together', async () => {
    const chart = newChart(song.id);
    chart.content.sections = ['verse', 'chorus', 'outro'].map((role, i) => ({
      ...newSection('', role as Section['role']),
      sheets: [{ ...fullScore(), id: `p${i}`, ...(i < 2 && { sourceId: 'groove' }) }],
    }));
    const { sections } = only(await send({ kind: 'chart', song, chart })).chart.content;
    const [first, second, third] = sections.map((section) => section.sheets![0]);
    expect(first.sourceId).toBeTruthy();
    expect(second.sourceId).toBe(first.sourceId);
    expect(third.sourceId).toBeUndefined();
  });

  it('open with the same IDs every time', async () => {
    const fragment = await encodeShare({ kind: 'chart', song, chart: typedChart() }, all);
    const [a, b] = [only(await decodeShare(fragment)), only(await decodeShare(fragment))];
    expect(a.chart.id).toBe(b.chart.id);
    expect(a.chart.content.sections.map((s) => s.id)).toEqual(
      b.chart.content.sections.map((s) => s.id),
    );
  });

  it('refuse covers from anywhere but Apple', async () => {
    const packed = await packText(
      JSON.stringify({ k: 'c', s: [{ t: 'x', w: 'https://tracker.example/a.jpg' }], c: [{}] }),
    );
    expect(only(await decodeShare(`1.${packed}`)).song.artworkUrl).toBeUndefined();
  });
});

describe('a link that cannot be opened', () => {
  const reason = (fragment: string) =>
    decodeShare(fragment).then(
      () => 'opened',
      (error: { reason?: string }) => error.reason,
    );

  it('is refused wherever it was cut short or altered', async () => {
    const fragment = await encodeShare({ kind: 'chart', song, chart: typedChart() }, all);
    for (const at of [0, 1, 2, 3, 10, 200, fragment.length - 40, fragment.length - 4])
      expect(await reason(fragment.slice(0, at))).toBe('damaged');
    expect(await reason(`${fragment.slice(0, 60)}#${fragment.slice(61)}`)).toBe('damaged');
    expect(await reason(`${fragment}AAAAAAAA`)).toBe('damaged');
  });

  it('is told apart when a newer version made it', async () => {
    expect(await reason('2.anything')).toBe('newer');
  });

  it('is refused when it says what no library can hold', async () => {
    const chart = (extra: object) => ({ k: 'c', s: [{ t: 'x' }], c: [extra] });
    const score = (extra: object) => ({ k: 'd', d: { b: '0a,,,', ...extra } });
    for (const sent of [
      null,
      [],
      'text',
      {},
      { k: 'c' },
      { k: 'c', s: [], c: [{}] },
      chart({ q: 'fast' }),
      chart({ q: 100_000 }),
      chart({ s: 'none' }),
      chart({ s: [{ n: 'x'.repeat(400) }] }),
      chart({ s: Array(301).fill({}) }),
      chart({ y: { lineHashes: '<script>' } }),
      chart({ w: { l: 'words' } }),
      chart({ w: { l: ['a'] }, s: [{ w: [7] }] }),
      score({ b: '0a' }),
      score({ b: '9z,,,' }),
      score({ b: '=' }),
      score({ b: '47a,,,' }),
      score({ e: [{ kind: 'dynamic', at: 'x', value: 'mf' }] }),
      { k: 'l', n: 'Gig', s: [{ t: 'x' }], c: [{}], e: [{ c: 4 }] },
      { k: 'l', n: 7, s: [], c: [], e: [] },
      { k: 'l', n: 'Gig', s: [{ t: 'x' }], c: [{}], e: Array(301).fill({}) },
    ])
      expect([sent, await reason(`1.${await packText(JSON.stringify(sent))}`)]).toEqual([
        sent,
        'damaged',
      ]);
  });

  it('is refused before it can fill the memory', async () => {
    expect(await reason(`1.${await packText('0'.repeat(20_000_000))}`)).toBe('damaged');
    const bars = `0a,,,${'|='.repeat(100_000)}`;
    expect(await reason(`1.${await packText(JSON.stringify({ k: 'd', d: { b: bars } }))}`)).toBe(
      'damaged',
    );
    // Comma-bar bomb: thousands of beats in one bar repeated with `=`.
    const commaBomb = `${','.repeat(20_000)}${'|='.repeat(100)}`;
    expect(
      await reason(`1.${await packText(JSON.stringify({ k: 'd', d: { b: commaBomb } }))}`),
    ).toBe('damaged');
    // Hit-heavy bar bomb: valid 8-beat bar packed with hits repeated past the 100k hit budget.
    const denseBeat = Array.from({ length: 16 }, (_, t) => `${t * 3}abcdefghij`).join('');
    const denseBar = Array(8).fill(denseBeat).join(',');
    const hitBomb = `${denseBar}${'|='.repeat(100)}`;
    expect(await reason(`1.${await packText(JSON.stringify({ k: 'd', d: { b: hitBomb } }))}`)).toBe(
      'damaged',
    );
    // Over-budget valid score bars (above MAX_BARS = 5,000).
    const manyBars = `0a,,,${'|='.repeat(5_005)}`;
    expect(
      await reason(`1.${await packText(JSON.stringify({ k: 'd', d: { b: manyBars } }))}`),
    ).toBe('damaged');
    // Multi-chart overlapping lyric-range bomb (exceeds link-wide MAX_COPIED_LINES before cloning).
    const rangeChart = {
      w: { l: Array(800).fill('a') },
      s: Array(300).fill({ l: [0, 800] }),
    };
    const rangeBomb = {
      k: 'l',
      n: 'Bomb',
      s: [{ t: 'x' }],
      c: Array(4).fill(rangeChart),
      e: [{ c: 0 }],
    };
    expect(await reason(`1.${await packText(JSON.stringify(rangeBomb))}`)).toBe('damaged');
    // Unbounded lyric lines/markers, sections and songs are refused before expansion.
    const lyricBomb = {
      k: 'c',
      s: [{ t: 'x' }],
      c: [
        {
          w: {
            l: Array(2_000).fill('a'),
            m: Array(2_000).fill({ at: 0, name: 'V', role: 'verse' }),
          },
        },
      ],
    };
    expect(await reason(`1.${await packText(JSON.stringify(lyricBomb))}`)).toBe('damaged');
    const sectionBomb = { k: 'c', s: [{ t: 'x' }], c: [{ s: Array(2_000).fill({}) }] };
    expect(await reason(`1.${await packText(JSON.stringify(sectionBomb))}`)).toBe('damaged');
    const songBomb = { k: 'l', n: 'Gig', s: Array(2_000).fill({}), c: [{}], e: [] };
    expect(await reason(`1.${await packText(JSON.stringify(songBomb))}`)).toBe('damaged');
    const copies = {
      k: 'c',
      s: [{ t: 'x' }],
      c: [{ w: { l: ['a'.repeat(5000)] }, s: Array(300).fill({ w: Array(700).fill(0) }) }],
    };
    expect(await reason(`1.${await packText(JSON.stringify(copies))}`)).toBe('damaged');
    expect(await reason(`1.${toBase64Url(new Uint8Array(20_000))}`)).toBe('damaged');
  });
});
