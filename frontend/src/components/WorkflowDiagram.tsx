import type { CapabilityId } from './PlatformSection';

// Small schematic previews use the same pixel motif as the hero.
export function WorkflowDiagram({ view }: { view: CapabilityId }) {
  return (
    <svg className="workflow-diagram" viewBox="0 0 280 108" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
      {view === 'deployments' && <>
        <path className="workflow-trace" pathLength="1" d="M18 73H262M54 73C91 73 76 31 109 31H158C193 31 178 73 213 73" />
        {[54, 128, 213].map(x => <circle cx={x} cy="73" r="6" fill="var(--inset)" key={x} />)}
        <circle cx="109" cy="31" r="6" fill="var(--inset)" />
        <circle cx="158" cy="31" r="7" fill="var(--accent)" stroke="none" />
      </>}
      {view === 'infrastructure' && [0, 1, 2].map(col => (
        <g key={col} transform={`translate(${32 + col * 78} 20)`}>
          {[0, 1, 2].map(row => (
            <g key={row} transform={`translate(0 ${row * 24})`}>
              <rect width="60" height="18" rx="4" strokeOpacity=".65" />
              <path d="M8 9H29" strokeDasharray="2 2" />
              <circle cx="50" cy="9" r="2.5" stroke="none" fill={col === row ? 'var(--accent)' : 'currentColor'} />
            </g>
          ))}
        </g>
      ))}
      {view === 'logs' && [120, 164, 108, 147, 97].map((length, row) => (
        <g key={row} transform={`translate(28 ${row * 17 + 20})`} stroke={row === 2 ? 'var(--accent)' : 'currentColor'}>
          <path d="M0 0H37" strokeWidth="4" strokeDasharray="3 3" opacity=".55" />
          <path d={`M57 0h${length}`} strokeWidth="5" strokeDasharray="12 3 24 3 5 3" />
        </g>
      ))}
      {view === 'access' && <>
        <path className="workflow-trace" pathLength="1" d="M62 23H98L140 54H217M62 54H140L98 85H62" />
        {[23, 54, 85].map(y => <circle cx="52" cy={y} r="9" key={y} />)}
        <rect x="206" y="44" width="30" height="24" rx="4" stroke="var(--accent)" fill="var(--inset)" />
        <path d="M213 44v-5a8 8 0 0 1 16 0v5M221 53v7" stroke="var(--accent)" />
      </>}
    </svg>
  );
}
