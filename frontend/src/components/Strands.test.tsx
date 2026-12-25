import { render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Strands } from './Strands';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mockCanvas(reducedMotion: boolean) {
  const drawArrays = vi.fn();
  const uniform3fv = vi.fn();
  // Stub shader setup so the tests can drive the frame loop without a GPU.
  const gl = new Proxy({ drawArrays, uniform3fv, getExtension: () => null }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => true),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as unknown as WebGL2RenderingContext);
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  vi.spyOn(window, 'matchMedia').mockReturnValue({ ...media, matches: reducedMotion });
  vi.stubGlobal('IntersectionObserver', undefined);
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined; });
  const tick = (time: number) => {
    const next = frame;
    frame = undefined;
    next?.(time);
  };
  return { drawArrays, uniform3fv, tick };
}

it('reuses the palette across animation frames and refreshes it after a theme change', () => {
  const { drawArrays, uniform3fv, tick } = mockCanvas(false);
  const { rerender, unmount } = render(<Strands />);
  tick(16);
  rerender(<Strands />);
  tick(32);
  expect(drawArrays).toHaveBeenCalledTimes(2);
  expect(uniform3fv).toHaveBeenCalledTimes(1);
  rerender(<Strands lightMode colors={['#ffffff']} />);
  tick(48);
  expect(uniform3fv).toHaveBeenCalledTimes(2);
  unmount();
  tick(64);
  expect(drawArrays).toHaveBeenCalledTimes(3);
});

it('draws one static frame per theme with reduced motion enabled', () => {
  const { drawArrays, tick } = mockCanvas(true);
  const { rerender } = render(<Strands />);
  tick(16);
  tick(32);
  expect(drawArrays).toHaveBeenCalledTimes(1);
  rerender(<Strands lightMode />);
  tick(48);
  tick(64);
  expect(drawArrays).toHaveBeenCalledTimes(2);
});
