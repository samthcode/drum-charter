'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Share } from 'lucide-react';
import { downloadLibraryBackup, downloadProjectBackup } from '@/lib/backup';
import { scoreName, type DrumSheet } from '@/lib/drums';
import { pluralize } from '@/lib/format';
import { fileSlug } from '@/lib/library-store';
import { emptyLibrary, type Library } from '@/lib/model-core';
import { prefersReducedMotion } from '@/lib/motion';
import { readAudio } from '@/lib/reference-media/media-store';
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
import { qrCode, qrPath, QR_QUIET, type QrCode } from '@/lib/share/qr';
import { useLyricNotice } from './lyric-notice';
import { PillActionGroup, PillChoiceStrip, PillHeroButton } from './pill-dock';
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
  matched: 'Lyrics are looked up online when opened.',
  typed: 'Your lyrics are included in the link.',
  mixed: 'Typed lyrics are sent. Others load online.',
};
const MEDIA_NOTE = 'Audio and YouTube links aren’t shared.';

function lyricsNote({ kind, cues }: ShareLyrics, included: boolean): string {
  if (kind === 'none') return '';
  if (included) return LYRICS_NOTE[kind];
  return cues.length
    ? `Lyrics and their ${cues.length === 1 ? 'cue' : `${cues.length} cues`} are left out.`
    : 'Lyrics are left out.';
}

