import { useSyncExternalStore } from 'react';
import { crossStick, subscribeCrossStick, type CrossStick } from '@/lib/drum-style';

/** The reader's cross-stick sign. Call it wherever a drawing of a score is remembered. */
export const useCrossStick = () =>
  useSyncExternalStore(subscribeCrossStick, crossStick, (): CrossStick => 'cross');
