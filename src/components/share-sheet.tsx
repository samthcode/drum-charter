'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Share } from 'lucide-react';
import { downloadLibraryBackup, downloadProjectBackup } from '@/lib/backup';
import { scoreName, type DrumSheet } from '@/lib/drums';
import { pluralize } from '@/lib/format';
import { fileSlug } from '@/lib/library-store';
import { emptyLibrary, type Library } from '@/lib/model-core';
import type { Sharing } from '@/lib/share/codec';
import {
  makeShareLink,
  shareChart,
  shareLyrics,
  shareSetlist,
  shareSummary,
  shareTitle,
  type ShareLink,
  type ShareLyrics,
} from '@/lib/share/link';
import { qrCode, qrPath, QR_QUIET } from '@/lib/share/qr';
import { useLyricNotice } from './lyric-notice';
import { PillChoiceStrip, PillHeroButton } from './pill-dock';
import { PillSheet } from './ui';
import { useBackupCheck } from './use-backup-check';
import { useWorkspace } from './workspace';
import styles from './share-sheet.module.css';

export type ShareTarget =
  | { kind: 'chart'; id: string }
  | { kind: 'setlist'; id: string }
  | { kind: 'score'; sheet: DrumSheet };

type Subject = {
  item: Sharing;
  summary: string;
  backup: () => string | null;
  /** What the backup is called once it is down. */
  backedUp: string;
};

function subjectOf(library: Library, target: ShareTarget): Subject | null {
  if (target.kind === 'score') {
    const { sheet } = target;
    const item: Sharing = { kind: 'score', sheet };
    return {
      item,
      summary: shareSummary(item),
      backup: () =>
        downloadLibraryBackup(
          { ...emptyLibrary(), sheetMusic: [sheet] },
          `${fileSlug(scoreName(sheet))}-score`,
        ),
      backedUp: 'Score backup downloaded',
    };
  }
  if (target.kind === 'setlist') {
    const setlist = library.setlists.find(({ id }) => id === target.id);
    if (!setlist) return null;
    const item = shareSetlist(library, setlist);
    return {
      item,
      summary: shareSummary(item),
      backup: () => downloadProjectBackup(library, setlist.name, { setlistId: setlist.id }),
      backedUp: 'Setlist backup downloaded',
    };
  }
  const chart = library.charts.find(({ id }) => id === target.id);
  const song = library.songs.find(({ id }) => id === chart?.songId);
  if (!chart || !song) return null;
  const { item, arrangement } = shareChart(library, chart, song);
  return {
    item,
    summary: shareSummary(item, arrangement),
    backup: () => downloadProjectBackup(library, song.title, { chartIds: [chart.id] }),
    backedUp: 'Project backup downloaded',
  };
}

const LYRICS_LABEL = { matched: 'Match lyrics', typed: 'Include lyrics', mixed: 'With lyrics' };
const LYRICS_NOTE = {
  matched: 'The words stay out of the link, and are found on LRCLIB when it opens.',
  typed: 'The lyrics you typed travel inside the link.',
  mixed: 'Lyrics you typed travel inside the link. The rest are found on LRCLIB when it opens.',
};

function lyricsNote({ kind, cues }: ShareLyrics, included: boolean): string {
  if (included && kind !== 'none') return LYRICS_NOTE[kind];
  if (kind !== 'none' && cues.length)
    return cues.length === 1
      ? '1 cue written on a lyric line stays behind too.'
      : `${cues.length} cues written on lyric lines stay behind too.`;
  return kind === 'none' ? '' : 'Everything but the lyrics goes in the link.';
}

/** With the lyrics and without them. Both are made up front, so that either is there on a tap. */
type Links = { with: ShareLink; without: ShareLink };
const FAILED = 'failed';

