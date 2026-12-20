import { useId } from 'react';
import type { teams } from '../lib/landingDemo';

// A common tile mask gives each role the same square grid as the server illustration.
export function RoleArt({ role }: { role: typeof teams.examples[number]['role'] }) {
  const id = useId();
  return <svg viewBox="0 0 360 300" className="role-art" aria-hidden="true">
    <defs>
      <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse">
        <rect width="4.8" height="4.8" fill="white" />
      </pattern>
      <mask id={id + '-grid'}><rect width="360" height="300" fill={`url(#${id})`} /></mask>
      <g id={id + '-pod'}>
        <path d="M0 0 60 -30 120 0 60 30Z" opacity=".42"/>
        <path d="M0 0 60 30V96L0 66Z" opacity=".77"/>
        <path d="M60 30 120 0V66L60 96Z"/>
        <path d="M12 36 48 54V66L12 48Z" fill="var(--canvas)"/>
        <path d="M78 48 96 39V57L78 66Z" fill="#13be87"/>
      </g>
    </defs>
    <g mask={`url(#${id}-grid)`} fill="currentColor">
      <g key={role} className="role-glyph">
        {role === 'DevOps' && <>
          <use href={'#' + id + '-pod'} x="48" y="156"/>
          <use href={'#' + id + '-pod'} x="192" y="156"/>
          <use href={'#' + id + '-pod'} x="120" y="60"/>
        </>}
        {role === 'Developer' && <g transform="translate(54 78) skewY(-10)">
          <path d="M0 0 24 -12H252L234 0Z" opacity=".42" />
          <path d="M234 0 252 -12V180L234 192Z" opacity=".64" />
          <rect width="234" height="192" rx="12"/>
          <path stroke="var(--canvas)" strokeWidth="6" d="M0 36H234"/>
          <path stroke="var(--canvas)" strokeWidth="12" d="M18 18H30M42 18H54M66 18H78M48 78L84 114 48 150" fill="none"/>
          <path stroke="#13be87" strokeWidth="12" d="M108 144H180"/>
        </g>}
        {role === 'Admin' && <>
          <path d="M180 24 288 66V138Q288 222 180 282Q72 222 72 138V66Z" opacity=".55"/>
          <path d="M180 24 288 66V138Q288 222 180 282Z" />
          <path d="M180 48 264 84V138Q264 198 180 252Q96 198 96 138V84Z" fill="var(--canvas)" />
          <path d="M126 144L162 180 234 108" stroke="var(--positive)" strokeWidth="22" fill="none"/>
        </>}
      </g>
    </g>
  </svg>;
}
