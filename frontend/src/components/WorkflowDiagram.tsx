import { useLayoutEffect, useRef } from 'react';
import { landingPalette } from '../lib/landingPalette';
import { useStaticMotion } from '../hooks/useLandingMotion';
import { trackGridPointer } from '../lib/gridPointer';
import type { CapabilityId } from './PlatformSection';

const cycles = {
  deployments: { seconds: 7.6, stages: [[0, 'Build queued'], [.15, 'Running checks'], [.54, 'Release deployed']] },
  infrastructure: { seconds: 8.4, stages: [[0, 'Checking nodes'], [.12, 'Probing pods'], [.56, '8 pods healthy']] },
  logs: { seconds: 9.2, stages: [[0, 'Opening stream'], [.11, 'Reading logs'], [.38, 'Tracing timeout'], [.65, 'Retry passed'], [.75, 'Service restored']] },
  access: { seconds: 10.4, stages: [[0, 'Reading roles'], [.36, 'Checking access'], [.7, 'Roles verified'], [.8, 'Audit recorded']] },
} as const;

const clamp = (value: number) => Math.max(0, Math.min(1, value));
type Plot = (col: number, row: number, opacity: number, color?: string) => void;

// Each diagram is driven by the same timeline as its status text.
function renderJob(view: CapabilityId, progress: number, cols: number, rows: number, plot: Plot, palette: ReturnType<typeof landingPalette>) {
  const run = clamp((progress - .05) / .53);
  const middle = Math.floor(rows / 2);
  const { green, coral, blue } = palette;
  if (view === 'deployments') {
    // A build forks into two check jobs, then merges back into the release.
    const span = Math.floor((cols - 12) / 3);
    const start = Math.floor((cols - span * 3) / 2);
    const branch = Math.min(6, middle - 4);
    for (let i = 0; i <= span * 3; i++) {
      const split = Math.max(0, Math.min(i - span, span * 2 - i, branch));
      const opacity = i <= run * span * 3 ? .75 : .13;
      for (const sign of [-1, 1]) plot(start + i, middle + sign * split, opacity);
    }
    for (let i = 0; i < 4; i++) {
      const checked = run >= i / 3;
      for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
        const edge = Math.max(Math.abs(x), Math.abs(y)) === 3;
        if (Math.abs(x) + Math.abs(y) === 6) continue;
        const tick = (x === -1 && y === 0) || (x === 0 && y === 1) || (x > 0 && y === 1 - x);
        plot(start + span * i + x, middle + y, edge ? (checked ? .9 : .35) : tick && checked ? 1 : .12, tick && checked ? green : undefined);
      }
    }
    if (run < 1) plot(start + Math.round(run * span * 3), middle, 1, blue);
  } else if (view === 'infrastructure') {
    const w = Math.floor((cols - 10) / 4);
    const h = Math.floor((rows - 5) / 2);
    for (let pod = 0; pod < 8; pod++) {
      const healthy = progress >= .12 + pod * .06;
      const left = 2 + pod % 4 * (w + 2), top = 1 + Math.floor(pod / 4) * (h + 2);
      for (let x = 0; x < w; x++) {
        const load = Math.round((.42 + .19 * Math.sin(progress * 12 + pod + x * .24)) * h);
        for (let y = 0; y < h; y++) plot(left + x, top + y, y >= h - load ? (healthy ? .83 : .38) : .1);
      }
      plot(left + 1, top + 1, 1, healthy ? green : blue);
    }
  } else if (view === 'logs') {
    for (let line = 0; line < 7; line++) {
      const y = 1 + Math.round(line * (rows - 4) / 6);
      const length = Math.floor((cols - 16) * (.55 + .43 * Math.abs(Math.cos(line * 8))));
      const reveal = clamp((progress - line * .102) * 7);
      const highlight = line === 3 && progress > .38 && progress < .75;
      const color = line === 3 ? coral : line > 4 ? green : blue;
      for (let x = 0; x < length; x++) {
        if (x > 3 && (x + line * 7) % 11 === 0) continue;
        plot(3 + x, y, x > length * reveal ? .11 : x < 2 || highlight ? .98 : .62, x < 2 ? color : undefined);
      }
      if (reveal >= 1) plot(cols - 4, y, .9, color);
    }
  } else {
    const end = Math.floor(cols * .76);
    for (let line = -1; line <= 1; line++) {
      const row = middle + line * 7;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
        if (Math.abs(x) + Math.abs(y) < 4) plot(6 + x, row + y, .84);
      }
      for (let x = 10; x < end - 4; x++) {
        const y = middle + line * Math.min(7, Math.max(0, end - 9 - x));
        const dist = (x - 10) / (end - 14) - clamp((progress - .1 - line * .08) * 2);
        plot(x, y, Math.abs(dist) < .05 ? 1 : .27, Math.abs(dist) < .05 ? blue : undefined);
      }
    }
    for (let x = -5; x <= 5; x++) for (let y = -7; y <= 5; y++) {
      const shackle = y < -2 && (Math.abs(x) === 3 || (y === -7 && Math.abs(x) < 3));
      if (shackle || y >= -2) plot(end + x, middle + y, shackle ? .78 : x === 0 && y >= 0 && y <= 2 ? .08 : .9, progress > .7 ? green : undefined);
    }
  }
}

