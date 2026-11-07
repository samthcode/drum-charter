import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('runs a persistent CLI cycle and review without letting report output overwrite its database', () => {
  const directory = mkdtempSync(join(tmpdir(), 'drumcharter-lab-'));
  const db = join(directory, 'lab.json');
  const run = (...args: string[]) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', resolve('scripts/structure-lab.ts'), ...args, '--db', db],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ),
    ) as Record<string, unknown>;
  try {
    expect(run('seed').added).toBe(6);
    expect(run('seed').added).toBe(0);
    const inspected = run('inspect', 'home-sweet-home-knapsack') as { proposal: { id: string } };
    run(
      'review',
      'home-sweet-home-knapsack',
      '--proposal',
      inspected.proposal.id,
      '--decision',
      'decline',
      '--kind',
      'model',
      '--by',
      'CLI regression council',
    );
    const experiment = run('cycle', '--out', join(directory, 'experiment.json')) as {
      heldOut: { songs: number };
    };
    expect(experiment.heldOut.songs).toBe(3);
    const stored = JSON.parse(readFileSync(db, 'utf8'));
    expect(stored.reviews).toHaveLength(1);
    expect(
      stored.songs.every(
        (song: { annotationOrigin: string }) => song.annotationOrigin === 'source',
      ),
    ).toBe(true);
    expect(() => run('benchmark', '--out', db)).toThrow();
    expect(JSON.parse(readFileSync(db, 'utf8'))).toEqual(stored);
    expect(() => run('tune', '--mode', 'headings')).toThrow();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 15_000);
