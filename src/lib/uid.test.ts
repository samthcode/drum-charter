import { afterEach, expect, it, vi } from 'vitest';
import { uid } from './uid';

afterEach(() => vi.unstubAllGlobals());

it('uses the native UUID generator when available', () => {
  const randomUUID = vi.fn(() => '48cba370-925e-43da-a8bd-05e1aba84ab9');
  const getRandomValues = vi.fn();
  vi.stubGlobal('crypto', { randomUUID, getRandomValues });

  expect(uid()).toBe('48cba370-925e-43da-a8bd-05e1aba84ab9');
  expect(randomUUID).toHaveBeenCalledOnce();
  expect(getRandomValues).not.toHaveBeenCalled();
});

it('generates UUID v4 IDs from fresh random bytes when randomUUID is unavailable', () => {
  const getRandomValues = vi
    .fn()
    .mockImplementationOnce((bytes: Uint8Array) => bytes.fill(0))
    .mockImplementationOnce((bytes: Uint8Array) => bytes.fill(255));
  vi.stubGlobal('crypto', { getRandomValues });

  expect(uid()).toBe('00000000-0000-4000-8000-000000000000');
  expect(uid()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
  expect(getRandomValues).toHaveBeenCalledTimes(2);
  expect(getRandomValues.mock.calls[0][0]).not.toBe(getRandomValues.mock.calls[1][0]);
});