/** Share a chart, a score or a setlist as a link that holds all of it, and as a QR code. */
export function ShareSheet({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const { library } = useWorkspace();
  // As it was when the sheet opened: another tab must not change a code while it is scanned.
  const [subject] = useState(() => subjectOf(library, target));
  if (!subject) return null;
  return <Sheet subject={subject} onClose={onClose} />;
}

function Sheet({ subject, onClose }: { subject: Subject; onClose: () => void }) {
  const { item, summary } = subject;
  const title = shareTitle(item);
  const lyrics = useMemo(() => shareLyrics(item), [item]);
  const hasLyrics = lyrics.kind !== 'none';
  const [links, setLinks] = useState<Links | typeof FAILED | null>(null);
  const [withLyrics, setWithLyrics] = useState(hasLyrics);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { reportBackup, outcome } = useBackupCheck();

  useEffect(() => {
    let gone = false;
    const { origin } = window.location;
    const make = async () => {
      const without = await makeShareLink(item, { origin, lyrics: false });
      return {
        with: hasLyrics ? await makeShareLink(item, { origin, lyrics: true }) : without,
        without,
      };
    };
    make().then(
      (made) => !gone && setLinks(made),
      () => !gone && setLinks(FAILED),
    );
    return () => {
      gone = true;
    };
  }, [item, hasLyrics]);
  useEffect(() => () => clearTimeout(resting.current), []);

  const notice = useLyricNotice({
    mode: 'share',
    lyrics: { included: withLyrics, omittable: lyrics.omittable },
  });

  const made = links === FAILED ? null : links;
  const link = made && (withLyrics ? made.with : made.without);
  const size = links === FAILED ? 'none' : (link?.size ?? 'qr');
  const url = link && link.size !== 'none' ? link.url : null;
  const code = useMemo(() => (url && size === 'qr' ? qrCode(url) : null), [url, size]);
  // Taking the lyrics out can bring a link back within reach.
  const choosable =
    hasLyrics && lyrics.omittable && links !== FAILED && made?.without.size !== 'none';
  const canShare = typeof navigator.share === 'function';

  function chooseLyrics(next: boolean) {
    setWithLyrics(next);
    setCopied(null);
  }

  /** Runs from the tap itself, and hands over the link without lyrics when the notice asks to. */
  function hand(over: (url: string) => void) {
    if (!made) return;
    notice.gate((omit) => {
      if (omit) chooseLyrics(false);
      const chosen = omit ? made.without : link;
      if (chosen && chosen.size !== 'none') over(chosen.url);
    });
  }
  const copy = () =>
    hand((address) => {
      clearTimeout(resting.current);
      const say = (result: 'yes' | 'failed') => {
        setCopied(result);
        if (result === 'yes') resting.current = setTimeout(() => setCopied(null), 2400);
      };
      if (!navigator.clipboard) return say('failed');
      navigator.clipboard.writeText(address).then(
        () => say('yes'),
        () => say('failed'),
      );
    });
  const share = () =>
    hand((address) => {
      navigator.share({ title, url: address }).catch((error: unknown) => {
        // Closing the phone's own sheet is a choice, not a failure.
        if ((error as { name?: string })?.name !== 'AbortError') setCopied('failed');
      });
    });

  const note = lyricsNote(lyrics, withLyrics);
  return (
    <>
      <PillSheet
        open={!notice.open}
        title={`Share ${title}`}
        subtitle={summary}
        onClose={onClose}
        initialFocus="[data-share-primary]"
        morphKey={`${size}${choosable}${copied === 'failed'}`}
        pageKey="share"
        actions={
          size === 'none' ? (
            <PillHeroButton
              data-share-primary=""
              onClick={() => void reportBackup(subject.backup(), subject.backedUp)}
            >
              <Download size={15} aria-hidden="true" />
              Download backup
            </PillHeroButton>
          ) : (
            <>
              {canShare && (
                <PillHeroButton
                  kind="secondary"
                  iconOnly
                  aria-label="Share link"
                  title="Share link"
                  disabled={!url}
                  onClick={share}
                >
                  <Share size={16} aria-hidden="true" />
                </PillHeroButton>
              )}
              <PillHeroButton data-share-primary="" disabled={!url} onClick={copy}>
                {copied === 'yes' ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
                {copied === 'yes' ? 'Copied' : 'Copy link'}
              </PillHeroButton>
            </>
          )
        }
      >
        <div className={styles.body} data-size={size} data-alone={!hasLyrics || undefined}>
          {size === 'qr' && (
            <figure className={styles.stage}>
              <div className={styles.plate} aria-busy={!code}>
                {code && (
                  <svg
                    role="img"
                    aria-label={`QR code for ${title}`}
                    viewBox={`0 0 ${code.size + QR_QUIET * 2} ${code.size + QR_QUIET * 2}`}
                    shapeRendering="crispEdges"
                  >
                    <path d={qrPath(code)} />
                  </svg>
                )}
              </div>
              <figcaption>Point a camera to open read-only</figcaption>
            </figure>
          )}
          <div className={styles.words}>
            {size === 'link' && (
              <p className={styles.quiet}>Too large for a QR code, but ready to send as a link.</p>
            )}
            {size === 'none' && (
              <p className={styles.warning}>
                {links === FAILED
                  ? 'This can’t be sent as a link. Download a backup file to send it instead.'
                  : choosable
                    ? 'Too large for a share link with lyrics. Choose Chart only, or download a backup file to send it all.'
                    : 'Too large for a share link. Download a backup file to send it instead.'}
              </p>
            )}
            {choosable && (
              <div className="entry-view-strip">
                <PillChoiceStrip
                  ariaLabel="Lyrics"
                  value={withLyrics ? 'with' : 'without'}
                  showCheck={false}
                  options={[
                    {
                      value: 'with',
                      label: LYRICS_LABEL[lyrics.kind as keyof typeof LYRICS_LABEL],
                    },
                    { value: 'without', label: 'Chart only' },
                  ]}
                  onSelect={(value) => chooseLyrics(value === 'with')}
                />
              </div>
            )}
            {size !== 'none' && note && <p className={styles.quiet}>{note}</p>}
            {size !== 'none' && lyrics.withheldLines > 0 && (withLyrics || !hasLyrics) && (
              <p className={styles.quiet}>
                {pluralize(lyrics.withheldLines, 'lyric line')} can’t be sent, as the words may be
                LRCLIB’s.
              </p>
            )}
            {copied === 'failed' && url && (
              <label className={styles.address}>
                Couldn’t copy it for you. Copy it from here:
                <input readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
              </label>
            )}
            {size === 'none' && outcome}
            <p className="sr-only" role="status">
              {copied === 'yes' ? 'Link copied' : ''}
            </p>
          </div>
        </div>
      </PillSheet>
      {notice.sheet}
    </>
  );
}
