import { hasGrace, headOf, isFoot, KIT, strokeOf, type Drum, type DrumHit } from '@/lib/drums';
import type { BrushChoice } from '@/lib/drum-brush';
import { GraceGroup } from './drum-curves';
import { symbols } from './music-symbols';

/** The family that gives a drum its colour. */
export function drumFamily(drum: Drum): 'cymbal' | 'snare' | 'shell' | 'foot' {
  if (drum === 'snare') return 'snare';
  if (isFoot(drum)) return 'foot';
  return KIT[drum].head === 'black' ? 'shell' : 'cymbal';
}

/** The drum that shows a choice best. */
const SHOWN_ON: Partial<Record<BrushChoice['id'], Drum>> = {
  'half-open': 'hat',
  bark: 'hat',
  choke: 'crash',
  splash: 'pedal',
};

/** What a choice puts in the score, in the score's own symbols. */
export function BrushGlyph({ id, brush }: Pick<BrushChoice, 'id' | 'brush'>) {
  if (id === 'left' || id === 'right')
    return (
      <svg width="15" height="16" viewBox="-7.5 -8 15 16" fill="currentColor" aria-hidden="true">
        <path d={symbols[id === 'left' ? 'labelL' : 'labelR']} />
      </svg>
    );
  if (id === 'accent' || id === 'marcato')
    return (
      <svg width="16" height="16" viewBox="-9 -9 18 18" fill="currentColor" aria-hidden="true">
        <path d={symbols[id]} transform={id === 'accent' ? 'translate(0 3)' : undefined} />
      </svg>
    );
  const hit: DrumHit = { tick: 0, drum: SHOWN_ON[id] ?? 'snare', ...brush };
  const grace = hasGrace(hit);
  return (
    <svg width="25" height="20" viewBox="-17 -18 30 28" fill="currentColor" aria-hidden="true">
      {id === 'ghost' ? (
        <path
          d="M-7 -6Q-11 0 -7 6M7 -6Q11 0 7 6"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="none"
        />
      ) : (
        <line x1="5.4" y1="0" x2="5.4" y2="-18" stroke="currentColor" strokeWidth="1.5" />
      )}
      {grace && (
        <g transform="translate(-9 0) scale(.66)">
          <GraceGroup notes={[{ x: -3.6, y: 0, drum: 'snare' }]} drag={strokeOf(hit) === 'drag'} />
        </g>
      )}
      {id === 'buzz' && <path d={symbols.buzz} transform="translate(5.4 -10) scale(.8)" />}
      {id === 'half-open' && <path d={symbols.half} transform="translate(-6 -12) scale(.8)" />}
      {id === 'bark' && <path d={symbols.closed} transform="translate(-6 -11) scale(.7)" />}
      {id === 'choke' && <path d={symbols.labelchoke} transform="translate(-1 -12) scale(.56)" />}
      <path
        d={symbols[id === 'ghost' ? KIT.snare.head : headOf(hit)]}
        transform={id === 'ghost' ? 'scale(.72)' : 'scale(.9)'}
      />
    </svg>
  );
}

const isTuplet = (n: number, span: number) =>
  span === 72 ? n === 2 || n === 4 : n === 3 || n === 5 || n === 6 || n === 7;

/** A beamed pair with one beam per flag, or a numeral for a tuplet. */
function BeamedPair({ beams }: { beams: number }) {
  const scale = beams > 1 ? 0.72 : 0.76;
  return (
    <svg width="21" height="18" viewBox="-8 -24 30 32" fill="currentColor" aria-hidden="true">
      <line x1="4.2" y1="0" x2="4.2" y2="-20" stroke="currentColor" strokeWidth="1.5" />
      <line x1="15.2" y1="0" x2="15.2" y2="-20" stroke="currentColor" strokeWidth="1.5" />
      {Array.from({ length: beams }, (_, i) => (
        <line
          key={i}
          x1="3.45"
          y1={-19.6 + i * 4.4}
          x2="15.95"
          y2={-19.6 + i * 4.4}
          stroke="currentColor"
          strokeWidth={beams > 2 ? 2.4 : 2.8}
        />
      ))}
      <path d={symbols.black} transform={`scale(${scale})`} />
      <path d={symbols.black} transform={`translate(11 0) scale(${scale})`} />
    </svg>
  );
}

/** A glyph for an n-step grid over `span` ticks. */
export function RhythmGlyph({ division, span }: { division: number; span: number }) {
  if (isTuplet(division, span)) {
    return (
      <svg width="14" height="16" viewBox="-8 -17 16 19" fill="currentColor" aria-hidden="true">
        <path d={symbols[`t${division}` as 't3']} />
      </svg>
    );
  }
  const step = span / division;
  if (division === 1) {
    return (
      <svg width="16" height="18" viewBox="-8 -24 20 32" fill="currentColor" aria-hidden="true">
        <line x1="4.8" y1="0" x2="4.8" y2="-20" stroke="currentColor" strokeWidth="1.6" />
        {step === 24 && <path d={symbols.up8} transform="translate(4.25 -20) scale(.7)" />}
        <path d={symbols.black} transform="scale(.82)" />
      </svg>
    );
  }
  return <BeamedPair beams={step === 24 ? 1 : step === 12 ? 2 : 3} />;
}

/** Shows whether the beat is split into eighths: one box, or two apart. */
export function SplitGlyph({ split }: { split: boolean }) {
  const box = { stroke: 'currentColor', strokeWidth: 1.5, y: 2.5, height: 10, rx: 1.6 };
  return (
    <svg width="17" height="15" viewBox="0 0 17 15" fill="none" aria-hidden="true">
      {split ? (
        <>
          <rect {...box} x="0.75" width="6.6" />
          <rect {...box} x="9.65" width="6.6" />
          <path d="M8.5 0.4v1.4M8.5 13.2v1.4" stroke="currentColor" strokeWidth="1.3" />
        </>
      ) : (
        <>
          <rect {...box} x="0.75" width="15.5" rx="2.2" />
          <path d="M8.5 0.5v14" stroke="currentColor" strokeWidth="1.3" strokeDasharray="1.8 1.6" />
        </>
      )}
    </svg>
  );
}

/** An H-bar icon for multi-bar rests, matching the score's proportions. */
export function RestBarIcon({ width = 18, height = 14 }: { width?: number; height?: number }) {
  return (
    <svg width={width} height={height} viewBox="0 0 22 14" fill="currentColor" aria-hidden="true">
      <rect x="2" y="2" width="2" height="10" />
      <rect x="18" y="2" width="2" height="10" />
      <rect x="3" y="5" width="16" height="4" />
    </svg>
  );
}

/** A hairpin in the score's proportions. */
export function Hairpin({ opens }: { opens: boolean }) {
  return (
    <svg width="22" height="12" viewBox="0 0 22 12" fill="none" aria-hidden="true">
      <path
        d={opens ? 'M21 1L1 6L21 11' : 'M1 1L21 6L1 11'}
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
