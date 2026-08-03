import { useEffect, useRef } from 'react';

export type PlateKind = 'footage' | 'generated';

/**
 * The program plate: what a scene actually looks like on the monitor.
 *
 * Recorded material is drawn as a real screen recording would read — a silver
 * product surface with a pointer working through it. Generated material is
 * drawn as a machine plate: a vermilion field with the render pass still
 * visible in it. The distinction is the product's whole claim, so it is drawn
 * rather than captioned.
 *
 * Canvas 2D only. No WebGL, so there is no environment where this degrades to
 * nothing; under reduced motion it paints one frame and stops.
 */
export function Projector({ kind, seed, progress, playing, className = '' }: {
  kind: PlateKind;
  /** Keeps each scene's plate distinct and stable across re-renders. */
  seed: number;
  /** Position inside the scene, 0 to 1. Drives the pointer and the pass. */
  progress: number;
  playing: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const state = useRef({ kind, seed, progress });
  state.current = { kind, seed, progress };

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    };
    const observer = new ResizeObserver(() => { resize(); paint(0); });
    observer.observe(canvas);
    resize();

    function paint(time: number) {
      const { kind: currentKind, seed: currentSeed, progress: currentProgress } = state.current;
      draw(context!, canvas!.width, canvas!.height, currentKind, currentSeed, currentProgress, still ? 0 : time / 1000);
    }

    const loop = (time: number) => {
      paint(time);
      frame = requestAnimationFrame(loop);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      if (still || !playing || document.hidden) { paint(performance.now()); return; }
      frame = requestAnimationFrame(loop);
    };
    document.addEventListener('visibilitychange', start);
    start();

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', start);
      observer.disconnect();
    };
  }, [playing]);

  return <canvas ref={ref} aria-hidden="true" className={`block h-full w-full ${className}`} />;
}

function draw(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  kind: PlateKind,
  seed: number,
  progress: number,
  time: number,
) {
  const unit = height / 100;
  context.clearRect(0, 0, width, height);

  if (kind === 'generated') {
    /* A machine plate: a composed card, lit from one side, with the render
       pass still crossing it. Not a gradient — a frame that was made. */
    context.fillStyle = '#0b0708';
    context.fillRect(0, 0, width, height);

    const lightX = width * (0.28 + Math.sin(time * 0.16 + seed) * 0.07);
    const key = context.createRadialGradient(lightX, height * 0.42, 0, lightX, height * 0.42, height * 0.82);
    key.addColorStop(0, 'rgba(214,72,34,0.62)');
    key.addColorStop(0.45, 'rgba(96,26,14,0.34)');
    key.addColorStop(1, 'rgba(10,6,6,0)');
    context.fillStyle = key;
    context.fillRect(0, 0, width, height);

    /* The card itself: a block, a rule, and two set lines. */
    const card = { x: width * 0.14, y: height * 0.3, w: width * 0.44, h: height * 0.4 };
    context.fillStyle = 'rgba(8,4,4,0.72)';
    context.fillRect(card.x, card.y, card.w, card.h);
    context.fillStyle = 'rgba(255,142,104,0.92)';
    context.fillRect(card.x, card.y, card.w * 0.24, unit * 1.6);
    context.fillStyle = 'rgba(255,226,214,0.86)';
    context.fillRect(card.x, card.y + unit * 8, card.w * 0.82, unit * 6);
    context.fillStyle = 'rgba(255,190,168,0.5)';
    context.fillRect(card.x, card.y + unit * 18, card.w * 0.56, unit * 3.4);
    context.fillRect(card.x, card.y + unit * 25, card.w * 0.4, unit * 3.4);

    /* The pass sweeping down the plate: the frame being written, right now. */
    const passY = ((time * 0.13 + seed * 0.3) % 1) * height;
    const pass = context.createLinearGradient(0, passY - unit * 14, 0, passY + unit * 2);
    pass.addColorStop(0, 'rgba(255,120,80,0)');
    pass.addColorStop(0.88, 'rgba(255,168,132,0.26)');
    pass.addColorStop(1, 'rgba(255,90,46,0)');
    context.fillStyle = pass;
    context.fillRect(0, passY - unit * 14, width, unit * 16);
  } else {
    /* A recording of a real product surface, in silver. */
    context.fillStyle = '#0c0d10';
    context.fillRect(0, 0, width, height);

    const margin = unit * 9;
    const inner = { x: margin, y: margin, w: width - margin * 2, h: height - margin * 2 };
    context.fillStyle = '#15171c';
    context.fillRect(inner.x, inner.y, inner.w, inner.h);
    context.strokeStyle = 'rgba(220,228,240,0.16)';
    context.lineWidth = Math.max(1, unit * 0.18);
    context.strokeRect(inner.x, inner.y, inner.w, inner.h);

    /* Chrome bar, sidebar, and a working list — the shape of a product demo. */
    context.fillStyle = 'rgba(220,228,240,0.09)';
    context.fillRect(inner.x, inner.y, inner.w, unit * 7);
    const railWidth = inner.w * 0.2;
    context.fillRect(inner.x, inner.y + unit * 7, railWidth, inner.h - unit * 7);

    context.fillStyle = 'rgba(220,228,240,0.28)';
    for (let index = 0; index < 5; index += 1) {
      context.fillRect(inner.x + unit * 3, inner.y + unit * 12 + index * unit * 8, railWidth - unit * 6, unit * 2);
    }

    const rows = 6;
    for (let index = 0; index < rows; index += 1) {
      const y = inner.y + unit * 12 + index * unit * 9;
      const lit = Math.floor(progress * rows) === index;
      context.fillStyle = lit ? 'rgba(226,234,246,0.72)' : 'rgba(220,228,240,0.2)';
      context.fillRect(inner.x + railWidth + unit * 5, y, (inner.w - railWidth - unit * 10) * (0.42 + ((index + seed) % 4) * 0.14), unit * 2.4);
    }

    /* A pointer moving through the recording. Motion the user supplied. */
    const px = inner.x + railWidth + inner.w * 0.22 + Math.sin(time * 0.7 + seed) * inner.w * 0.1;
    const py = inner.y + unit * 14 + progress * (inner.h - unit * 24);
    context.fillStyle = 'rgba(240,246,255,0.9)';
    context.beginPath();
    context.moveTo(px, py);
    context.lineTo(px, py + unit * 5.5);
    context.lineTo(px + unit * 3.9, py + unit * 3.9);
    context.closePath();
    context.fill();
  }

  /* Shared: a vignette and a light film grain, so both plates read as image. */
  const vignette = context.createRadialGradient(width / 2, height / 2, height * 0.2, width / 2, height / 2, height * 0.95);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.55)');
  context.fillStyle = vignette;
  context.fillRect(0, 0, width, height);

  context.globalAlpha = 0.05;
  context.fillStyle = '#ffffff';
  for (let index = 0; index < 90; index += 1) {
    const gx = ((index * 9301 + seed * 49297 + Math.floor(time * 24) * 233) % 1000) / 1000;
    const gy = ((index * 49297 + seed * 9301 + Math.floor(time * 24) * 617) % 997) / 997;
    context.fillRect(gx * width, gy * height, unit * 0.6, unit * 0.6);
  }
  context.globalAlpha = 1;
}
