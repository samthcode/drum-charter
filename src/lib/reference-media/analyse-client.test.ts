import { describe, expect, it, vi } from 'vitest';
import { analyseFile } from './analyse-client';

describe('a file that doesn’t say how long it is', () => {
  it('is not read into memory when it is big', async () => {
    const arrayBuffer = vi.fn();
    const file = { size: 60 * 1024 * 1024, arrayBuffer } as unknown as Blob;
    await expect(analyseFile(file, 0, new AbortController().signal)).rejects.toThrow(
      'doesn’t say how long it is',
    );
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
});
