import { PillSheet } from './ui';
import styles from './score-entry.module.css';

const GROUPS: { title: string; keys: [keys: string, does: string][] }[] = [
  {
    title: 'Drums',
    keys: [
      ['H', 'Hi-hat'],
      ['O', 'Open hat'],
      ['P', 'Hat pedal'],
      ['S', 'Snare'],
      ['K', 'Kick'],
      ['T Y F', 'High, mid and floor tom'],
      ['R B', 'Ride and its bell'],
      ['C', 'Crash'],
      ['⇧ + drum', 'Accented'],
      ['Alt + drum', 'Ghosted'],
    ],
  },
  {
    title: 'Moving',
    keys: [
      ['Space', 'Play or pause'],
      ['← →', 'Move along'],
      ['Ctrl + ← →', 'Beat'],
      ['[ ]', 'Bar'],
      ['⇧ + ← →', 'Select'],
      ['Esc', 'Put the selection down'],
    ],
  },
  {
    title: 'Writing',
    keys: [
      ['1 – 8', 'Grid of the beat'],
      ['A G M', 'Accent, ghost and marcato brush'],
      ['X', 'Put the brush down'],
      ['⌫', 'Clear the notes or selection'],
      ['D', 'Repeat the beat or selection, or open Repeats for bars'],
      ['N', 'New bar'],
      ['W', 'Sticking, then L and R'],
      ['E', 'Focus'],
      ['Ctrl + C V Z', 'Copy, paste and undo'],
    ],
  },
  {
    title: 'Playing full screen',
    keys: [
      ['← →', 'Bar'],
      ['↑ ↓', 'Line'],
      ['Home', 'Start'],
      ['+ −', 'Size'],
    ],
  },
];

export function ShortcutsSheet({ close }: { close: () => void }) {
  return (
    <PillSheet title="Keyboard shortcuts" closeLabel="Close shortcuts" onClose={close}>
      <div className={styles.shortcuts}>
        {GROUPS.map(({ title, keys }) => (
          <section key={title}>
            <h3>{title}</h3>
            <dl>
              {keys.map(([key, does]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{does}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </PillSheet>
  );
}
