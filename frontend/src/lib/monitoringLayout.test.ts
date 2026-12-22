import { describe, expect, it } from 'vitest';
import { findOrGenerateResponsiveLayout } from 'react-grid-layout';
import { breakpoints, columns, monitoringLayouts } from './monitoringLayout';

describe('monitoring grid', () => {
  it.each(Object.entries(columns))('fills each row at %s without overlapping cards', (key, cols) => {
    const layout = monitoringLayouts()[key]!;
    expect(layout).toHaveLength(9);
    for (let y = 0; y < Math.max(...layout.map(item => item.y + item.h)); y++) {
      const row = layout.filter(item => y >= item.y && y < item.y + item.h);
      const occupied = row.flatMap(({ x, w }) => Array.from({ length: w }, (_, i) => x + i));
      expect(occupied.sort((a, b) => a - b)).toEqual(Array.from({ length: cols }, (_, i) => i));
    }
  });

  it('repairs cached automatic placements and keeps manually moved widgets', () => {
    const { lg, sm } = monitoringLayouts();
    const legacy = findOrGenerateResponsiveLayout({ lg }, breakpoints, 'sm', 'lg', columns.sm, 'vertical');
    expect(legacy).not.toEqual(sm);
    expect(monitoringLayouts({ lg, sm: legacy }).sm).toEqual(sm);
    const edited = legacy.map(item => item.i === 'kpi-health' ? { ...item, x: 1 } : item);
    expect(monitoringLayouts({ lg, sm: edited }).sm).toEqual(edited);
  });
});
