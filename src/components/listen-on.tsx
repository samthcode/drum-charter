'use client';

import { useId, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { Check, Drum, Play, Video } from 'lucide-react';
import {
  LISTEN_EXTRA_NAMES,
  LISTEN_PROVIDER_NAMES,
  isMobileUserAgent,
  listenExtraLink,
  listenLink,
  listenOrder,
  withListenDefault,
  type ListenExtra,
  type ListenProvider,
} from '@/lib/listen';
import type { Song } from '@/lib/model';
import { CoverPreviewModal } from './cover-preview';
import { CoverWash } from './cover-wash';
import { usePreferences } from './preferences';
import { SongArt } from './song-art';
import { PillSheet, type PillSheetHandle } from './ui';
import { useHoldPress } from './use-hold-press';

const subscribeNever = () => () => {};

/** Whether this is a phone browser, for the services whose search links differ there. */
function useMobileBrowser() {
  return useSyncExternalStore(
    subscribeNever,
    () => isMobileUserAgent(navigator.userAgent),
    () => false,
  );
}

/** A service's coloured mark; colours live in chrome.css by `data-listen-provider`. */
export function ProviderMark({ provider }: { provider: ListenProvider }) {
  return <span className="listen-mark" data-listen-provider={provider} aria-hidden="true" />;
}

/**
 * The header cover art as a launcher: a tap (or Enter) opens the song in the preferred service;
 * pressing and holding (or right-click / the context-menu key) opens the Listen on sheet with
 * every service. A small badge in the default service's colour marks the cover as playable.
 */
export function ListenCover({
  song,
  bpm,
  meter,
}: {
  song: Song;
  bpm?: number | null;
  meter?: string;
}) {
  const { prefs } = usePreferences();
  const [sheetOpen, setSheetOpen] = useState(false);
  const hintId = useId();
  const mobile = useMobileBrowser();
  const preferred = listenLink(song, prefs.listenProvider, { mobile });
  const name = LISTEN_PROVIDER_NAMES[prefs.listenProvider];
  const { pressing, handlers } = useHoldPress({
    onTrigger: () => setSheetOpen(true),
  });

  return (
    <>
      <a
        className="listen-cover"
        href={preferred.url}
        target="_blank"
        rel="noopener noreferrer"
        draggable={false}
        aria-label={`Listen on ${name}`}
        aria-describedby={hintId}
        title={`Listen on ${name} · hold for other services`}
        data-pressing={pressing || undefined}
        {...handlers}
      >
        {/* The face sinks during a hold while the link keeps its full hit area. */}
        <span className="listen-cover-face">
          <SongArt song={song} big />
          <span
            className="listen-cover-badge"
            data-listen-provider={prefs.listenProvider}
            aria-hidden="true"
          >
            <Play size={9} fill="currentColor" strokeWidth={0} />
          </span>
        </span>
      </a>
      {/* Outside the link, so its name stays exactly the visible "Listen on …" label. */}
      <span id={hintId} className="sr-only">
        Opens in a new tab. Press and hold, or open the context menu, for other services.
      </span>
      {sheetOpen && (
        <ListenSheet song={song} bpm={bpm} meter={meter} onClose={() => setSheetOpen(false)} />
      )}
    </>
  );
}

/** Each drum video search's icon, in the sheet and in Settings. */
export const LISTEN_EXTRA_ICONS: Record<ListenExtra, typeof Drum> = {
  'drum-covers': Drum,
  'drum-cams': Video,
};

/**
 * The services chosen in Settings (the default first, marked), then any drum video searches as
 * quieter secondary links. With "Set as default" on, the service tapped becomes the cover's new
 * default as it opens.
 */
export function ListenSheet({
  song,
  bpm,
  meter,
  onClose,
}: {
  song: Song;
  bpm?: number | null;
  meter?: string;
  onClose: () => void;
}) {
  const { prefs, updatePrefs } = usePreferences();
  const [remember, setRemember] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const sheetRef = useRef<PillSheetHandle>(null);
  const artButtonRef = useRef<HTMLButtonElement>(null);
  const mobile = useMobileBrowser();
  const artist = song.artist.trim();
  const album = song.album.trim();
  const extras: ListenExtra[] = [
    ...(prefs.listenDrumCovers ? (['drum-covers'] as const) : []),
    ...(prefs.listenDrumCams ? (['drum-cams'] as const) : []),
  ];

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title="Listen on"
        hideTitle
        className="listen-sheet"
        onClose={onClose}
        initialFocus=".listen-sheet-item[data-default]"
        actions={
          <button
            type="button"
            className="listen-sheet-remember"
            aria-pressed={remember}
            onClick={() => setRemember((value) => !value)}
          >
            <span className="listen-sheet-check" aria-hidden="true">
              {remember && <Check size={12} strokeWidth={3} />}
            </span>
            <span>Set as default</span>
          </button>
        }
      >
        <div className="listen-sheet-head">
          <CoverWash songs={[song]} />
          <button
            ref={artButtonRef}
            type="button"
            tabIndex={-1}
            className="listen-sheet-art-button"
            data-preview-open={previewOpen || undefined}
            aria-label={`View ${song.title} cover art`}
            onClick={() => setPreviewOpen(true)}
          >
            <SongArt song={song} cover eager className="listen-sheet-art" />
          </button>
          <p className="listen-sheet-eyebrow" aria-hidden="true">
            Listen on
          </p>
          <p className="listen-sheet-title">{song.title}</p>
          {artist && <p className="listen-sheet-artist">{artist}</p>}
          {album && <p className="listen-sheet-album">{album}</p>}
        </div>
        <div className="pill-sheet-list">
          {listenOrder(prefs).map((provider) => {
            const link = listenLink(song, provider, { mobile });
            const isDefault = provider === prefs.listenProvider;
            return (
              <a
                key={provider}
                className="pill-sheet-item listen-sheet-item"
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                data-default={isDefault || undefined}
                onClick={() => {
                  if (remember) updatePrefs((current) => withListenDefault(current, provider));
                  sheetRef.current?.close();
                }}
              >
                <ProviderMark provider={provider} />
                <span className="listen-sheet-name">{LISTEN_PROVIDER_NAMES[provider]}</span>
                <span className="pill-sheet-item-value">
                  {isDefault ? (
                    <>
                      <Check size={13} aria-hidden="true" /> Default
                    </>
                  ) : link.exact ? (
                    'Track'
                  ) : (
                    'Search'
                  )}
                </span>
              </a>
            );
          })}
        </div>
        {extras.length > 0 && (
          <div className="listen-sheet-extras">
            {extras.map((extra) => {
              const Icon = LISTEN_EXTRA_ICONS[extra];
              return (
                <a
                  key={extra}
                  className="listen-sheet-extra"
                  href={listenExtraLink(song, extra)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => sheetRef.current?.close()}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{LISTEN_EXTRA_NAMES[extra]}</span>
                </a>
              );
            })}
          </div>
        )}
      </PillSheet>
      {previewOpen && (
        <CoverPreviewModal
          song={song}
          bpm={bpm}
          meter={meter}
          getOriginRect={() => artButtonRef.current?.getBoundingClientRect() ?? null}
          onClose={() => {
            flushSync(() => setPreviewOpen(false));
            // Keep keyboard focus inside the Listen on sheet without showing a ring on the cover.
            artButtonRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
