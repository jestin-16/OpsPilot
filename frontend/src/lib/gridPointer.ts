// Small illustrations react locally. Let cells contract in place on exit.
export function trackGridPointer(canvas: HTMLCanvasElement, surface: HTMLElement) {
  let x = 0, y = 0, amount = 0, target = 0;
  const leave = () => { target = 0; };
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    const rect = canvas.getBoundingClientRect();
    x = event.clientX - rect.left;
    y = event.clientY - rect.top;
    target = Number(x >= 0 && x <= rect.width && y >= 0 && y <= rect.height);
  };
  surface.addEventListener('pointermove', move, { passive: true });
  surface.addEventListener('pointerleave', leave);
  window.addEventListener('blur', leave);
  return {
    advance(dt: number) {
      amount += (target - amount) * Math.min(1, dt * 6);
    },
    strength(px: number, py: number, cell: number) {
      if (amount < .01) return 0;
      const distance = ((px - x) ** 2 + (py - y) ** 2) / (49 * cell * cell);
      return distance > 6 ? 0 : amount * Math.exp(-distance);
    },
    dispose() {
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', leave);
    },
  };
}
