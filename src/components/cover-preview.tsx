'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  FIDGET_TAP_SLOP_PX,
  FIDGET_VELOCITY_WINDOW_MS,
  applyDrag,
  applyRelease,
  createFidgetState,
  foilLighting,
  isShowingBack,
  releaseVelocityFromSamples,
  stepFidget,
  triggerFlip,
  type DragSample,
  type FidgetState,
} from '@/lib/cover-fidget';
import type { Song } from '@/lib/model';
import { MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import { CoverWash } from './cover-wash';
import { SongArt } from './song-art';
import styles from './cover-preview.module.css';

const OPEN_MORPH_MS = 360;
const CLOSE_MORPH_MS = 280;
const CLOSE_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

function morphTransform(origin: DOMRect, target: DOMRect): string {
  const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
  const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
  const scale = target.width > 0 ? origin.width / target.width : 1;
  return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
}

/**
 * Full-screen album cover preview opened by tapping the cover art in the Listen on sheet
 * (R2·1 Endless Foil Sleeve). Portalled to `document.body` so header rules (e.g.
 * `.sheet-identity .song-art`) never reach it. Animates smoothly from and back to the sheet's
 * cover position while fading the backdrop, wash, metadata, and bottom bar.
 */
export function CoverPreviewModal({
  song,
  bpm,
  meter,
  getOriginRect,
  onClose,
}: {
  song: Song;
  bpm?: number | null;
  meter?: string;
  /** Returns the current bounding rect of the Listen on sheet's cover art for the FLIP morph. */
  getOriginRect?: () => DOMRect | null;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const washWrapRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const metaRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const foilFrontRef = useRef<HTMLDivElement>(null);
  const foilBackRef = useRef<HTMLDivElement>(null);
  const glareRef = useRef<HTMLDivElement>(null);
  const landingShadowRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);
  const closedRef = useRef(false);
  const activeAnimsRef = useRef<Animation[]>([]);
  const openRafRef = useRef<number | null>(null);
  const getOriginRectRef = useRef(getOriginRect);
  useEffect(() => {
    getOriginRectRef.current = getOriginRect;
  }, [getOriginRect]);

  const [reduced] = useState(prefersReducedMotion);
  const [morphing, setMorphing] = useState(!reduced);
  const [showingBack, setShowingBack] = useState(false);

  const stateRef = useRef<FidgetState>(createFidgetState());
  const rafRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    lastX: number;
    lastY: number;
    samples: DragSample[];
    totalMove: number;
    wasSpinning: boolean;
    carryVy: number;
  }>({
    active: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
    samples: [],
    totalMove: 0,
    wasSpinning: false,
    carryVy: 0,
  });
  const suppressBackdropClickRef = useRef(false);

  const artist = song.artist.trim();
  const album = song.album.trim();
  const effectiveBpm = bpm ?? song.bpm ?? null;
  const effectiveMeter = meter?.trim() ?? '';
  const hasFooter = effectiveBpm !== null || Boolean(effectiveMeter);

  const cancelAnims = useCallback(() => {
    if (openRafRef.current !== null) {
      cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
    for (const anim of activeAnimsRef.current) {
      try {
        anim.cancel();
      } catch {
        // Ignore already-finished animations.
      }
    }
    activeAnimsRef.current = [];
  }, []);

  const paint = useCallback((state: FidgetState) => {
    const cosY = Math.abs(Math.cos((state.ry * Math.PI) / 180));
    // Damp drawn pitch near edge-on spins (more strongly downward) so the near corner clears the title.
    const drawnRx = state.rx * (state.rx < 0 ? cosY ** 3 : 0.35 + 0.65 * cosY);
    const card = cardRef.current;
    if (card) {
      card.style.transform = `rotateX(${drawnRx.toFixed(2)}deg) rotateY(${state.ry.toFixed(2)}deg)`;
    }
    const { gx, gy, foilAngle, foilOpacity } = foilLighting(drawnRx, state.ry, state.vy);
    const gxStr = `${gx.toFixed(1)}%`;
    const gyStr = `${gy.toFixed(1)}%`;
    const angleStr = `${foilAngle.toFixed(1)}deg`;
    const opacityStr = foilOpacity.toFixed(2);
    for (const el of [foilFrontRef.current, foilBackRef.current]) {
      if (!el) continue;
      el.style.setProperty('--gx', gxStr);
      el.style.setProperty('--gy', gyStr);
      el.style.setProperty('--foil-a', angleStr);
      el.style.setProperty('--foil-o', opacityStr);
    }
    if (glareRef.current) {
      glareRef.current.style.setProperty('--gx', gxStr);
      glareRef.current.style.setProperty('--gy', gyStr);
    }
    const back = isShowingBack(state.ry);
    setShowingBack((prev) => (prev === back ? prev : back));
  }, []);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const ensureLoop = useCallback(() => {
    if (reduced || rafRef.current !== null) return;
    lastTimeRef.current = performance.now();
    const frame = (now: number) => {
      const dt = now - lastTimeRef.current;
      lastTimeRef.current = now;
      if (dragRef.current.active) {
        paint(stateRef.current);
        rafRef.current = requestAnimationFrame(frame);
        return;
      }
      const { state, settled } = stepFidget(stateRef.current, dt);
      stateRef.current = state;
      paint(state);
      if (settled) {
        rafRef.current = null;
      } else {
        rafRef.current = requestAnimationFrame(frame);
      }
    };
    rafRef.current = requestAnimationFrame(frame);
  }, [paint, reduced]);

  const finishClose = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    cancelAnims();
    stopLoop();
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
    onClose();
  }, [cancelAnims, onClose, stopLoop]);

  // Stage frame 0 synchronously at the exact sheet cover rect before first paint, then start
  // the GPU-composited open morph on the next frame so dialog/blur rasterization never eats
  // the start of the animation timeline.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      dialog.showModal();
      // Keep focus on the non-ringed dialog itself so Escape works without a focus ring on the cover.
      dialog.focus({ preventScroll: true });
    }
    if (reduced || typeof dialog.animate !== 'function') {
      return;
    }

    const scene = sceneRef.current;
    const backdrop = backdropRef.current;
    const washWrap = washWrapRef.current;
    const meta = metaRef.current;
    const bar = barRef.current;
    const landingShadow = landingShadowRef.current;
    const origin = getOriginRectRef.current?.() ?? null;

    // Hide surrounding chrome synchronously before first paint so frame 0 is pixel-identical to ListenSheet.
    if (backdrop) backdrop.style.opacity = '0';
    if (washWrap) washWrap.style.opacity = '0';
    if (meta) meta.style.opacity = '0';
    if (bar) bar.style.opacity = '0';

    let startTransform = 'scale(0.92)';
    let hasOrigin = false;
    let sheetShadow = '';
    if (scene && origin && origin.width > 0) {
      const target = scene.getBoundingClientRect();
      const scale = target.width > 0 ? origin.width / target.width : 1;
      startTransform = morphTransform(origin, target);
      sheetShadow = `0 ${(14 / scale).toFixed(1)}px ${(34 / scale).toFixed(1)}px rgba(0, 0, 0, 0.5)`;
      hasOrigin = true;
      // Lock frame 0 pixel-for-pixel onto the sheet cover with its exact shadow.
      scene.style.transform = startTransform;
      if (landingShadow) {
        landingShadow.style.boxShadow = sheetShadow;
        landingShadow.style.opacity = '1';
      }
    } else if (scene) {
      scene.style.transform = startTransform;
      scene.style.opacity = '0';
    }

    openRafRef.current = requestAnimationFrame(() => {
      openRafRef.current = null;
      if (closingRef.current || closedRef.current) return;
      if (backdrop) backdrop.style.opacity = '';
      if (washWrap) washWrap.style.opacity = '';
      if (meta) meta.style.opacity = '';
      if (bar) bar.style.opacity = '';
      if (scene) {
        scene.style.transform = '';
        scene.style.opacity = '';
      }
      if (landingShadow) {
        landingShadow.style.opacity = '';
      }

      const anims: Animation[] = [];
      let primaryAnim: Animation | null = null;

      if (scene && hasOrigin) {
        primaryAnim = scene.animate(
          [{ transform: startTransform }, { transform: 'translate3d(0, 0, 0) scale(1)' }],
          { duration: OPEN_MORPH_MS, easing: MOTION_EASE },
        );
        anims.push(primaryAnim);
        if (landingShadow) {
          anims.push(
            landingShadow.animate(
              [
                { opacity: 1, transform: 'scale(1)' },
                { opacity: 0, transform: 'scale(0.9)' },
              ],
              { duration: 140, easing: 'linear' },
            ),
          );
        }
      } else if (scene) {
        primaryAnim = scene.animate(
          [
            { opacity: 0, transform: startTransform },
            { opacity: 1, transform: 'scale(1)' },
          ],
          { duration: OPEN_MORPH_MS, easing: MOTION_EASE },
        );
        anims.push(primaryAnim);
      }

      if (backdrop) {
        anims.push(
          backdrop.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 280,
            easing: MOTION_EASE,
          }),
        );
      }
      if (washWrap) {
        anims.push(
          washWrap.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 340,
            easing: 'ease-out',
          }),
        );
      }
      if (meta) {
        anims.push(
          meta.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 300, delay: 50, easing: MOTION_EASE, fill: 'backwards' },
          ),
        );
      }
      if (bar) {
        anims.push(
          bar.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 10px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 280, delay: 70, easing: MOTION_EASE, fill: 'backwards' },
          ),
        );
      }

      activeAnimsRef.current = anims;
      if (primaryAnim) {
        primaryAnim.finished.then(
          () => {
            if (!closingRef.current) setMorphing(false);
          },
          () => {},
        );
      } else {
        setMorphing(false);
      }
    });
  }, [reduced]);

  useEffect(
    () => () => {
      cancelAnims();
      stopLoop();
      const dialog = dialogRef.current;
      if (dialog?.open) dialog.close();
    },
    [cancelAnims, stopLoop],
  );

  const dismiss = useCallback(() => {
    if (closingRef.current || closedRef.current) return;
    closingRef.current = true;
    stopLoop();

    const scene = sceneRef.current;
    if (reduced || !scene || typeof scene.animate !== 'function') {
      cancelAnims();
      finishClose();
      return;
    }

    const backdrop = backdropRef.current;
    const washWrap = washWrapRef.current;
    const meta = metaRef.current;
    const bar = barRef.current;
    const card = cardRef.current;
    const landingShadow = landingShadowRef.current;

    // Sample current computed poses before cancelling any in-flight open animations so
    // interrupting the open morph reverses smoothly from its current position without jumping.
    const sceneCs = getComputedStyle(scene);
    const startSceneTransform =
      sceneCs.transform === 'none' ? 'translate3d(0, 0, 0) scale(1)' : sceneCs.transform;
    const startSceneOpacity = Number(sceneCs.opacity) || 1;
    const startBackdropOpacity = backdrop ? Number(getComputedStyle(backdrop).opacity) : 1;
    const startWashOpacity = washWrap ? Number(getComputedStyle(washWrap).opacity) : 1;
    const metaCs = meta ? getComputedStyle(meta) : null;
    const startMetaOpacity = metaCs ? Number(metaCs.opacity) : 1;
    const startMetaTransform =
      !metaCs || metaCs.transform === 'none' ? 'translate3d(0, 0, 0)' : metaCs.transform;
    const barCs = bar ? getComputedStyle(bar) : null;
    const startBarOpacity = barCs ? Number(barCs.opacity) : 1;
    const startBarTransform =
      !barCs || barCs.transform === 'none' ? 'translate3d(0, 0, 0)' : barCs.transform;

    cancelAnims();
    scene.style.transform = '';
    scene.style.opacity = '';
    if (backdrop) backdrop.style.opacity = '';
    if (washWrap) washWrap.style.opacity = '';
    if (meta) meta.style.opacity = '';
    if (bar) bar.style.opacity = '';
    setMorphing(true);

    const origin = getOriginRectRef.current?.() ?? null;
    const anims: Animation[] = [];

    // Smoothly return any tilted/flipped card toward its front face as it glides back to the sheet.
    if (card) {
      const current = stateRef.current;
      const frontAngle = Math.round(current.ry / 360) * 360;
      if (Math.abs(current.rx) > 0.5 || Math.abs(current.ry - frontAngle) > 0.5) {
        anims.push(
          card.animate(
            [
              {
                transform: `rotateX(${current.rx.toFixed(2)}deg) rotateY(${current.ry.toFixed(2)}deg)`,
              },
              { transform: `rotateX(0deg) rotateY(${frontAngle}deg)` },
            ],
            { duration: CLOSE_MORPH_MS, easing: CLOSE_EASE, fill: 'forwards' },
          ),
        );
      }
    }

    let primaryAnim: Animation;
    if (origin && origin.width > 0) {
      const target = scene.getBoundingClientRect();
      const scale = target.width > 0 ? origin.width / target.width : 1;
      const sheetShadow = `0 ${(14 / scale).toFixed(1)}px ${(34 / scale).toFixed(1)}px rgba(0, 0, 0, 0.5)`;
      primaryAnim = scene.animate(
        [{ transform: startSceneTransform }, { transform: morphTransform(origin, target) }],
        { duration: CLOSE_MORPH_MS, easing: CLOSE_EASE, fill: 'forwards' },
      );
      // Grow the sheet cover's drop shadow linearly outwards near the end of the close curve
      // using GPU-composited opacity + scale (never animating box-shadow on the main thread).
      if (landingShadow) {
        landingShadow.style.boxShadow = sheetShadow;
        anims.push(
          landingShadow.animate(
            [
              { opacity: 0, transform: 'scale(0.84)', offset: 0 },
              { opacity: 0, transform: 'scale(0.84)', offset: 0.55 },
              { opacity: 1, transform: 'scale(1)', offset: 1 },
            ],
            { duration: CLOSE_MORPH_MS, easing: 'linear', fill: 'forwards' },
          ),
        );
      }
    } else {
      primaryAnim = scene.animate(
        [
          { opacity: startSceneOpacity, transform: startSceneTransform },
          { opacity: 0, transform: 'scale(0.92)' },
        ],
        { duration: 220, easing: CLOSE_EASE, fill: 'forwards' },
      );
    }
    anims.push(primaryAnim);

    if (backdrop) {
      anims.push(
        backdrop.animate([{ opacity: startBackdropOpacity }, { opacity: 0 }], {
          duration: CLOSE_MORPH_MS,
          easing: 'ease-out',
          fill: 'forwards',
        }),
      );
    }
    if (washWrap) {
      anims.push(
        washWrap.animate([{ opacity: startWashOpacity }, { opacity: 0 }], {
          duration: 220,
          easing: 'ease-out',
          fill: 'forwards',
        }),
      );
    }
    if (meta) {
      anims.push(
        meta.animate(
          [
            { opacity: startMetaOpacity, transform: startMetaTransform },
            { opacity: 0, transform: 'translate3d(0, 8px, 0)' },
          ],
          { duration: 180, easing: 'ease-out', fill: 'forwards' },
        ),
      );
    }
    if (bar) {
      anims.push(
        bar.animate(
          [
            { opacity: startBarOpacity, transform: startBarTransform },
            { opacity: 0, transform: 'translate3d(0, 8px, 0)' },
          ],
          { duration: 180, easing: 'ease-out', fill: 'forwards' },
        ),
      );
    }

    activeAnimsRef.current = anims;
    primaryAnim.finished.then(finishClose, finishClose);
  }, [cancelAnims, finishClose, reduced, stopLoop]);

  const handleFlip = useCallback(() => {
    if (closingRef.current) return;
    if (reduced) {
      setShowingBack((prev) => !prev);
      return;
    }
    stateRef.current = triggerFlip(stateRef.current);
    paint(stateRef.current);
    ensureLoop();
  }, [ensureLoop, paint, reduced]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || closingRef.current) return;
    const current = stateRef.current;
    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
      samples: [],
      totalMove: 0,
      wasSpinning: !reduced && Math.abs(current.vy) > 1.2,
      carryVy: reduced ? 0 : current.vy,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (!reduced) {
      // Touching the spinning cover catches it immediately.
      stateRef.current = { ...current, vx: 0, vy: 0, snapping: false };
      ensureLoop();
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId || closingRef.current) return;
    const now = performance.now();
    const dx = event.clientX - drag.lastX;
    const dy = event.clientY - drag.lastY;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    drag.totalMove += Math.hypot(dx, dy);
    const cutoff = now - FIDGET_VELOCITY_WINDOW_MS;
    drag.samples.push({ dx, time: now });
    while (drag.samples.length > 0 && drag.samples[0].time < cutoff) {
      drag.samples.shift();
    }
    if (!reduced) {
      stateRef.current = applyDrag(stateRef.current, dx, dy);
      paint(stateRef.current);
    }
  };

  const finishPointer = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) return;
    drag.active = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (closingRef.current) return;
    if (drag.totalMove >= FIDGET_TAP_SLOP_PX) {
      suppressBackdropClickRef.current = true;
      window.setTimeout(() => {
        suppressBackdropClickRef.current = false;
      }, 0);
    }
    if (reduced) {
      if (!cancelled && drag.totalMove < FIDGET_TAP_SLOP_PX) handleFlip();
      return;
    }
    const releaseVy = releaseVelocityFromSamples(drag.samples, performance.now());
    stateRef.current = applyRelease(stateRef.current, {
      totalMove: drag.totalMove,
      wasSpinning: drag.wasSpinning,
      carryVy: drag.carryVy,
      releaseVy,
      cancelled,
    });
    paint(stateRef.current);
    ensureLoop();
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className={styles.dialog}
      aria-labelledby={titleId}
      data-reduced={reduced || undefined}
      data-morphing={morphing || undefined}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
      onClose={finishClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
        }
      }}
    >
      <div
        className={styles.shell}
        onClick={(event) => {
          if (suppressBackdropClickRef.current) return;
          if (event.target === event.currentTarget) dismiss();
        }}
      >
        <div ref={backdropRef} className={styles.backdrop} aria-hidden="true" />
        <div ref={washWrapRef} className={styles.washWrap} aria-hidden="true">
          <CoverWash songs={[song]} className={styles.wash} />
        </div>

        <div
          className={styles.stage}
          onClick={(event) => {
            if (suppressBackdropClickRef.current) return;
            if (event.target === event.currentTarget) dismiss();
          }}
        >
          <div
            ref={sceneRef}
            className={styles.scene}
            onDragStart={(event) => event.preventDefault()}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(event) => finishPointer(event, false)}
            onPointerCancel={(event) => finishPointer(event, true)}
          >
            <div ref={landingShadowRef} className={styles.landingShadow} aria-hidden="true" />
            <div ref={cardRef} className={styles.card} data-flipped={showingBack || undefined}>
              <div className={`${styles.face} ${styles.front}`}>
                {/* Sheet's 400px cover is already decoded in memory so frame 0 of the morph is never blank. */}
                {song.artworkUrl && <SongArt song={song} cover eager className={styles.artBase} />}
                <SongArt song={song} cover={800} eager className={styles.art} />
                <div ref={foilFrontRef} className={styles.foil} aria-hidden="true" />
                <div ref={glareRef} className={styles.glare} aria-hidden="true" />
              </div>

              <div className={`${styles.face} ${styles.back}`}>
                <CoverWash songs={[song]} className={styles.backWash} />
                <div className={styles.linerFrame}>
                  <p className={styles.linerKicker}>Side A</p>
                  <div className={styles.linerBody}>
                    <p className={styles.linerTitle}>{song.title}</p>
                    {artist && <p className={styles.linerArtist}>{artist}</p>}
                    {album && <p className={styles.linerAlbum}>{album}</p>}
                  </div>
                  {hasFooter && (
                    <div className={styles.linerFoot}>
                      {effectiveBpm !== null && <span>{Math.round(effectiveBpm)} BPM</span>}
                      {effectiveMeter && <span>{effectiveMeter}</span>}
                    </div>
                  )}
                </div>
                <div ref={foilBackRef} className={styles.foil} aria-hidden="true" />
              </div>
            </div>
          </div>

          <div ref={metaRef} className={styles.meta}>
            <h2 id={titleId} className={styles.title}>
              {song.title}
            </h2>
            {artist && <p className={styles.artist}>{artist}</p>}
            {album && <p className={styles.album}>{album}</p>}
          </div>
        </div>

        <div ref={barRef} className={styles.bar}>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label="Close cover preview"
            onClick={dismiss}
          >
            <X size={20} strokeWidth={2.2} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.flipBtn}
            aria-pressed={showingBack}
            onClick={handleFlip}
          >
            Flip
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
