import { readFile, writeFile, rename, mkdir, open, unlink, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import {
  LabSchema,
  LabSongSchema,
  ReferenceSchema,
  ReviewSchema,
  addSong,
  analysisInput,
  benchmark,
  emptyLab,
  propose,
  AnalysisOptionsSchema,
  recordReview,
  seedSong,
  tune,
  type EvidenceMode,
  type Lab,
} from '../src/lib/structure-lab';
import { attachLyricTiming, parseLyrics } from '../src/lib/sectioning';
import { searchLyrics } from '../src/lib/server/music';

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(
    [
      'db',
      'file',
      'out',
      'split',
      'mode',
      'options',
      'title',
      'artist',
      'match',
      'id',
      'work',
      'rights',
      'by',
      'kind',
      'decision',
      'note',
      'correction',
      'candidates',
      'proposal',
    ].map((name) => [name, { type: 'string' as const }]),
  ),
});
const [command = 'help', target] = positionals;
const dbPath = resolve(flags.db ?? '.structure-lab/lab.json');
if (flags.out && [dbPath, `${dbPath}.lock`].includes(resolve(flags.out)))
  throw new Error('--out must differ from the database and its lock file.');
const output = (value: unknown) => process.stdout.write(JSON.stringify(value, null, 2) + '\n');
const required = (name: string) => {
  const value = flags[name];
  if (!value) throw new Error(`--${name} is required.`);
  return value;
};
async function jsonFile(path: string, limit = 100_000_000) {
  if ((await stat(path)).size > limit) throw new Error(`File exceeds ${limit} byte limit: ${path}`);
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}
async function atomicJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
const help = `Local song structure lab (all private data stays in .structure-lab/).
  seed                          Import the bundled source-annotated corpus (idempotent).
  import --file FILE            Import a seed-format JSON record or array with provenance/rights.
  search --title T --artist A   Find LRCLIB records; prints metadata, not full lyrics.
  source --title T --artist A --match ID --id ID --work WORK --rights NOTE [--split tune]
                                Save an explicitly selected LRCLIB lyric/timing pair.
  list                          List song IDs, splits, reference status and pending reviews.
  propose [SONG]                Save reproducible predictions, evidence and timing hints.
  inspect SONG                  Print numbered lyrics and a saved proposal for review.
  review SONG --proposal HASH --decision approve|decline|correct --by NAME --kind human|model
          [--note TEXT] [--correction spans.json] [--candidates decisions.json]
                                Append a review. Only human approvals/corrections set references.
  benchmark [--split tune|held-out] [--out FILE]
  tune [--out FILE]             Search structure parameters using tuning songs only.
  cycle [--out FILE]            Tune, evaluate held-out once, save proposals and an experiment report.
Common: --db FILE --mode blind|unformatted|headings --options options.json.
Blind hides reference headings; unformatted also hides stanza breaks. Headings is a parsing control.
Reference spans: [{start:0,end:4,role:'verse',family:null}, ...] (JSON double quotes).
Candidate decisions: [{index:0,decision:'approve'}, ...]. Indices refer to proposal.sections.
Declining flags a proposal; it does not create a reference or delete a previous annotation.
Model council feedback never becomes ground truth. See docs/structure-lab.md.`;

