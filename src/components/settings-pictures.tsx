import type { Preferences } from '@/lib/preferences-core';
import { symbols } from './music-symbols';

/* Small pictures of what a choice does. Colours follow the sheet's role and cue tones. */

export function ViewWireframe({ kind }: { kind: Preferences['defaultView'] }) {
  if (kind === 'smart') {
    return (
      <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
        <line
          x1="12"
          y1="6"
          x2="12"
          y2="36"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="1.2"
        />
        <circle cx="12" cy="12" r="2.2" fill="#a9c5b8" />
        <circle cx="12" cy="22" r="3" fill="none" stroke="#b997e8" strokeWidth="1.4" />
        <circle cx="12" cy="22" r="1.2" fill="#b997e8" />
        <rect
          x="18"
          y="10"
          width="16"
          height="3.5"
          rx="1.5"
          fill="currentColor"
          fillOpacity="0.65"
        />
        <rect x="18" y="20" width="18" height="3.5" rx="1.5" fill="#b997e8" fillOpacity="0.85" />
        <line
          x1="41"
          y1="7"
          x2="41"
          y2="35"
          stroke="currentColor"
          strokeOpacity="0.18"
          strokeDasharray="2 2"
        />
        <rect x="45" y="11" width="12" height="2.4" rx="1" fill="currentColor" fillOpacity="0.55" />
        <rect x="45" y="16" width="10" height="2.4" rx="1" fill="currentColor" fillOpacity="0.35" />
        <rect x="45" y="23" width="13" height="2.4" rx="1" fill="#b997e8" fillOpacity="0.7" />
        <rect x="45" y="28" width="9" height="2.4" rx="1" fill="currentColor" fillOpacity="0.35" />
      </svg>
    );
  }
  if (kind === 'chart') {
    return (
      <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
        <line
          x1="13"
          y1="6"
          x2="13"
          y2="36"
          stroke="currentColor"
          strokeOpacity="0.38"
          strokeWidth="1.2"
        />
        <circle cx="13" cy="11" r="2.2" fill="#a9c5b8" />
        <rect x="20" y="9" width="15" height="3.5" rx="1.5" fill="currentColor" fillOpacity="0.7" />
        <rect x="40" y="9" width="14" height="3.5" rx="1.5" fill="currentColor" fillOpacity="0.3" />
        <circle cx="13" cy="21" r="3.2" fill="none" stroke="#b997e8" strokeWidth="1.4" />
        <circle cx="13" cy="21" r="1.2" fill="#b997e8" />
        <rect x="20" y="19" width="34" height="4" rx="2" fill="#b997e8" fillOpacity="0.28" />
        <rect x="20" y="19.4" width="16" height="3.2" rx="1.5" fill="#b997e8" />
        <rect
          x="10.8"
          y="29"
          width="4.4"
          height="4.4"
          rx="0.8"
          transform="rotate(45 13 31.2)"
          fill="#ec8da6"
        />
        <rect x="20" y="29.5" width="26" height="3.2" rx="1.5" fill="#ec8da6" fillOpacity="0.7" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
      <rect x="10" y="8" width="18" height="3" rx="1.5" fill="#b997e8" fillOpacity="0.85" />
      <rect x="10" y="14" width="42" height="2.6" rx="1.2" fill="currentColor" fillOpacity="0.65" />
      <rect
        x="10"
        y="19.5"
        width="36"
        height="2.6"
        rx="1.2"
        fill="currentColor"
        fillOpacity="0.45"
      />
      <rect
        x="10"
        y="26.5"
        width="44"
        height="2.6"
        rx="1.2"
        fill="currentColor"
        fillOpacity="0.65"
      />
      <rect x="10" y="32" width="31" height="2.6" rx="1.2" fill="currentColor" fillOpacity="0.4" />
    </svg>
  );
}

export function ClickSoundPictogram({ kind }: { kind: Preferences['clickSound'] }) {
  if (kind === 'woodblock') {
    return (
      <svg viewBox="0 0 40 28" className="settings-art-svg" aria-hidden="true">
        <rect
          x="6"
          y="7"
          width="28"
          height="14"
          rx="4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <line
          x1="11"
          y1="14"
          x2="29"
          y2="14"
          stroke="#f2cd84"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (kind === 'rim') {
    return (
      <svg viewBox="0 0 40 28" className="settings-art-svg" aria-hidden="true">
        <ellipse
          cx="20"
          cy="16"
          rx="13"
          ry="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <path d="M12 6l12 8" stroke="#b997e8" strokeWidth="2" strokeLinecap="round" />
        <circle cx="25" cy="14.5" r="2" fill="#b997e8" />
      </svg>
    );
  }
  if (kind === 'beep') {
    return (
      <svg viewBox="0 0 40 28" className="settings-art-svg" aria-hidden="true">
        <path
          d="M5 18h6V8h8v12h8V10h8"
          fill="none"
          stroke="#a9c5b8"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 40 28" className="settings-art-svg" aria-hidden="true">
      <rect
        x="6"
        y="5"
        width="28"
        height="18"
        rx="5"
        fill="none"
        stroke="#b997e8"
        strokeWidth="1.8"
        strokeDasharray="4 2.5"
      />
      <circle cx="20" cy="14" r="3.5" fill="#b997e8" />
    </svg>
  );
}

export function HomeOrderDiagram({ kind }: { kind: Preferences['homeOrder'] }) {
  if (kind === 'songs-first') {
    return (
      <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
        <rect x="8" y="6" width="48" height="7" rx="3" fill="currentColor" fillOpacity="0.28" />
        <rect x="8" y="15" width="48" height="7" rx="3" fill="currentColor" fillOpacity="0.2" />
        <rect x="8" y="27" width="22" height="9" rx="3" fill="#b997e8" fillOpacity="0.4" />
        <rect x="34" y="27" width="22" height="9" rx="3" fill="#b997e8" fillOpacity="0.22" />
      </svg>
    );
  }
  if (kind === 'setlists-first') {
    return (
      <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
        <rect x="8" y="6" width="22" height="11" rx="3" fill="#b997e8" fillOpacity="0.48" />
        <rect x="34" y="6" width="22" height="11" rx="3" fill="#b997e8" fillOpacity="0.26" />
        <rect x="8" y="22" width="48" height="6" rx="2.5" fill="currentColor" fillOpacity="0.26" />
        <rect x="8" y="30" width="48" height="6" rx="2.5" fill="currentColor" fillOpacity="0.18" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
      <rect
        x="8"
        y="5"
        width="48"
        height="14"
        rx="4"
        fill="#b997e8"
        fillOpacity="0.25"
        stroke="#b997e8"
        strokeWidth="1.2"
      />
      <rect x="13" y="9" width="20" height="3" rx="1.2" fill="#b997e8" />
      <rect x="39" y="9" width="12" height="6" rx="3" fill="#f4f4f6" fillOpacity="0.85" />
      <rect x="8" y="24" width="48" height="5.5" rx="2" fill="currentColor" fillOpacity="0.22" />
      <rect x="8" y="31.5" width="48" height="5.5" rx="2" fill="currentColor" fillOpacity="0.15" />
    </svg>
  );
}

/** Chorus, bridge and cue tones for each palette, as the timeline paints them. */
const PALETTE_TONES: Record<Preferences['highlightPalette'], readonly string[]> = {
  orchid: ['#b997e8', '#d6c29b', '#ec8da6'],
  highvis: ['#38bdf8', '#fbbf24', '#fb7185'],
  minimal: ['#f4f4f6', '#d4d4dc', '#e4e4ea'],
};

export function PaletteSwatch({ kind }: { kind: Preferences['highlightPalette'] }) {
  const [chorus, bridge, cue] = PALETTE_TONES[kind];
  return (
    <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
      <line x1="12" y1="6" x2="12" y2="36" stroke="currentColor" strokeOpacity="0.3" />
      <circle cx="12" cy="11" r="3.2" fill="none" stroke={chorus} strokeWidth="1.4" />
      <circle cx="12" cy="11" r="1.3" fill={chorus} />
      <rect x="19" y="9" width="22" height="4" rx="2" fill={chorus} />
      <circle cx="12" cy="21" r="2.2" fill={bridge} />
      <rect x="19" y="19" width="16" height="4" rx="2" fill={bridge} />
      <rect
        x="10"
        y="29"
        width="4.2"
        height="4.2"
        rx="0.8"
        transform="rotate(45 12.1 31.1)"
        fill={cue}
      />
      <rect x="19" y="29" width="26" height="4" rx="2" fill={cue} fillOpacity="0.8" />
    </svg>
  );
}

export function NewSongPicture({ kind }: { kind: Preferences['newChartFlow'] }) {
  if (kind === 'search') {
    return (
      <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
        <rect
          x="8"
          y="6"
          width="48"
          height="9"
          rx="4.5"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.5"
        />
        <circle cx="15" cy="10.5" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <rect x="8" y="20" width="7" height="7" rx="1.5" fill="#b997e8" fillOpacity="0.6" />
        <rect
          x="18"
          y="21"
          width="22"
          height="2.4"
          rx="1.2"
          fill="currentColor"
          fillOpacity="0.7"
        />
        <rect x="18" y="24.6" width="14" height="2" rx="1" fill="currentColor" fillOpacity="0.35" />
        <rect x="8" y="30" width="7" height="7" rx="1.5" fill="#a9c5b8" fillOpacity="0.6" />
        <rect
          x="18"
          y="31"
          width="26"
          height="2.4"
          rx="1.2"
          fill="currentColor"
          fillOpacity="0.7"
        />
        <rect x="18" y="34.6" width="12" height="2" rx="1" fill="currentColor" fillOpacity="0.35" />
      </svg>
    );
  }
  if (kind === 'blank') {
    return (
      <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
        <line
          x1="14"
          y1="6"
          x2="14"
          y2="36"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeDasharray="2 2.5"
        />
        <circle
          cx="14"
          cy="21"
          r="5"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.7"
          strokeWidth="1.3"
        />
        <path
          d="M14 18.6v4.8M11.6 21h4.8"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <rect
          x="24"
          y="19.5"
          width="26"
          height="3"
          rx="1.5"
          fill="currentColor"
          fillOpacity="0.25"
        />
      </svg>
    );
  }
  if (kind === 'quick') {
    return (
      <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
        <text x="9" y="13" fontSize="6.5" fontFamily="ui-monospace, monospace" fill="#a9c5b8">
          verse 8
        </text>
        <text x="9" y="22" fontSize="6.5" fontFamily="ui-monospace, monospace" fill="#b997e8">
          chorus 8
        </text>
        <text
          x="9"
          y="31"
          fontSize="6.5"
          fontFamily="ui-monospace, monospace"
          fill="currentColor"
          fillOpacity="0.7"
        >
          bridge 4
        </text>
        <rect x="44" y="26" width="1.4" height="7" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 64 42" className="settings-art-svg" aria-hidden="true">
      <rect x="10" y="9" width="40" height="2.6" rx="1.2" fill="currentColor" fillOpacity="0.65" />
      <rect
        x="10"
        y="14.5"
        width="33"
        height="2.6"
        rx="1.2"
        fill="currentColor"
        fillOpacity="0.45"
      />
      <rect x="10" y="23" width="42" height="2.6" rx="1.2" fill="currentColor" fillOpacity="0.65" />
      <rect
        x="10"
        y="28.5"
        width="28"
        height="2.6"
        rx="1.2"
        fill="currentColor"
        fillOpacity="0.45"
      />
    </svg>
  );
}

/** A backbeat under the hi-hat, with the snare hit written each way. */
export function CrossStickPicture({ kind }: { kind: Preferences['crossStick'] }) {
  const notes = [16, 40, 64, 88];
  return (
    <svg viewBox="0 -32 104 80" className="settings-art-svg" fill="currentColor" aria-hidden="true">
      {[0, 10, 20, 30, 40].map((y) => (
        <rect key={y} y={y - 0.5} width="104" height="1" opacity="0.45" />
      ))}
      {notes.map((x, i) => (
        <g key={x}>
          <path d={symbols.cross} transform={`translate(${x} -5)`} />
          {i % 2 === 1 && (
            <path
              d={symbols[kind === 'circled' ? 'open' : 'cross']}
              transform={`translate(${x} 15)`}
            />
          )}
          <rect x={x + 4.9} y="-28" width="1.2" height={i % 2 ? 40 : 20} />
        </g>
      ))}
      {[notes[0], notes[2]].map((x) => (
        <rect key={x} x={x + 4.9} y="-28" width="25.2" height="5" />
      ))}
    </svg>
  );
}
