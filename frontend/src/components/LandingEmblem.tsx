import { useLayoutEffect, useRef } from 'react';
import { landingPalette } from '../lib/landingPalette';
import { useStaticMotion } from '../hooks/useLandingMotion';
import { createPointerFlow, particleRow } from '../lib/pointerFlow';
import { OpsPilotMark } from './OpsPilotLogo';

const smooth = (v: number) => {
  const t = Math.max(0, Math.min(1, v));
  return t * t * (3 - 2 * t);
};
const random = (seed: number) => Math.abs(Math.sin(seed * 19.7) * 45317) % 1;

// Project the three server layers into a low-resolution buffer. Each sample
// becomes one screen-aligned tile, even when the stack turns under the pointer.
export function LandingEmblem() {
  const ref = useRef<HTMLCanvasElement>(null);
  const flight = useRef<HTMLDivElement>(null);
  const reduced = useStaticMotion();
  useLayoutEffect(() => {
    const canvas = ref.current, anchor = flight.current;
    const ctx = canvas?.getContext('2d');
    const mask = document.createElement('canvas');
    const model = mask.getContext('2d', { willReadFrequently: true });
    if (!canvas || !anchor || !ctx || !model) return;
    const root = canvas.closest('.landing-root')!;
    const story = root.querySelector('#architecture');
    const logo = Array.from(canvas.querySelectorAll('path'), path => new Path2D(path.getAttribute('d')!));
    const start = root.hasAttribute('data-intro') && !reduced ? performance.now() : -Infinity;
    let width = 0, height = 0, dx = 0, dy = 0, frame = 0, last = 0;
    let x = 0, y = 0, targetX = 0, targetY = 0, visible = false;
    let palette = landingPalette(canvas);
    let seeds = new Float32Array(), indices = new Uint32Array();
    let flow: ReturnType<typeof createPointerFlow> | undefined;
    let pointerX = 0, pointerY = 0, presence = 0, inside = false;

    const draw = (now: number) => {
      if (!width || !height) return;
      const time = reduced ? 0 : now / 1000;
      const dt = Math.max(0, Math.min(50, now - last));
      last = now;
      const follow = 1 - Math.pow(.945, dt * .06);
      x += (targetX - x) * follow;
      y += (targetY - y) * follow;
      const pinned = root.hasAttribute('data-story-pinned');
      const travel = !pinned ? 0 : Math.min(1, Math.max(0, scrollY / (innerHeight * .95)));
      const turn = travel * travel * (3 - 2 * travel);
      const intro = root.hasAttribute('data-intro') ? Math.max(0, Math.min(1, (now - start - 900) / 1700)) : 1;
      const form = 1 - (1 - intro) ** 3;
      const azimuth = Math.PI / 4 + x * .39 - turn * .25 + Math.sin(time * .45) * .08 + (1 - form) * .55;
      const tilt = .425 + y * .085 + Math.sin(time * .5) * .02;
      const a = Math.cos(azimuth), b = Math.sin(azimuth);
      const box = anchor.getBoundingClientRect();
      const cx = reduced ? width / 2 : box.left + box.width / 2;
      const cy = reduced ? height / 2 : box.top + box.height / 2;
      const size = Math.min(box.width * .56, box.height * (.53 - turn * .038)) * (.5 + .5 * form);
      const gap = size * (.46 + turn * .06 + Math.sin(time * .9) * .013);
      const { ink, light, sparks } = palette;
      // The LEDs sit on dark panels even when the surrounding page is light.
      const ledColor = light ? '#0fc48e' : palette.green;
      const sparkDensity = light ? .007 : .015;
      const panelHeight = size * .18;
      const center = cy - size * .085 + Math.sin(time * .9) * 4;

      model.setTransform(1, 0, 0, 1, 0, 0);
      model.clearRect(0, 0, mask.width, mask.height);
      for (let layer = 1; layer >= -1; layer--) {
        const top = center + layer * gap;
        const half = size / 2;
        // Two vertical faces and the top plane share the same projected axes.
        for (const side of [-1, 1]) {
          const vx = side < 0 ? a : -b;
          const vz = side < 0 ? b : a;
          model.setTransform(vx / dx, (vz * tilt) / dy, 0, 1 / dy,
            (cx + (side < 0 ? -b : a) * half) / dx, (top + Math.abs(vx) * tilt * half) / dy);
          // Cut a narrow gap in the plate below, following the projected edge.
          if (light && layer !== 1) model.clearRect(-half, panelHeight, size, dy * 1.6);
          model.fillStyle = side < 0 ? (light ? '#999' : '#777') : '#484848';
          model.fillRect(-half, 0, size, panelHeight);
          model.fillStyle = light ? '#fff' : '#bbb';
          model.fillRect(-half, 0, size, size * .024);
          model.fillStyle = '#101010';
          model.fillRect(-size * .41, size * .058, size * .44, size * .064);
          // Encode each rack's activity lights in the green channel of the mask.
          const active = Math.floor(time * 2.4 + layer + 1) % 3;
          for (let j = 0; j < 3; j++) {
            model.fillStyle = j === active ? '#00ff00' : '#ddd';
            model.fillRect(size * (.16 + j * .097), size * .056, size * .057, size * .068);
          }
        }
        model.setTransform(a / dx, b * tilt / dy, -b / dx, a * tilt / dy, cx / dx, top / dy);
        if (light) {
          // Shadow the recessed plates and catch light at the front edge.
          const face = model.createLinearGradient(-half, -half, half, half);
          face.addColorStop(0, layer === -1 ? '#ddd' : '#999');
          face.addColorStop(.8, '#fff');
          model.fillStyle = face;
        } else {
          model.fillStyle = layer === -1 ? '#fff' : '#ddd';
        }
        model.fillRect(-half, -half, size, size);
        if (layer === -1) {
          // Keep the mark facing forward on the sloped top plate.
          model.rotate(-Math.PI / 4);
          // Compensate for foreshortening so the small counters stay open.
          model.scale(size / 74, size / (light ? 58 : 74));
          model.translate(-24, -24);
          model.fillStyle = '#090909';
          for (const path of logo) model.fill(path, 'evenodd');
        }
      }

      const cells = model.getImageData(0, 0, mask.width, mask.height).data;
      ctx.clearRect(0, 0, width, height);
      presence += (Number(inside) - presence) * (1 - .92 ** (dt * .06));
      flow?.advance(dt / 1000);
      const moving = flow?.moving ? flow : undefined;
      const u = moving?.horizontal, v = moving?.vertical, inkField = moving?.ink;
      const warp = moving?.warp ?? 0;
      const pointerRadius = dy * 13;
      const bottom = reduced ? height : pinned && story ? story.getBoundingClientRect().bottom : box.bottom;
      const pattern = Math.max(0, Math.min(1, (now - start - 2600) / 1400));
      let opacity = { pattern: 0, stroke: 0 };
      ctx.fillStyle = ink;
      for (let i = 0; i < seeds.length; i++) {
        const col = i % mask.width, row = Math.floor(i / mask.width);
        const px = (col + .5) * dx, py = (row + .5) * dy;
        if (col === 0) opacity = particleRow(py, height, bottom, turn, cy, box.height);
        const seed = seeds[i];
        let source = i * 4, dye = 0;
        // Read the projected server at the displaced position instead of
        // translating the tiles themselves. This keeps the grid crisp.
        if (u && v && inkField) {
          const index = indices[i];
          const sx = col - Math.round(u[index] * warp / dx);
          const sy = row - Math.round(v[index] * warp / dy);
          source = sx >= 0 && sx < mask.width && sy >= 0 && sy < mask.height ? (sy * mask.width + sx) * 4 : -4;
          dye = Math.min(1, inkField[index]);
        }
        let scale: number;
        if (source >= 0 && cells[source + 3] > 110) {
          const tone = cells[source] / 255;
          const led = cells[source + 1] > cells[source] + 90;
          if (!light && !led && tone < .1) continue;
          const radius = Math.hypot(px - cx, py - center) / size;
          if (form < 1 && radius + seed * .3 > form * 1.75) continue;
          const spark = tone > .1 && random(i + Math.floor(time * .55 + seed * 7)) < sparkDensity;
          const wave = Math.sin(time * 2 + radius * 12 + seed * 4);
          // On paper the top plates catch light and the logo and vents hold ink.
          const shade = light ? 1.1 - .82 * tone : tone;
          ctx.globalAlpha = led || spark ? .99 : Math.min(1, shade * (.8 + .2 * seed + .07 * wave));
          ctx.fillStyle = led ? ledColor : spark ? sparks[i % sparks.length] : ink;
          scale = led ? .9 : light && tone < .1 ? .89 : .76;
        } else {
          if (!moving && presence <= .01 && seed > .085) continue;
          const d2 = ((px - pointerX) ** 2 + (py - pointerY) ** 2) / (pointerRadius * pointerRadius);
          const near = presence > .01 && d2 < 5 ? presence * Math.exp(-d2) : 0;
          const trail = dye + (seed - .5) * .35 > .3;
          if (!trail && seed > .085 + .5 * near) continue;
          const sideFade = smooth(Math.min(px, width - px) / (width * .12));
          if (trail) {
            // Keep a gutter even at peak density so a fast stroke stays pixelated.
            scale = .39 + .34 * smooth((dye - .3) / .6);
            ctx.globalAlpha = form * opacity.stroke * sideFade * smooth((dye - .22) / .38) * (dye > .62 ? .39 : .24);
          } else {
            scale = .24 + .38 * near;
            ctx.globalAlpha = pattern * opacity.pattern * sideFade * (.08 + .035 * Math.sin(time * 1.2 + col + row) + .27 * near);
          }
          ctx.fillStyle = ink;
        }
        ctx.fillRect(px - dx * scale / 2, py - dy * scale / 2, dx * scale, dy * scale);
      }
    };
    const resize = () => {
      if (width === canvas.clientWidth && height === canvas.clientHeight &&
          canvas.width === Math.round(width * Math.min(devicePixelRatio, 2))) return;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const dpr = Math.min(devicePixelRatio, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cell = Math.max(5, Math.min(10, width / 72, height / 101));
      mask.width = Math.max(1, Math.round(width / (.7 * cell)));
      mask.height = Math.max(1, Math.round(height / cell));
      dx = width / mask.width;
      dy = height / mask.height;
      seeds = Float32Array.from({ length: mask.width * mask.height }, (_, i) => random(i));
      flow = undefined;
      if (visible || reduced) draw(performance.now());
    };
    const tick = (now: number) => {
      if (now - last >= 15) draw(now);
      frame = requestAnimationFrame(tick);
    };
    const point = (event: PointerEvent) => {
      if (!visible || event.pointerType !== 'mouse' || !width || !height) return;
      // Touch-only visits never need the fluid solver or its lookup table.
      if (!flow) {
        const grid = createPointerFlow(width, height);
        indices = Uint32Array.from(seeds, (_, i) =>
          grid.index((i % mask.width + .5) * dx, (Math.floor(i / mask.width) + .5) * dy));
        flow = grid;
      }
      inside = true;
      pointerX = event.clientX;
      pointerY = event.clientY;
      flow.move(pointerX, pointerY);
      targetX = event.clientX * 2 / innerWidth - 1;
      targetY = event.clientY * 2 / innerHeight - 1;
    };
    const reset = () => {
      inside = false;
      targetX = targetY = 0;
      flow?.leave();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    resize();
    const theme = new MutationObserver(() => {
      palette = landingPalette(canvas);
      if (visible || reduced) draw(performance.now());
    });
    theme.observe(root, { attributeFilter: ['data-light'] });
    const observer = reduced ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      cancelAnimationFrame(frame);
      if (visible) frame = requestAnimationFrame(tick);
      else {
        reset();
        presence = 0;
        flow?.clear();
        ctx.clearRect(0, 0, width, height);
      }
    });
    observer?.observe(anchor);
    if (!reduced) window.addEventListener('pointermove', point, { passive: true });
    document.documentElement.addEventListener('pointerleave', reset);
    window.addEventListener('blur', reset);
    return () => {
      cancelAnimationFrame(frame);
      theme.disconnect();
      observer?.disconnect();
      resizeObserver.disconnect();
      window.removeEventListener('pointermove', point);
      document.documentElement.removeEventListener('pointerleave', reset);
      window.removeEventListener('blur', reset);
    };
  }, [reduced]);

  return <>
    <div className="emblem-flight" ref={flight} />
    <canvas ref={ref} className="landing-emblem" aria-hidden="true"><OpsPilotMark /></canvas>
  </>;
}
