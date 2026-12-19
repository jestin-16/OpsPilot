const smooth = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

// The field follows the sticky section as it leaves the screen. A pointer
// stroke stays brighter near the artwork than the surrounding idle pixels.
export function particleRow(y: number, height: number, bottom: number, turn: number, center: number, size: number) {
  const depth = (y + Math.max(0, height - bottom)) / height;
  const soft = (1 - smooth((depth - .18) / .82)) ** 1.35;
  const visibility = (1 - .55 * turn) * smooth((y - 48) / 112) * smooth(bottom / height);
  // Even a tall emblem must leave the bottom edge clear of pointer trails.
  const belowArt = smooth(Math.max(((y - center) / size - .58) / .23, (depth - .82) / .18));
  return {
    pattern: visibility * soft,
    stroke: visibility * (1 - (1 - soft) * belowArt),
  };
}

// Simulate a low-resolution velocity field and a fading scalar field. The
// display samples these separately so the tiles stay aligned as the ink moves.
export function createPointerFlow(width: number, height: number) {
  const density = Math.min(128 / Math.min(width, height), 240 / Math.max(width, height));
  const cols = Math.max(8, Math.round(width * density));
  const rows = Math.max(8, Math.round(height * density));
  const stride = cols + 2; // one boundary cell on each side
  const field = () => new Float32Array(stride * (rows + 2));
  let u = field(), v = field(), ink = field();
  let nextU = field(), nextV = field(), nextInk = field();
  const curl = field(), divergence = field();
  let pressure = field(), scratch = field();
  let x = 0, y = 0, lastX = 0, lastY = 0, active = false, remaining = 0;

  function move(px: number, py: number) {
    x = px * cols / width + .5;
    y = py * rows / height + .5;
    if (!active) { lastX = x; lastY = y; }
    active = true;
  }

  function inject() {
    const dx = x - lastX, dy = y - lastY;
    lastX = x;
    lastY = y;
    const distance = Math.hypot(dx, dy) / density;
    if (!active || distance <= .2) return;
    remaining = 2.5;
    const radius = rows * .045, spread = rows * .032;
    const amount = Math.min(.85, .12 + distance * .035);
    const force = Math.min(22, 600 / Math.hypot(dx, dy));
    // Interpolate short gaps between mouse events on lower refresh rate displays.
    const stamps = Math.min(6, Math.ceil(distance / (height * .025)));
    for (let k = 0; k < stamps; k++) {
      const cx = x - dx * k / stamps, cy = y - dy * k / stamps;
      const left = Math.max(1, Math.floor(cx - 3 * radius));
      const right = Math.min(cols, Math.ceil(cx + 3 * radius));
      const top = Math.max(1, Math.floor(cy - 3 * radius));
      const bottom = Math.min(rows, Math.ceil(cy + 3 * radius));
      for (let j = top; j <= bottom; j++) {
        for (let i = left; i <= right; i++) {
          const p = j * stride + i;
          const d2 = (i - cx) ** 2 + (j - cy) ** 2;
          const impulse = force * Math.exp(-d2 / (radius * radius)) / stamps;
          u[p] += dx * impulse;
          v[p] += dy * impulse;
          ink[p] = Math.min(2, ink[p] + amount * Math.exp(-d2 / (spread * spread)));
        }
      }
    }
  }

  // Preserve the small curls along a fast stroke before removing divergence.
  function project(dt: number) {
    const s = stride, end = (rows + 1) * s;
    for (let start = s; start < end; start += s) {
      for (let i = start + 1; i <= start + cols; i++) {
        curl[i] = .5 * (v[i + 1] - v[i - 1] - u[i + s] + u[i - s]);
      }
    }
    for (let start = s; start < end; start += s) {
      for (let i = start + 1; i <= start + cols; i++) {
        const gx = Math.abs(curl[i + 1]) - Math.abs(curl[i - 1]);
        const gy = Math.abs(curl[i + s]) - Math.abs(curl[i - s]);
        const strength = dt * 16 * curl[i] / (Math.sqrt(gx * gx + gy * gy) + .0001);
        u[i] = Math.max(-1000, Math.min(1000, u[i] + gy * strength));
        v[i] = Math.max(-1000, Math.min(1000, v[i] - gx * strength));
      }
    }
    for (let start = s; start < end; start += s) {
      for (let i = start + 1; i <= start + cols; i++) {
        divergence[i] = .5 * (u[i + 1] - u[i - 1] + v[i + s] - v[i - s]);
        pressure[i] *= .8;
      }
    }
    for (let pass = 0; pass < 14; pass++) {
      for (let start = s; start < end; start += s) {
        for (let i = start + 1; i <= start + cols; i++) {
          scratch[i] = .25 * (pressure[i - 1] + pressure[i + 1] + pressure[i - s] + pressure[i + s] - divergence[i]);
        }
      }
      const temp = scratch;
      scratch = pressure;
      pressure = temp;
    }
    for (let start = s; start < end; start += s) {
      for (let i = start + 1; i <= start + cols; i++) {
        u[i] -= .5 * (pressure[i + 1] - pressure[i - 1]);
        v[i] -= .5 * (pressure[i + s] - pressure[i - s]);
      }
    }
  }

  function sample(values: Float32Array, i: number, fx: number, fy: number) {
    const top = values[i] + fx * (values[i + 1] - values[i]);
    const bottom = values[i + stride] + fx * (values[i + stride + 1] - values[i + stride]);
    return top + (bottom - top) * fy;
  }

  function clear() {
    active = false;
    remaining = 0;
    u.fill(0);
    v.fill(0);
    ink.fill(0);
    pressure.fill(0);
  }

  function advance(seconds: number) {
    inject();
    if (remaining <= 0 || seconds <= 0) return;
    remaining -= seconds;
    if (remaining <= 0) { clear(); return; }
    const dt = Math.min(1 / 30, seconds);
    project(dt);
    const drag = Math.exp(-.9 * dt), fade = Math.exp(-1.25 * dt);
    // Backtrace each cell through the flow and interpolate the previous frame.
    for (let row = 1; row <= rows; row++) {
      for (let col = 1; col <= cols; col++) {
        const i = row * stride + col;
        const sx = Math.max(.5, Math.min(cols + .5, col - dt * u[i]));
        const sy = Math.max(.5, Math.min(rows + .5, row - dt * v[i]));
        const ix = Math.floor(sx), iy = Math.floor(sy);
        const source = iy * stride + ix;
        const fx = sx - ix, fy = sy - iy;
        nextU[i] = drag * sample(u, source, fx, fy);
        nextV[i] = drag * sample(v, source, fx, fy);
        nextInk[i] = fade * sample(ink, source, fx, fy);
      }
    }
    [u, nextU] = [nextU, u];
    [v, nextV] = [nextV, v];
    [ink, nextInk] = [nextInk, ink];
  }

  return {
    move, advance, clear, leave() { active = false; },
    index(px: number, py: number) {
      return (1 + Math.floor(py * rows / height)) * stride + 1 + Math.floor(px * cols / width);
    },
    warp: .05 / density,
    get moving() { return remaining > 0; },
    get horizontal() { return u; },
    get vertical() { return v; },
    get ink() { return ink; },
  };
}