async function run(lab: Lab) {
  const mode = z
    .enum(['blind', 'unformatted', 'headings'])
    .parse(flags.mode ?? 'blind') as EvidenceMode;
  const options = AnalysisOptionsSchema.parse(
    flags.options ? await jsonFile(flags.options, 100_000) : {},
  );
  const split = z.enum(['tune', 'held-out']).parse(flags.split ?? 'held-out');
  const song = () => {
    const found = lab.songs.find((song) => song.id === target);
    if (!found) throw new Error('Supply an existing song ID (see list).');
    return found;
  };
  const saveProposal = (entry: ReturnType<typeof propose>) => {
    const saved = lab.proposals.find((proposal) => proposal.id === entry.id);
    if (!saved) lab.proposals.push(entry);
    return saved ?? entry;
  };
  if (command === 'seed' || command === 'import') {
    const data = await jsonFile(
      command === 'seed' ? resolve('data/structure-lab/seed.json') : required('file'),
      20_000_000,
    );
    let added = 0;
    for (const entry of Array.isArray(data) ? data : [data]) {
      const value = seedSong(entry);
      const existing = lab.songs.find((song) => song.id === value.id);
      if (existing && command === 'seed') {
        if (JSON.stringify(existing.source) !== JSON.stringify(value.source))
          throw new Error(`Seed ${value.id} differs from stored source; use a fresh database.`);
        continue;
      }
      addSong(lab, value);
      added++;
    }
    return { added, total: lab.songs.length, db: dbPath };
  }
  if (command === 'source') {
    const matches = await searchLyrics(required('title'), required('artist'));
    const match = matches.find((entry) => String(entry.id) === required('match'));
    if (!match)
      throw new Error(
        'Selected LRCLIB ID is not in this title/artist search. Run search and check the version.',
      );
    const source = attachLyricTiming(
      parseLyrics(match.lyrics, 'lrclib'),
      match.timedLyrics,
      match.duration,
    );
    const attribution = `LRCLIB ${match.id}: ${match.title} — ${match.artist} (${match.album})`;
    const sourceUrl = `https://lrclib.net/api/get/${match.id}`;
    source.attribution = attribution.slice(0, 300);
    source.url = sourceUrl;
    source.permitted = true;
    const entry = LabSongSchema.parse({
      id: required('id'),
      workId: required('work'),
      title: match.title,
      artist: match.artist,
      split: flags.split ?? 'tune',
      sourceUrl,
      attribution,
      rights: required('rights'),
      notes: `LRCLIB selected by ID. Album: ${match.album}; duration ${match.duration}s; instrumental flag ${match.instrumental}. Recording identity and headings require independent review.`,
      source,
      reference: null,
      annotationOrigin: 'none',
    });
    addSong(lab, entry);
    return {
      saved: entry.id,
      lyricLines: source.lines.length,
      timedLines: source.lines.filter((line) => line.time !== null).length,
      warnings: source.warnings,
    };
  }
  if (command === 'list')
    return lab.songs.map((entry) => ({
      id: entry.id,
      title: entry.title,
      split: entry.split,
      annotation: entry.annotationOrigin,
      timedLines: entry.source.lines.filter((line) => line.time !== null).length,
      pendingProposals: lab.proposals.filter(
        (proposal) =>
          proposal.songId === entry.id &&
          !lab.reviews.some((review) => review.proposalId === proposal.id),
      ).length,
    }));
  if (command === 'propose')
    return (target ? [song()] : lab.songs).map((entry) =>
      saveProposal(propose(entry, options, mode)),
    );
  if (command === 'inspect') {
    const entry = song();
    const proposal = saveProposal(propose(entry, options, mode));
    return {
      song: {
        id: entry.id,
        title: entry.title,
        source: entry.sourceUrl,
        notes: entry.notes,
        warnings: entry.source.warnings,
      },
      proposal,
      lines: analysisInput(entry, mode).lines.map((line, index) => ({
        index,
        time: line.time,
        text: line.text,
      })),
      reference: entry.reference,
      reviews: lab.reviews.filter((review) => review.proposalId === proposal.id),
    };
  }
  if (command === 'review') {
    const entry = song();
    const proposal = lab.proposals.find(
      (proposal) => proposal.id === required('proposal') && proposal.songId === entry.id,
    );
    if (!proposal) throw new Error('Unknown proposal hash for this song. Use inspect first.');
    const review = ReviewSchema.parse({
      proposalId: proposal.id,
      decision: required('decision'),
      by: required('by'),
      kind: required('kind'),
      note: flags.note ?? '',
      createdAt: new Date().toISOString(),
      correction: flags.correction
        ? ReferenceSchema.parse(await jsonFile(flags.correction, 1_000_000))
        : null,
      candidates: flags.candidates ? await jsonFile(flags.candidates, 100_000) : [],
    });
    return recordReview(lab, proposal, review);
  }
  if (command === 'benchmark') return benchmark(lab, split, options, mode);
  if (command === 'tune') return tune(lab, mode);
  if (command === 'cycle') {
    if (mode === 'headings')
      throw new Error('Cycle requires blind or unformatted evaluation, to avoid label leakage.');
    const tuning = tune(lab, mode);
    const heldOut = benchmark(lab, 'held-out', tuning.selected, mode);
    if (!heldOut.songs) throw new Error('Add annotated held-out songs for an autonomous cycle.');
    const proposals = lab.songs.map((entry) => saveProposal(propose(entry, tuning.selected, mode)));
    const result = {
      createdAt: new Date().toISOString(),
      tuning,
      heldOut,
      proposalIds: proposals.map((entry) => entry.id),
    };
    const path = flags.out ?? resolve(dirname(dbPath), 'experiments', `${Date.now()}.json`);
    await atomicJson(path, result);
    return { report: path, ...result };
  }
  throw new Error(`Unknown command: ${command}. Run help.`);
}

async function main() {
  if (command === 'help') {
    process.stdout.write(help + '\n');
    return;
  }
  if (command === 'search') {
    const matches = await searchLyrics(required('title'), required('artist'));
    output(
      matches.map(({ lyrics, timedLyrics, ...metadata }) => ({
        ...metadata,
        headings: parseLyrics(lyrics).markers.length,
        hasTiming: !!timedLyrics,
      })),
    );
    return;
  }
  const writes = ['seed', 'import', 'source', 'propose', 'inspect', 'review', 'cycle'].includes(
    command,
  );
  let lock: Awaited<ReturnType<typeof open>> | undefined;
  const lockPath = `${dbPath}.lock`;
  if (writes) {
    await mkdir(dirname(dbPath), { recursive: true });
    lock = await open(lockPath, 'wx', 0o600).catch(() => {
      throw new Error(
        `Lab is locked by another process (${lockPath}). Remove a stale lock only after checking no lab process is running.`,
      );
    });
  }
  try {
    let lab: Lab;
    try {
      lab = LabSchema.parse(await jsonFile(dbPath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      lab = emptyLab();
    }
    const result = await run(lab);
    if (writes) await atomicJson(dbPath, LabSchema.parse(lab));
    if (flags.out && command !== 'cycle') await atomicJson(resolve(flags.out), result);
    output(result);
  } finally {
    if (lock) {
      await lock.close();
      await unlink(lockPath);
    }
  }
}
main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
});
