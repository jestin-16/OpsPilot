import { useLayoutEffect, useRef } from 'react';
import { trackGridPointer } from '../lib/gridPointer';
import { useStaticMotion } from '../hooks/useLandingMotion';

type Pattern = 'intro' | 'menu' | 'plan' | 'closing' | 'signature' | 'alerts' | 'feature';
const noise = (x: number, y: number) => Math.abs(Math.sin(x * 111.1 + y * 37.7) * 43758.54) % 1;

// Render only visible fields. Coordinates use CSS pixels, including the pointer
// radius, so the same grid works on retina displays and narrow phones.
export function LandingPixels({ pattern, level = 0, sources }: { pattern: Pattern; level?: number; sources?: boolean[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const threshold = useRef(level);
  const enabled = useRef(sources);
  useLayoutEffect(() => { threshold.current = level; enabled.current = sources; }, [level, sources]);
  const reduced = useStaticMotion();
  useLayoutEffect(() => {
    const canvas = ref.current;
    const parent = canvas?.parentElement;
    const ctx = canvas?.getContext('2d');
    if (reduced || !canvas || !ctx || !parent) return;
    const intro = pattern === 'intro', menu = pattern === 'menu';
    const burst = intro || menu;
    let width = 0, height = 0, cx = 0, cy = 0, radius = 0;
    const pointer = burst ? null : trackGridPointer(canvas, parent);
    let frame = 0, last = 0;
    const style = getComputedStyle(parent);
    let size = 9, step = 6.3, columns = 0, rows = 0;
    let letters: Uint8ClampedArray | undefined;
    let seeds = new Float32Array(), distances = new Float32Array(), waveX = new Float32Array();
    const resize = () => {
      const dpr = Math.min(devicePixelRatio, 2);
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (width === w && height === h && canvas.width === Math.round(w * dpr)) return;
      width = w;
      height = h;
      size = pattern === 'signature' ? (innerWidth < 640 ? 4.5 : 7) : intro ? Math.max(10, Math.round(innerWidth / 160))
        : pattern === 'alerts' || pattern === 'closing' ? 11 : 9;
      step = size * .7;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx = width / 2;
      const slot = intro && document.querySelector('.emblem-slot')?.getBoundingClientRect();
      cy = slot ? slot.top + slot.height / 2 : menu ? -10 : height / 2;
      radius = Math.hypot(cx, Math.max(cy, height - cy)) + 85;
      if (pattern === 'alerts' || !width || !height) return;
      // Noise and radial distances only change with the grid, not with time.
      columns = Math.ceil(width / step);
      rows = Math.ceil(height / size);
      seeds = new Float32Array(columns * rows);
      distances = new Float32Array(columns * rows);
      waveX = new Float32Array(columns);
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columns; col++) {
          const i = row * columns + col;
          const x = col * step, y = row * size;
          seeds[i] = noise(x, y);
          distances[i] = burst ? Math.hypot(x - cx, y - cy) : Math.hypot((x - cx) / cx, (y - cy) / cy);
        }
      }
      if (pattern === 'signature') {
        // Sample the actual wordmark once per resize, then only animate its lit cells.
        const mask = document.createElement('canvas');
        mask.width = columns;
        mask.height = rows;
        const text = mask.getContext('2d');
        if (!text) return;
        text.scale(1 / step, 1 / size);
        text.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
        text.letterSpacing = style.letterSpacing;
        text.textAlign = 'center';
        text.textBaseline = 'middle';
        text.fillText(parent.textContent ?? '', cx, cy, width * .99);
        letters = text.getImageData(0, 0, columns, mask.height).data;
      }
    };
    const resizeObserver = new ResizeObserver(resize);
    // The intro must cover the page immediately. Defer the other backing
    // stores and grid calculations until their first visible frame.
    if (burst) {
      resize();
      resizeObserver.observe(canvas);
    }
    let ink = style.color, accent = style.getPropertyValue('--accent');
    const theme = new MutationObserver(() => {
      ink = style.color;
      accent = style.getPropertyValue('--accent');
    });
    const root = parent.closest('.landing-root');
    if (root) theme.observe(root, { attributeFilter: ['data-light'] });
    const paper = style.getPropertyValue('--canvas');
    const start = performance.now();

    const finish = () => {
      canvas.style.visibility = 'hidden';
      if (menu) parent.style.clipPath = '';
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const draw = (now: number) => {
      pointer?.advance(Math.min(.05, Math.max(0, now - last) / 1000));
      last = now;
      const elapsed = Math.max(0, now - start);
      const t = intro ? (elapsed - 900) / 1900 : elapsed / 820;
      if (burst && (t >= 1 || (intro && window.scrollY > 0))) return finish();
      const time = elapsed / 1000;
      const front = radius * (1 - (1 - Math.max(0, t)) ** (menu ? 2.3 : 3.4));
      ctx.clearRect(0, 0, width, height);
      if (menu) parent.style.clipPath = `circle(${Math.max(0, front - 45)}px at 50% -10px)`;
      if (intro) {
        ctx.fillStyle = paper;
        ctx.globalAlpha = 1;
        ctx.fillRect(0, 0, width, height);
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        ctx.arc(cx, cy, front, 0, 2 * Math.PI);
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
      const reach = front + 200;
      if (pattern === 'alerts') {
        // Each stream stops at the gate above the limit and passes below it.
        const gate = Math.round(width * .64 / step);
        const lanes = Math.floor(height / size);
        for (let row = 2; row < lanes - 2; row++) {
          if (enabled.current && !enabled.current[row % 3]) continue;
          const seed = noise(row, 23);
          const blocked = row / lanes < threshold.current;
          const head = Math.floor(((time * (.1 + seed * .05) + seed) % 1) * (width / step));
          const stopped = blocked && head >= gate;
          const count = stopped ? 2 : 3 + Math.floor(seed * 5);
          for (let i = 0; i < count; i++) {
            const col = (stopped ? gate - 2 : head) - i;
            if (col * step < 60 || col * step > width - 12) continue;
            ctx.globalAlpha = (1 - i / count) * (stopped ? .7 + .23 * Math.sin(row + time * 2.6) : .95);
            ctx.fillStyle = i === 0 && (stopped || seed < .17) ? ['#ff8064', '#619fe4', '#64ba92'][row % 3] : ink;
            const x = (col + .5) * step, y = (row + .5) * size;
            const scale = Math.min(.92, .72 * (1 + .32 * (pointer?.strength(x, y, size) ?? 0)));
            ctx.fillRect(x - step * scale / 2, y - size * scale / 2, step * scale, size * scale);
          }
        }
        frame = requestAnimationFrame(draw);
        return;
      }
      if (!burst) {
        for (let col = 0; col < columns; col++) waveX[col] = Math.sin(col * step / 52 + time);
      }
      for (let row = 0; row < rows; row++) {
        const y = row * size;
        if (burst && Math.abs(y - cy) > reach) continue;
        const waveY = burst ? 0 : Math.cos(y / 34 - time * .7);
        for (let col = 0; col < columns; col++) {
          const i = row * columns + col;
          if (letters && letters[4 * i + 3] < 110) continue;
          const x = col * step, seed = seeds[i], distance = distances[i];
          let power = 0;
          if (burst) {
            if (Math.abs(distance - front) > 200) continue;
            const band = (distance - front + 40 * (seed - .5)) / (32 + 64 * Math.max(0, t));
            power = t < 0
              ? Math.exp(-((distance / (10 + 42 * elapsed / 900)) ** 2)) * (.75 + .25 * Math.sin(time * 4 - distance / 12))
              : Math.exp(-band * band) * Math.min(1, (1 - t) * 3);
          } else {
            const wave = waveX[col] * waveY;
            if (pattern === 'closing') power = Math.max(0, 1 - 5 * Math.abs(distance - .83 - wave * .18)) * .26;
            if (pattern === 'plan') power = Math.max(0, x / width + y / height - 1.01) ** 2 * (.55 + .25 * wave);
            if (pattern === 'feature') power = Math.max(0, 1 - distance) * (.65 + wave * .6);
            if (letters) power = .82 + .12 * wave;
          }
          const near = pointer?.strength(x + step / 2, y + size / 2, size) ?? 0;
          if (pattern === 'plan') power += near * .35 * (x / width + y / height) / 2;
          if (power < .03 || (!letters && seed > power + .08)) continue;
          ctx.globalAlpha = Math.min(1, power * (burst ? 1.6 : 1));
          const spark = letters ? noise(y, x + Math.floor(.35 * time + seed * 9)) < .012 : noise(y, x) < .055;
          ctx.fillStyle = spark ? accent : ink;
          const swell = pattern === 'plan' ? .45 : .32;
          const scale = Math.min(.92, (.45 + .25 * power) * (1 + near * swell));
          ctx.fillRect(x + step * (1 - scale) / 2, y + size * (1 - scale) / 2, step * scale, size * scale);
        }
      }
      if (letters && !canvas.hasAttribute('data-painted')) canvas.dataset.painted = '';
      frame = requestAnimationFrame(draw);
    };
    const observer = new IntersectionObserver(([entry]) => {
      const active = entry.isIntersecting;
      if (active && !frame) {
        resize();
        resizeObserver.observe(canvas);
        frame = requestAnimationFrame(draw);
      } else if (!active) {
        resizeObserver.unobserve(canvas);
        cancelAnimationFrame(frame);
        frame = 0;
      }
    });
    if (burst) draw(start);
    else observer.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      theme.disconnect();
      observer.disconnect();
      pointer?.dispose();
      if (menu) parent.style.clipPath = '';
    };
  }, [pattern, reduced]);
  return reduced ? null : <canvas className={`landing-pixels pixels-${pattern}`} ref={ref} aria-hidden="true" />;
}
