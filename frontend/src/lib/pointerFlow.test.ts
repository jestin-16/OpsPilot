import { describe, expect, it } from 'vitest';
import { createPointerFlow } from './pointerFlow';

describe('landing pointer flow', () => {
  it('does not draw a stroke from the origin or across a pointer exit', () => {
    const flow = createPointerFlow(800, 500);
    flow.move(120, 50);
    flow.advance(1 / 60);
    flow.leave();
    flow.move(650, 410);
    flow.advance(1 / 60);
    expect(flow.ink.some(Boolean)).toBe(false);
  });

  it('moves ink with the mouse, then fades it after the pointer stops', () => {
    const flow = createPointerFlow(800, 500);
    flow.move(300, 250);
    flow.move(316, 250);
    flow.advance(1 / 60);
    const i = flow.index(316, 250);
    expect(flow.horizontal[i]).toBeGreaterThan(0);
    expect(flow.ink[i]).toBeGreaterThan(.3);
    const peak = Math.max(...flow.ink);
    flow.advance(1 / 60);
    expect(Math.max(...flow.ink)).toBeLessThan(peak);
    expect(Math.max(...flow.ink)).toBeGreaterThan(.2);
    flow.advance(3);
    expect(flow.ink.some(Boolean)).toBe(false);
    expect(flow.horizontal.some(Boolean)).toBe(false);
  });
});
