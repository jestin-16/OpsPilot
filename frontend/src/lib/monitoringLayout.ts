import { findOrGenerateResponsiveLayout, type Layout, type LayoutItem, type ResponsiveLayouts } from 'react-grid-layout';

export const breakpoints = { lg: 1200, md: 996, sm: 768, xs: 480, xxs: 0 };
export const columns = { lg: 12, md: 10, sm: 6, xs: 4, xxs: 2 };

function defaultLayout(cols: number): Layout {
  const items: LayoutItem[] = [];
  let y = 0;
  function row(ids: string[], h: number) {
    const cells = cols < 6 ? 1 : ids.length;
    ids.forEach((i, index) => {
      const column = index % cells;
      const x = Math.round(column * cols / cells);
      const end = Math.round((column + 1) * cols / cells);
      items.push({ i, x, y, w: end - x, h });
      if (column === cells - 1) y += h;
    });
  }
  row(['kpi-health', 'kpi-requests', 'kpi-errors'], 3);
  row(['chart-cpu', 'chart-memory', 'chart-network'], 5);
  row(['chart-volume'], 5);
  row(['log-terminal'], 10);
  row(['github-commits'], 8);
  return items;
}

export function monitoringLayouts(saved: ResponsiveLayouts = {}): ResponsiveLayouts {
  const layouts = { ...saved };
  const lg = defaultLayout(columns.lg);
  for (const breakpoint of Object.keys(columns) as (keyof typeof columns)[]) {
    const cols = columns[breakpoint];
    const current = saved[breakpoint];
    if (current) {
      // Older versions persisted the library's automatic layout even without user edits.
      const legacy = findOrGenerateResponsiveLayout({ lg }, breakpoints, breakpoint, 'lg', cols, 'vertical');
      const unchanged = current.length === legacy.length && legacy.every(({ i, x, y, w, h }) =>
        current.some(item => item.i === i && item.x === x && item.y === y && item.w === w && item.h === h));
      if (!unchanged) continue;
    }
    layouts[breakpoint] = defaultLayout(cols);
  }
  return layouts;
}