export function WorkflowDiagram({ view }: { view: CapabilityId }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const reduced = useStaticMotion();
  const { stages, seconds } = cycles[view];
  useLayoutEffect(() => {
    const el = canvas.current, status = label.current;
    const ctx = el?.getContext('2d');
    const button = el?.closest('button');
    if (!el || !ctx || !button || !status) return;
    let frame = 0, last = 0, time = 0, hover = 0;
    const pointer = reduced ? null : trackGridPointer(el, button);
    let cols = 0, rows = 0, dx = 0, dy = 0;
    let palette = landingPalette(el);
    const plot: Plot = (col, row, opacity, color = palette.ink) => {
      const x = (col + .5) * dx, y = (row + .5) * dy;
      const near = pointer?.strength(x, y, dy) ?? 0;
      const scale = .71 * (1 + .1 * near);
      ctx.globalAlpha = opacity + (1 - opacity) * near * .4;
      ctx.fillStyle = color;
      ctx.fillRect(x - dx * scale / 2, y - dy * scale / 2, dx * scale, dy * scale);
    };
    const paint = () => {
      const progress = reduced ? .87 : time / seconds;
      const text = stages.findLast(([at]) => progress >= at)?.[1] ?? stages[0][1];
      if (status.textContent !== text) status.textContent = text;
      ctx.clearRect(0, 0, cols * dx, rows * dy);
      renderJob(view, progress, cols, rows, plot, palette);
    };
    const size = new ResizeObserver(() => {
      const w = el.clientWidth, h = el.clientHeight, dpr = Math.min(2, devicePixelRatio);
      el.width = w * dpr;
      el.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.max(40, Math.floor(w / 6.3));
      rows = Math.max(21, Math.floor(h / 9));
      dx = w / cols;
      dy = h / rows;
      paint();
    });
    size.observe(el);
    const theme = new MutationObserver(() => { palette = landingPalette(el); paint(); });
    theme.observe(button.closest('.landing-root') ?? button, { attributeFilter: ['data-light'] });
    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(.05, (now - last) / 1000));
      last = now;
      pointer?.advance(dt);
      hover += (Number(button.matches(':hover')) - hover) * 3.2 * dt;
      time = (time + dt * (1 + .7 * hover)) % seconds;
      paint();
      frame = requestAnimationFrame(tick);
    };
    const observer = reduced ? null : new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    });
    observer?.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      theme.disconnect();
      observer?.disconnect();
      pointer?.dispose();
    };
  }, [reduced, seconds, stages, view]);
  return <span className="feature-art" aria-hidden="true">
    <span className="job-status" ref={label}>{stages.at(-1)![1]}</span>
    <canvas ref={canvas} className="workflow-diagram" />
  </span>;
}
