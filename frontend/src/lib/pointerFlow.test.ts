import { describe, expect, it } from 'vitest';
import { createPointerFlow, particleRow } from './pointerFlow';

describe('landing pointer flow', () => {
  it('does not draw a stroke from the origin or across a pointer exit', () => {
    const flow = createPointerFlow(800, 500);
    flow.move(120, 50);
    flow.advance(1 / 60);
    flow.leave();
    flow.move(650, 410);
    flow.advance(1 / 60);
    expect(flow.moving).toBe(false);
    expect(flow.ink.some(Boolean)).toBe(false);
  });

  it('moves ink with the mouse, then fades it after the pointer stops', () => {
    const flow = createPointerFlow(800, 500);
    flow.move(300, 250);
    flow.move(316, 250);
    flow.advance(1 / 60);
    const i = flow.index(316, 250);
    expect(flow.moving).toBe(true);
    expect(flow.horizontal[i]).toBeGreaterThan(0);
    expect(flow.ink[i]).toBeGreaterThan(.3);
    const peak = Math.max(...flow.ink);
    flow.advance(1 / 60);
    expect(Math.max(...flow.ink)).toBeLessThan(peak);
    expect(Math.max(...flow.ink)).toBeGreaterThan(.2);
    flow.advance(3);
    expect(flow.moving).toBe(false);
    expect(flow.ink.some(Boolean)).toBe(false);
    expect(flow.horizontal.some(Boolean)).toBe(false);
  });
});

describe('landing particle fade', () => {
  it('dims both the pattern and fast strokes as the emblem moves into the walkthrough', () => {
    const row = (turn: number) => particleRow(180, 1000, 2500, turn, 500, 600);
    expect(row(0).pattern).toBe(1);
    expect(row(.5).pattern).toBeCloseTo(.725);
    expect(row(1).pattern).toBeCloseTo(.45);
    expect(row(0).stroke).toBe(1);
    expect(row(.5).stroke).toBeCloseTo(.725);
    expect(row(1).stroke).toBeCloseTo(.45);
  });

  it('tapers below the artwork and leaves no strokes over the next section', () => {
    const row = (y: number, bottom = 1000) => particleRow(y, 1000, bottom, 1, bottom - 500, 600);
    expect(row(48).stroke).toBe(0);
    expect(row(500).stroke).toBeCloseTo(.45);
    expect(row(950).stroke).toBeLessThan(row(900).stroke);
    expect(row(1000).stroke).toBe(0);
    expect(particleRow(1000, 1000, 1000, 1, 500, 900).stroke).toBe(0);
    expect(row(200, 500).pattern).toBeLessThan(row(200).pattern);
    expect(row(510, 500)).toEqual({ pattern: 0, stroke: 0 });
    expect(row(200, 0)).toEqual({ pattern: 0, stroke: 0 });
  });
});
