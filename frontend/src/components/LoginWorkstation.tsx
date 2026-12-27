import { memo, useId } from 'react';
import './LoginWorkstation.css';

type WorkstationState = 'idle' | 'busy' | 'error';

// Positions and edge lengths use the same 148 × 90 grid as the illustration.
const particles = [
  { x: 32, y: 24, size: 2.4 },
  { x: 110, y: 36, size: 2.8 },
  { x: 9, y: 19, size: 3.6 },
  { x: 36, y: 6, size: 1.6 },
  { x: 136, y: 13, size: 2.4 },
  { x: 121, y: 51, size: 1.8 },
  { x: 138, y: 60, size: 3.4 },
];

// A larger relative of the pixel computer in the landing page's workspace illustration.
export const LoginWorkstation = memo(function LoginWorkstation({ state }: { state: WorkstationState }) {
  return (
    <div className="login-station" data-state={state} aria-hidden="true">
      <div className="station-particles">
        {particles.map(({ x, y, size }, i) => (
          <span key={x} style={{
            left: `${x / 148 * 100}%`, top: `${y / 90 * 100}%`, width: `${size / 148 * 100}%`,
            animationDelay: `${-i * 1.7}s`, animationDuration: `${4 + i % 3}s`,
          }} />
        ))}
      </div>
      <WorkstationArt state={state} />
    </div>
  );
});