/** Whether any song in it has a YouTube link or an audio file, neither of which a link carries. */
function useHasMedia(item: Sharing): boolean {
  const songs = useMemo(
    () =>
      item.kind === 'score'
        ? []
        : item.kind === 'chart'
          ? [item.song]
          : item.entries.map(({ song }) => song),
    [item],
  );
  const linked = songs.some((song) => song.youtubeId);
  const [hasAudio, setHasAudio] = useState(false);
  useEffect(() => {
    if (linked) return;
    let gone = false;
    Promise.all(songs.map((song) => readAudio(song.id))).then(
      (files) => !gone && setHasAudio(files.some(Boolean)),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [songs, linked]);
  return linked || hasAudio;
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

/**
 * White plate that snaps the QR SVG to a whole number of device pixels per module, so dense
 * codes render crisp edges without alternating 2px/3px bars.
 */
function QrPlate({ code, title }: { code: QrCode | null; title: string }) {
  const plateRef = useRef<HTMLDivElement>(null);
  const [plateWidth, setPlateWidth] = useState(0);

  useEffect(() => {
    const el = plateRef.current;
    if (!el) return;
    const measure = () => setPlateWidth(el.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const units = code ? code.size + QR_QUIET * 2 : 0;
  let snapped: number | undefined;
  if (code && plateWidth > 0) {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const modulePx = Math.floor((plateWidth * dpr) / units);
    if (modulePx >= 1) snapped = (modulePx * units) / dpr;
  }

  return (
    <div ref={plateRef} className={styles.plate} aria-busy={!code}>
      {code && (
        <svg
          role="img"
          aria-label={`QR code for ${title}`}
          viewBox={`0 0 ${units} ${units}`}
          shapeRendering="crispEdges"
          style={snapped ? { width: `${snapped}px`, height: `${snapped}px` } : undefined}
        >
          <path d={qrPath(code)} />
        </svg>
      )}
    </div>
  );
}

function Sheet({ subject, onClose }: { subject: Subject; onClose: () => void }) {
  const { item, summary } = subject;
  const title = shareTitle(item);
  const lyrics = useMemo(() => shareLyrics(item), [item]);
  const hasLyrics = lyrics.kind !== 'none';
  const hasMedia = useHasMedia(item);
  const [links, setLinks] = useState<Links | typeof FAILED | null>(null);
  const [withLyrics, setWithLyrics] = useState(hasLyrics);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const [copyAttempt, setCopyAttempt] = useState(0);
  const copySeqRef = useRef(0);
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const addressRef = useRef<HTMLLabelElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { reportBackup, message: backupMessage } = useBackupCheck();
  // Keep the last backup confirmation visible so pressing Download backup again never collapses
  // the sheet; the screen-reader live region still clears and re-announces each press.
  const [keptBackup, setKeptBackup] = useState('');
  if (backupMessage && keptBackup !== backupMessage) setKeptBackup(backupMessage);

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
  // Keep the last QR code and URL mounted while their folds close smoothly.
  const [keptCode, setKeptCode] = useState<QrCode | null>(null);
  if (code && keptCode !== code) setKeptCode(code);
  const shownCode = code ?? keptCode;
  const [keptUrl, setKeptUrl] = useState<string | null>(null);
  if (url && keptUrl !== url) setKeptUrl(url);
  const shownUrl = url ?? keptUrl;
  // Taking the lyrics out can bring a link back within reach.
  const choosable =
    hasLyrics && lyrics.omittable && links !== FAILED && made?.without.size !== 'none';
  const canShare = typeof navigator.share === 'function';

  const banner =
    size === 'link'
      ? {
          kind: 'quiet' as const,
          text: 'Too large for a QR code, but ready to send as a link.',
        }
      : size === 'none'
        ? {
            kind: 'warning' as const,
            text:
              links === FAILED
                ? 'This can’t be sent as a link. Download a backup file to send it instead.'
                : choosable
                  ? 'Too large for a share link with lyrics. Choose Chart only, or download a backup file to send it all.'
                  : 'Too large for a share link. Download a backup file to send it instead.',
          }
        : null;
  const [keptBanner, setKeptBanner] = useState(banner);
  if (banner && (keptBanner?.text !== banner.text || keptBanner?.kind !== banner.kind))
    setKeptBanner(banner);
  const shownBanner = banner ?? keptBanner;

  function chooseLyrics(next: boolean) {
    copySeqRef.current += 1;
    clearTimeout(resting.current);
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
      const seq = ++copySeqRef.current;
      clearTimeout(resting.current);
      const say = (result: 'yes' | 'failed') => {
        if (copySeqRef.current !== seq) return;
        setCopied(result);
        if (result === 'failed') setCopyAttempt((n) => n + 1);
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
        if ((error as { name?: string })?.name !== 'AbortError') {
          setCopied('failed');
          setCopyAttempt((n) => n + 1);
        }
      });
    });

  const note = [lyricsNote(lyrics, withLyrics), hasMedia && MEDIA_NOTE].filter(Boolean).join(' ');
  const showQr = size === 'qr';
  const showWithheld = size !== 'none' && lyrics.withheldLines > 0 && (withLyrics || !hasLyrics);
  const showAddress = copied === 'failed' && Boolean(url);
  const showOutcome = size === 'none' && Boolean(keptBackup);
  const showNote = size !== 'none' && Boolean(note);
  const holdNoteSpace = choosable && Boolean(note);
  const outcomeInNoteSlot = holdNoteSpace;

  useEffect(() => {
    if (!showAddress) return;
    const behavior = prefersReducedMotion() ? 'instant' : 'smooth';
    const reveal = () => {
      addressRef.current?.scrollIntoView({ block: 'nearest', behavior });
    };
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
      reveal();
    });
    const settled = setTimeout(reveal, prefersReducedMotion() ? 0 : 340);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settled);
    };
  }, [showAddress, copyAttempt]);

  return (
    <>
      <PillSheet
        open={links !== null && !notice.open}
        className={styles.sheet}
        title={`Share ${title}`}
        subtitle={summary}
        onClose={onClose}
        initialFocus="[data-share-primary]"
        pageKey="share"
        actions={
          <PillActionGroup transitionKey={size === 'none' ? 'backup' : 'link'}>
            {size === 'none' ? (
              <PillHeroButton
                data-share-primary=""
                icon={<Download size={14} />}
                onClick={() => void reportBackup(subject.backup(), subject.backedUp)}
              >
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
                    <Share size={15} aria-hidden="true" />
                  </PillHeroButton>
                )}
                <PillHeroButton
                  data-share-primary=""
                  icon={<Copy size={14} />}
                  succeeded={copied === 'yes'}
                  successLabel="Copied"
                  disabled={!url}
                  onClick={copy}
                >
                  Copy link
                </PillHeroButton>
              </>
            )}
          </PillActionGroup>
        }
      >
        <div className={styles.body} data-size={size} data-alone={!hasLyrics || undefined}>
          <div
            className={styles.stageFold}
            data-away={!showQr || undefined}
            aria-hidden={!showQr || undefined}
          >
            <div className={styles.stageInner}>
              <figure className={styles.stage}>
                <QrPlate code={shownCode} title={title} />
                <figcaption className={styles.portraitCaption}>Scan to open read-only</figcaption>
              </figure>
            </div>
          </div>
          <div className={styles.words}>
            <div
              className={styles.captionFold}
              data-away={!showQr || undefined}
              aria-hidden={!showQr || undefined}
            >
              <div>
                <p className={styles.landscapeCaption}>Scan to open read-only</p>
              </div>
            </div>
            <div
              className={styles.bannerFold}
              data-away={!banner || undefined}
              aria-hidden={!banner || undefined}
            >
              <div className={styles.bannerInner}>
                {shownBanner && (
                  <p className={shownBanner.kind === 'warning' ? styles.warning : styles.quiet}>
                    {shownBanner.text}
                  </p>
                )}
              </div>
            </div>
            {lyrics.withheldLines > 0 && (
              <div
                className={`${styles.rowFold} ${styles.withheldFold}`}
                data-away={!showWithheld || undefined}
                aria-hidden={!showWithheld || undefined}
              >
                <div>
                  <p className={`${styles.quiet} ${styles.withheldText}`}>
                    {pluralize(lyrics.withheldLines, 'lyric line')} can’t be sent, as the words may
                    be LRCLIB’s.
                  </p>
                </div>
              </div>
            )}
            {choosable && (
              <div className={`entry-view-strip ${styles.choiceRow}`}>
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
            <div
              className={styles.noteFold}
              data-away={(!showNote && !holdNoteSpace) || undefined}
              aria-hidden={(!showNote && !(outcomeInNoteSlot && showOutcome)) || undefined}
            >
              <div className={styles.noteSlot}>
                {note && (
                  <p
                    className={styles.quiet}
                    data-steady={choosable || undefined}
                    data-faded={!showNote || undefined}
                    aria-hidden={!showNote || undefined}
                  >
                    {note}
                  </p>
                )}
                {outcomeInNoteSlot && (
                  <div
                    className={styles.slotOutcome}
                    data-visible={showOutcome || undefined}
                    aria-hidden="true"
                  >
                    <div>
                      <div className={styles.outcomeGap}>
                        {keptBackup && <p className="callout">{keptBackup}</p>}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div
              className={`${styles.rowFold} ${styles.addressRow}`}
              data-away={!showAddress || undefined}
              aria-hidden={!showAddress || undefined}
            >
              <div>
                {shownUrl && (
                  <label ref={addressRef} className={styles.address}>
                    Couldn’t copy it for you. Copy it from here:
                    <input
                      ref={inputRef}
                      readOnly
                      tabIndex={showAddress ? undefined : -1}
                      value={shownUrl}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                  </label>
                )}
              </div>
            </div>
            {!outcomeInNoteSlot && (
              <div
                className={`${styles.rowFold} ${styles.outcomeRow}`}
                data-away={!showOutcome || undefined}
                aria-hidden="true"
              >
                <div>
                  <div className={styles.outcomeGap}>
                    {keptBackup && <p className="callout">{keptBackup}</p>}
                  </div>
                </div>
              </div>
            )}
            <div className="sr-only" role="status">
              {size === 'none' ? backupMessage : ''}
            </div>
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
