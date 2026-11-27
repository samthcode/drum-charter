'use client';

import { useLayoutEffect, useRef } from 'react';

const SX = 6.4;
const SY = 5.6;
const VIOLET = [46, 38, 134] as const;
const CRIMSON = [168, 52, 86] as const;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function paintWave(canvas: HTMLCanvasElement) {
  const cssWidth = canvas.clientWidth;
  const cssHeight = canvas.clientHeight;
  if (cssWidth < 1 || cssHeight < 1) return;
  const dpr = window.devicePixelRatio || 1;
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
  let row = 0;
  for (let y = cssHeight; y > -SY; y -= SY, row += 1) {
    const shift = row % 2 === 1 ? SX * 0.5 : 0;
    const ny = y / cssHeight;
    for (let x = shift - SX; x < cssWidth + SX; x += SX) {
      const nx = x / cssWidth;
      const dx = (nx - 0.5) / 0.64;
      const dy = (ny - 1.08) / 0.78;
      const hill = Math.exp(-(dx * dx * 0.95 + dy * dy));
      const wave = 0.5 + 0.5 * Math.sin(nx * Math.PI * 2.15 + ny * 3.6);
      const ridge = 0.5 + 0.5 * Math.sin((nx - 0.18) * 8.5 + ny * 5.5);
      const z = hill * (0.7 + 0.3 * wave) * (0.86 + 0.14 * ridge);
      const edge = 1 - Math.pow(Math.abs(nx - 0.5) * 1.55, 2.2);
      const fade = Math.pow(clamp(ny, 0, 1), 0.62) * clamp(edge, 0, 1);
      const intensity = z * fade;
      if (intensity < 0.038) continue;
      const tone = clamp(hill, 0, 1);
      const red = VIOLET[0] + (CRIMSON[0] - VIOLET[0]) * tone;
      const green = VIOLET[1] + (CRIMSON[1] - VIOLET[1]) * tone;
      const blue = VIOLET[2] + (CRIMSON[2] - VIOLET[2]) * tone;
      context.fillStyle = `rgba(${Math.round(red)},${Math.round(green)},${Math.round(blue)},${0.1 + intensity * 0.72})`;
      context.beginPath();
      context.arc(x, y, 0.42 + intensity * 1.62, 0, Math.PI * 2);
      context.fill();
    }
  }
}

function HalftoneWave() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => paintWave(canvas);
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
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