function WorkstationArt({ state }: { state: WorkstationState }) {
  const screen = useId();
  const scanlines = useId();

  return (
    <svg viewBox="0 0 148 90" width="100%" height="100%"
      shapeRendering="crispEdges" fill="var(--outline)">
      <defs>
        <radialGradient id={screen}>
          <stop stopColor="#234f42" />
          <stop offset="1" stopColor="#0e2823" />
        </radialGradient>
        <pattern id={scanlines} width="2" height="2" patternUnits="userSpaceOnUse">
          <path fill="#091916" opacity=".23" d="M0 0h2v1H0z" />
        </pattern>
      </defs>

      {/* Desk shadow and activity sparks */}
      <g className="station-desk">
        <path fill="var(--auth-ink)" opacity=".08" d="M15 71h18v-2h74v3h12v3h13v3h-7v2h-23v4H84v2H51v-2H38v-4H23v-2H8v-3h7z" />
        <path fill="var(--auth-accent)" d="M29 9h2v4h4v2h-4v4h-2v-4h-4v-2h4zM130 43h2v3h3v2h-3v3h-2v-3h-3v-2h3z" />
        <path fill="var(--auth-line)" d="M7 46h2v2H7zM15 9h1v1h-1zM126 33h1v1h-1z" />

        {/* Potted plant */}
        <path fill="var(--leaf)" d="M24 56V45h-4v-3h-3v-5h-2v-7h5v2h3v3h2v9h2v-6h3v-3h7v6h-2v3h-3v2h-5v6h2v-3h3v-2h7v4h-3v2h-5v3zM23 56h-4v-3h-5v-2h-3v-5h6v1h3v2h3z" />
        <path fill="var(--sprout)" d="M15 30h5v2h3v3h2v6h-2v-4h-3v-3h-3v-2h-2zM27 42v-4h3v-3h7v2h-4v2h-3v3zM11 46h6v1h3v2h-6v-1h-3zM29 52v-3h3v-2h7v2h-5v1h-3v2z" />
        <path d="M13 55h23v7h-2v7h-2v5H17v-5h-2v-7h-2z" />
        <path fill="var(--shade)" d="M15 57h19v3H15zM17 62h15v6h-2v4H19v-4h-2z" />
        <path fill="var(--shell)" d="M15 57h15v3H15zM17 63h11v5h-1v4h-8v-4h-2z" />
      </g>

      {/* CRT housing, inset glass and vents */}
      <path d="M49 6h49v2h4v2h3v39h-3v3h-6v3H51v-3h-5v-3h-2V10h2V8h3z" />
      <path fill="var(--shade)" d="M49 8h48v2h4v2h2v36h-3v2H49v-2h-3V11h3z" />
      <path fill="var(--shell)" d="M49 8h45v2h2v38H48v-2h-2V11h3z" />
      <path fill="var(--highlight)" d="M49 8h44v1H49v2h-2v34h-1V11h1V9h2z" />
      <path fill="var(--recess)" d="M98 16h4v1h-4zM98 19h4v1h-4zM98 22h4v1h-4zM98 25h4v1h-4zM98 28h4v1h-4zM98 31h4v1h-4z" />
      <path fill="var(--recess)" d="M52 12h38v2h3v26h-2v2H51v-2h-2V14h3z" />
      <path fill="var(--highlight)" d="M92 16h1v24h-2v2H51v-1h39v-2h2z" />
      <path d="M53 13h36v2h2v23h-2v2H53v-2h-2V15h2z" />
      <path fill={`url(#${screen})`} d="M54 15h34v2h1v20h-2v1H55v-1h-2V17h1z" />
      <path fill="#91f6cb" opacity=".16" d="M55 17h9v1h-8v4h-1zM86 32h1v4h-4v-1h3z" />
      <g className="station-dust" fill="var(--phosphor)" shapeRendering="auto">
        <path d="M56 29h1v1h-1zM68 23h.7v.7H68zM84 32h1v1h-1z" />
        <path d="M59 34h.8v.8H59zM73 25h.7v.7H73zM85 25h1v1h-1z" />
      </g>

      <g className="station-face" fill="var(--phosphor)">
        <path className="station-eyes" d="M62 21h3v6h-3zM77 21h3v6h-3z" />
        <path className="station-lids" d="M60 25h7v2h-7zM75 25h7v2h-7z" />
        {state === 'error'
          ? <path d="M66 32h2v-2h6v2h2v2h-2v-2h-6v2h-2z" />
          : <path d="M66 29h2v2h6v-2h2v3h-2v1h-6v-1h-2z" />}
        <path opacity=".46" d="M58 28h5v1h-5zM79 28h5v1h-5z" />
      </g>
      <path fill={`url(#${scanlines})`} d="M53 16h36v22H53z" />
      <path fill="var(--recess)" d="M51 44h2v2h-2zM54 44h2v2h-2zM57 44h2v2h-2z" />
      <path d="M84 44h7v2h-7z" />
      <path fill="#50e9aa" d="M85 44h4v1h-4z" />

      {/* Server chassis and port lights */}
      <path d="M41 53h64v2h3v13h-3v2h-5v2h-8v-2H55v2h-8v-2h-6v-2h-2V55h2z" />
      <path fill="var(--shade)" d="M41 55h63v2h2v10h-3v1H41z" />
      <path fill="var(--shell)" d="M41 55h57v11H41z" />
      <path fill="var(--highlight)" d="M41 55h57v1H41z" />
      <path fill="var(--recess)" d="M100 59h5v1h-5zM100 62h5v1h-5zM100 65h5v1h-5z" />
      <path d="M45 58h49v7H45z" />
      <path fill="var(--recess)" d="M47 60h2v3h-2zM51 60h2v3h-2zM55 60h2v3h-2zM59 60h2v3h-2zM63 60h2v3h-2zM67 60h2v3h-2z" />
      <path fill="#f5b56c" d="M79 60h3v3h-3z" />
      <path className="station-led" fill="#59ecb1" d="M84 60h3v3h-3z" />
      <path fill="#59ecb1" d="M89 60h3v3h-3z" />

      {/* Keyboard and wired mouse */}
      <path d="M45 73h50v2h2v3h2v2h2v5H39v-5h2v-2h2v-3h2z" />
      <path fill="var(--shade)" d="M47 75h46v2h2v2h2v2h2v2H41v-2h2v-2h2v-2h2z" />
      <path fill="var(--shell)" d="M47 75h46v2h2v2h2v2H43v-2h2v-2h2z" />
      <path stroke="var(--recess)" strokeDasharray="3 1" d="M48 76.5h44M46 78.5h48M44 80.5h14M81 80.5h15" />
      <path fill="var(--recess)" d="M61 80h18v1H61z" />
      <g className="station-desk">
        <path fill="none" stroke="var(--recess)" strokeWidth="2" d="M108 60h10v2h3v4h-3v2h-5v2h-2v4" />
        <path d="M107 73h9v2h2v2h2v5h-15v-7h2z" />
        <path fill="var(--shade)" d="M107 75h8v2h2v2h1v1h-11z" />
        <path fill="var(--shell)" d="M107 75h7v2h2v2h-9z" />
        <path fill="var(--recess)" d="M110 75h1v2h-1z" />
      </g>

      {/* Terminal prompt */}
      <g className="station-bubble">
        <path d="M102 2h23v2h3v2h2v15h-2v2h-3v2h-15v2h-3v2h-5v-6h-3v-2h-2V6h2V4h3z" />
        <path fill="var(--bubble)" d="M103 4h21v2h3v2h1v12h-2v1h-2v2h-15v2h-3v2h-2v-6h-3v-1h-2V7h2V6h2z" />
        {state === 'busy' ? (
          <path className="station-led" d="M105 12h3v3h-3zM112 12h3v3h-3zM119 12h3v3h-3z" />
        ) : state === 'error' ? (
          <path d="M112 7h3v8h-3zM112 17h3v3h-3z" />
        ) : (
          <>
            <g className="station-prompt">
              <path d="M105 8h3v2h2v2h2v3h-2v2h-2v2h-3v-3h2v-2h2v-1h-2v-2h-2z" />
              <path className="station-cursor" d="M114 17h8v2h-8z" />
            </g>
            <path className="station-lock" fillRule="evenodd" d="M110 7h7v2h2v3h1v8h-13v-8h1V9h2zM111 9v3h5V9zM112 14v4h3v-4z" />
          </>
        )}
      </g>
    </svg>
  );
}
