import { useId } from 'react';

// All artwork uses the landing theme's ink and paper, including the gaps between pixels.
const drawings = {
  release: (
    <>
      <path d="M10 1h4v1h2v1h2v1h2v1h2v8h-2v1h-2v1h-2v1h-2v1h-4v-1H8v-1H6v-1H4v-1H2V5h2V4h2V3h2V2h2z"/>
      <path fill="var(--art-light)" d="M10 2h4v1h2v1h2v1h2v1h-2v1h-2v1h-2v1h-4V8H8V7H6V6H4V5h2V4h2V3h2z"/>
      <path fill="var(--art-shade)" d="M3 7h2v1h2v1h2v1h2v6H9v-1H7v-1H5v-1H3z"/>
      <path fill="var(--led)" d="M17 10h2v2h-2zM8 3h2v1h2v1h2v1h2v1h2v3h-2V8h-2V7h-2V6h-2V5H8z"/>
      <path d="M2 15h2v1h2v1h2v1h2v1h4v-1h2v-1h2v-1h2v-1h2v2h-2v1h-2v1h-2v1h-2v1h-4v-1H8v-1H6v-1H4v-1H2z"/>
    </>
  ),
  health: (
    <>
      <path d="M4 3h6v2h4V3h6v2h2v2h1v5h-2v2h-2v2h-2v2h-2v2h-2v2h-2v-2H9v-2H7v-2H5v-2H3v-2H1V7h1V5h2z"/>
      <path fill="var(--art-shade)" d="M4 5h5v2H4v3H3V7h1z"/>
      <path fill="var(--art-signal)" d="M0 11h7V9h2V6h2v3h1v3h1v3h1v-4h2V9h2v2h6v2h-7v-1h-1v3h-1v2h-3v-2h-1v-3h-1v-2H9v2H8v1H0z"/>
    </>
  ),
  console: (
    <>
      <path d="M2 4h12v2H3v12h18v-8h2v9h-2v1H3v-1H1V5h1z"/>
      <path fill="var(--art-light)" d="M3 6h11v2H3z"/>
      <path d="M5 9h2v1h1v1h1v3H8v1H7v1H5v-2h1v-1h1v-1H6v-1H5zM11 14h5v2h-5z"/>
      <path fill="var(--accent)" d="M18 1h2v2h1v1h2v2h-2v1h-1v2h-2V7h-1V6h-2V4h2V3h1z"/>
    </>
  ),
  rocket: (
    <>
      <path d="M14 2h8v8h-1v2h-2v2h-1v5h-2v1h-2v1h-2v-6H9v-3H3v-2h1V8h1V6h5V5h2V3h2z"/>
      <path fill="var(--art-light)" d="M14 4h6v6h-1v1h-2v2h-3v1h-2v-2h-2v-2h1V7h2V5h1z"/>
      <path d="M15 6h3v3h-3zM4 3h1v1H4zM20 18h1v1h-1z"/>
      <path fill="var(--accent)" d="M7 14h2v1h1v2H9v2H7v1H5v1H3v-2h1v-2h1v-2h2z"/>
    </>
  ),
  workspace: (
    <>
      <path fill="var(--art-light)" d="M10 48h49v1h6v4h-6v2H13v-2H6v-3h4z"/>
      {/* Computer case, screen and status lights */}
      <path d="M18 12h29v2h2v29h-2v3H18v-3h-2V14h2z"/>
      <path fill="var(--art-shade)" d="M18 14h29v28H18zM21 43h23v2H21z"/>
      <path fill="var(--art-light)" d="M18 14h25v27H18z"/>
      <path fill="var(--canvas)" d="M18 14h25v1H19v25h-1z"/>
      <path fill="var(--art-screen)" d="M22 17h17v1h1v15h-1v1H22v-1h-1V18h1z"/>
      <path d="M32 37h8v1h-8zM45 31h1v7h-1z"/>
      <path fill="var(--led)" d="M24 37h2v2h-2zM26 22h2v4h-2zM33 22h2v4h-2zM26 28h2v1h5v-1h2v2h-2v1h-5v-1h-2z"/>
      {/* Keyboard and mouse */}
      <path d="M17 46h28v2h1v2h1v3H13v-3h2v-2h2zM49 36h6v1h2v10h2v1h2v4h-9v-4h2v-1h1v-9h-6z"/>
      <path fill="var(--art-light)" d="M18 47h25v2h1v2H16v-2h2zM54 49h5v2h-5z"/>
      <path fill="var(--art-shade)" d="M19 48h22v1H19zM18 50h4v1h-4zM37 50h5v1h-5z"/>
      {/* Speech bubbles */}
      <path d="M5 5h14v1h2v9h-2v1h-3v3h-2v-2h-2v-1H5v-1H3V6h2z"/>
      <path fill="var(--canvas)" d="M5 7h14v7H5z"/>
      <path d="M7 10h2v2H7zM11 10h2v2h-2zM15 10h2v2h-2z"/>
      <path fill="var(--canvas)" d="M42 4h22v18H52v2h-2v2h-6v-4h-2z"/>
      <path d="M45 5h15v1h2v2h1v10h-1v2h-2v1h-9v1h-2v2h-2v1h-2v-4h-2V7h2z"/>
      <path fill="var(--led)" d="M45 7h15v1h1v10h-1v1H49v2h-2v-2h-2z"/>
      <path fill="var(--art-screen)" d="M48 12h2v2h2v-1h1v-1h1v-1h1v-1h1V9h2v3h-2v2h-2v2h-2v1h-2v-2h-2z"/>
      <path fill="var(--art-shade)" d="M8 28h1v2h2v1H9v2H8v-2H6v-1h2zM59 27h1v2h2v1h-2v2h-1v-2h-2v-1h2zM30 4h2v2h-2zM64 40h1v1h-1zM5 41h1v1H5z"/>
    </>
  ),
};

export function LandingIllustration({ name }: { name: keyof typeof drawings }) {
  const id = useId();
  const viewBox = name === 'workspace' ? '0 0 68 58' : '0 0 24 24';
  return (
    <svg className="lp-art" aria-hidden="true" viewBox={viewBox} fill="currentColor">
      {drawings[name]}
      <defs>
        <pattern id={id} width="1" height="1" patternUnits="userSpaceOnUse">
          <path d="M0 1V0H1v.18H.18V1z" fill="var(--canvas)" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
