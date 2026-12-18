import { OpsPilotMark } from './OpsPilotLogo';

// Batch the pixels by tone so a layer can move without animating thousands of nodes.
function buildPlate(layer: number) {
  const paths = Array<string>(7).fill('');
  for (let row = -13; row <= 16; row++) {
    for (let col = -27; col <= 27; col++) {
      const distance = Math.abs(col) + Math.abs(row) * 2;
      const side = row > 0 && distance > 27;
      if (distance > (side ? 33 : 27)) continue;
      const noise = Math.abs(Math.sin(row * 43 + col * 17 + layer * 13));
      const tone = noise > .998 && layer !== 0 ? 6 : side
        ? (col < 0 ? 2 : 1)
        : Math.max(0, (layer === 0 ? 5 : 4 - layer) - (noise < .4 ? 1 : 0));
      paths[tone] += `M${col * 6 - 2.35} ${row * 6 - 2.35}h4.7v4.7h-4.7Z`;
    }
  }
  return paths;
}
const plates = [2, 1, 0].map(buildPlate);
const dust = Array.from({ length: 310 }, (_, i) => {
  const x = 178 + (i * 71 % 274);
  const y = Math.sin(i * 41) * (138 - (x - 178) * .3);
  return `M${i % 2 ? x : -x} ${Math.round(y)}h2v2h-2Z`;
});

export function LandingEmblem() {
  return (
    <svg className="landing-emblem" viewBox="-460 -166 920 332" aria-hidden="true" focusable="false">
      <path d={dust.join('')} fill="currentColor" opacity=".24" />
      <path d={dust.filter((_, i) => i % 11 === 0).join('')} fill="var(--accent)" />
      {plates.map((plate, i) => (
        <g key={i} transform={`translate(0 ${(1 - i) * 59 - 8})`}>
          <g className={`emblem-layer emblem-layer-${i}`}>
            <path fill="var(--canvas)" d="M-163 0 L0 -82 L163 0 V18 L0 99 L-163 18 Z" />
            {plate.map((path, tone) => path && (
              <path key={tone} fill={tone === 6 ? 'var(--accent)' : 'currentColor'} opacity={tone === 6 ? 1 : .14 + tone * .16} d={path} />
            ))}
            {i === 2 && <g transform="matrix(.82 .41 -.82 .41 0 -44)"><OpsPilotMark size={106} color="var(--canvas)" /></g>}
          </g>
        </g>
      ))}
    </svg>
  );
}
