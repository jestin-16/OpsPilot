import { useLayoutEffect, useRef } from 'react';
import { useStaticMotion } from '../hooks/useLandingMotion';

type Pattern = 'intro' | 'menu' | 'plan' | 'closing' | 'signature' | 'alerts' | 'feature';
const noise = (x: number, y: number) => Math.abs(Math.sin(x * 111.1 + y * 37.7) * 43758.54) % 1;

// Render only visible fields. Coordinates use CSS pixels, including the pointer
// radius, so the same grid works on retina displays and narrow phones.
export function LandingPixels({ pattern, level = 0 }: { pattern: Pattern; level?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const threshold = useRef(level);
  useLayoutEffect(() => { threshold.current = level; }, [level]);
  const reduced = useStaticMotion();
  useLayoutEffect(() => {
    const canvas = ref.current;
    const parent = canvas?.parentElement;
    const ctx = canvas?.getContext('2d');
    if (reduced || !canvas || !ctx || !parent) return;
    const intro = pattern === 'intro', menu = pattern === 'menu';
    const burst = intro || menu;
    let width = 0, height = 0, cx = 0, cy = 0, radius = 0;
    let xPointer = -1000, yPointer = -1000, frame = 0, active = false;
    const resize = () => {
      const dpr = Math.min(devicePixelRatio, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx = width / 2;
      const slot = intro && document.querySelector('.emblem-slot')?.getBoundingClientRect();
      cy = slot ? slot.top + slot.height / 2 : menu ? -10 : height / 2;
      radius = Math.hypot(cx, Math.max(cy, height - cy)) + 85;
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    resize();
    const style = getComputedStyle(parent);
    const ink = style.color, accent = style.getPropertyValue('--accent');
    const paper = style.getPropertyValue('--canvas');
    const start = performance.now();
    const size = intro ? 10 : 9;
    const finish = () => {
      canvas.style.visibility = 'hidden';
      if (menu) parent.style.clipPath = '';
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const draw = (now: number) => {
      const elapsed = now - start;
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
      const step = size * .7;
      for (let y = 0; y < height; y += size) {
        for (let x = 0; x < width; x += step) {
          const seed = noise(x, y);
          let power = 0;
          if (burst) {
            const distance = Math.hypot(x - cx, y - cy);
            const band = (distance - front + 40 * (seed - .5)) / (32 + 64 * Math.max(0, t));
            power = t < 0
              ? Math.exp(-((distance / (10 + 42 * elapsed / 900)) ** 2)) * (.75 + .25 * Math.sin(time * 4 - distance / 12))
              : Math.exp(-band * band) * Math.min(1, (1 - t) * 3);
          } else if (pattern === 'alerts') {
            const position = (x / width - time * .17 - noise(y, 0) + 100) % 1;
            const blocked = y / height < threshold.current && x > width * .64;
            power = blocked ? 0 : Math.max(0, 1 - position * 8) * .9;
          } else {
            const wave = Math.sin(x / 52 + time) * Math.cos(y / 34 - time * .7);
            const distance = Math.hypot((x - cx) / cx, (y - cy) / cy);
            if (pattern === 'closing') power = Math.max(0, 1 - 5 * Math.abs(distance - .85 - wave * .13)) * .45;
            if (pattern === 'plan') power = Math.max(0, x / width + y / height - 1.15) ** 2 * (.55 + .25 * wave);
            if (pattern === 'feature') power = Math.max(0, 1 - distance) * (.65 + wave * .6);
            if (pattern === 'signature') power = .25 + .16 * wave;
          }
          const pointer = Math.max(0, 1 - Math.hypot(x - xPointer, y - yPointer) / 70);
          power += pointer * .45;
          if (power < .03 || seed > power + .08) continue;
          ctx.globalAlpha = Math.min(1, power * (burst ? 1.6 : 1));
          ctx.fillStyle = noise(y, x) < .055 ? accent : ink;
          const scale = .45 + .25 * power + .2 * pointer;
          ctx.fillRect(x, y, step * scale, size * scale);
        }
      }
      frame = requestAnimationFrame(draw);
    };
    const observer = new IntersectionObserver(([entry]) => {
      active = entry.isIntersecting;
      if (active && !frame) frame = requestAnimationFrame(draw);
      if (!active) { cancelAnimationFrame(frame); frame = 0; }
    });
    if (burst) frame = requestAnimationFrame(draw);
    else observer.observe(canvas);
    const move = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      xPointer = e.clientX - rect.left;
      yPointer = e.clientY - rect.top;
    };
    const leave = () => { xPointer = yPointer = -1000; };
    parent.addEventListener('pointermove', move);
    parent.addEventListener('pointerleave', leave);
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      observer.disconnect();
      parent.removeEventListener('pointermove', move);
      parent.removeEventListener('pointerleave', leave);
      if (menu) parent.style.clipPath = '';
    };
  }, [pattern, reduced]);
  return reduced ? null : <canvas className={`landing-pixels pixels-${pattern}`} ref={ref} aria-hidden="true" />;
}
