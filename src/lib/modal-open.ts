'use client';

import { useSyncExternalStore } from 'react';

/**
 * Whether a PillSheet is open or still closing over the dock. The resting dock is hidden
 * meanwhile, so shelf notifications wait until it returns.
 */
let modalOpen = false;
const listeners = new Set<() => void>();

export function setModalOpen(open: boolean) {
  if (modalOpen === open) return;
  modalOpen = open;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useModalOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => modalOpen,
    () => false,
  );
}

/** Sent by a sheet as a swipe starts to move it. */
export const SHEET_DRAG = 'sheet-drag';
