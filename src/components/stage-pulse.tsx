'use client';

import { useLayoutEffect, useRef } from 'react';

const SX = 6.4;
const SY = 5.6;
const VIOLET = [46, 38, 134] as const;
const CRIMSON = [168, 52, 86] as const;
const TONE_STEPS = 8;
const ALPHA_STEPS = 12;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function paintWave(canvas: HTMLCanvasElement) {
  const cssWidth = canvas.clientWidth;
  const cssHeight = canvas.clientHeight;
  if (cssWidth < 1 || cssHeight < 1) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(cssWidth * dpr);
  const height = Math.round(cssHeight * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, cssWidth, cssHeight);

  // Bucket dots by quantized color+alpha to replace ~10k draw calls with ~80 batched fills.
  const buckets = new Map<string, number[]>();
  let row = 0;
  for (let y = cssHeight; y > -SY; y -= SY, row += 1) {
    const shift = row % 2 === 1 ? SX * 0.5 : 0;
    const ny = y / cssHeight;
    for (let x = shift - SX; x < cssWidth + SX; x += SX) {
      const nx = x / cssWidth;
      const dx = (nx - 0.5) / 0.5;
      const dy = (ny - 0.5) / 0.44;
      const hill = Math.exp(-(dx * dx * 1.15 + dy * dy * 1.25));
      const wave = 0.5 + 0.5 * Math.sin(nx * Math.PI * 2.15 + ny * 3.6);
      const ridge = 0.5 + 0.5 * Math.sin((nx - 0.18) * 8.5 + ny * 5.5);
      const z = hill * (0.72 + 0.28 * wave) * (0.86 + 0.14 * ridge);
      const edgeX = 1 - Math.pow(Math.abs(nx - 0.5) * 1.85, 2.2);
      const edgeY = 1 - Math.pow(Math.abs(ny - 0.5) * 1.85, 2.2);
      const fade = clamp(edgeX, 0, 1) * clamp(edgeY, 0, 1);
      const intensity = z * fade;
      if (intensity < 0.045) continue;
      const toneIdx = Math.round(clamp(hill, 0, 1) * TONE_STEPS);
      const alphaIdx = Math.round(clamp(0.06 + intensity * 0.4, 0.06, 0.46) * ALPHA_STEPS);
      const key = `${toneIdx}:${alphaIdx}`;
      const list = buckets.get(key);
      const r = 0.4 + intensity * 1.3;
      if (list) list.push(x, y, r);
      else buckets.set(key, [x, y, r]);
    }
  }

  for (const [key, points] of buckets) {
    const [tStr, aStr] = key.split(':');
    const tone = Number(tStr) / TONE_STEPS;
    const alpha = Number(aStr) / ALPHA_STEPS;
    const red = Math.round(VIOLET[0] + (CRIMSON[0] - VIOLET[0]) * tone);
    const green = Math.round(VIOLET[1] + (CRIMSON[1] - VIOLET[1]) * tone);
    const blue = Math.round(VIOLET[2] + (CRIMSON[2] - VIOLET[2]) * tone);
    context.fillStyle = `rgba(${red},${green},${blue},${alpha.toFixed(2)})`;
    context.beginPath();
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i];
      const y = points[i + 1];
      const r = points[i + 2];
      context.moveTo(x + r, y);
      context.arc(x, y, r, 0, Math.PI * 2);
    }
    context.fill();
  }
}

function HalftoneWave() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let frame = 0;
    const draw = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        paintWave(canvas);
      });
    };
    paintWave(canvas);
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);
  return <canvas ref={canvasRef} className="stage-dots" />;
}

export function StagePulse() {
  return (
    <div className="stage-pulse no-print" aria-hidden="true">
      <div className="stage-aurora" />
      <HalftoneWave />
    </div>
  );
}
