import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Box, Check, ChevronRight, GitBranch, RotateCcw, Server, Terminal } from 'lucide-react';
import { hero, SAMPLE_RELEASE } from '../lib/landingDemo';
import { OpsPilotMark } from './OpsPilotLogo';
import { LandingEmblem } from './LandingEmblem';
import '../styles/hero.css';

const stages = [
  { label: hero.connect, icon: GitBranch, detail: SAMPLE_RELEASE.commit, href: '#architecture' },
  { label: hero.deploy, icon: Box, detail: SAMPLE_RELEASE.version, href: '#platform' },
  { label: hero.observe, icon: Server, detail: hero.pods, href: '#observability' },
];

export function LandingHero() {
  return (
    <section className="op-hero-section" aria-labelledby="op-hero-title">
      <div className="op-hero-intro">
        <div className="emblem-slot" aria-hidden="true">
          <div className="emblem-flight"><LandingEmblem /></div>
        </div>
        <div className="op-hero-copy">
        <p className="op-hero-eyebrow">{hero.eyebrow}</p>
        <h1 id="op-hero-title" className="op-hero-headline">
          <span className="sr-only">{hero.first} {hero.second}</span>
          {[hero.first, hero.second].map(line => <span className="hero-line" aria-hidden="true" key={line}><span>{line}</span></span>)}
        </h1>
        <p className="op-hero-description">
          {hero.description}
        </p>
        <div className="op-hero-actions">
          <Link to="/signup" className="op-hero-primary">{hero.start} <ArrowUpRight size={17} aria-hidden="true" /></Link>
          <a href="#platform" className="op-hero-secondary">{hero.explore} <ArrowRight size={16} aria-hidden="true" /></a>
        </div>
        </div>
      </div>
    </section>
  );
}

export function ReleasePreview({ onDeploy }: { onDeploy?: () => void }) {
  const [run, setRun] = useState(0);
  return (
    <div className="op-release" data-motion>
      <div className="op-release-header">
        <OpsPilotMark size={24} />
        <strong>{SAMPLE_RELEASE.service}</strong>
        <ChevronRight size={14} aria-hidden="true" />
        <span>{hero.production}</span>
        <small>{hero.sample}</small>
      </div>
      <nav className="op-hero-workflow" key={run} aria-label={hero.workflow}>
        {stages.map(({ icon: Icon, label, detail, href }) => (
          <a key={label} href={href} aria-label={label} aria-describedby={`release-${label}`}
            onClick={href === '#platform' ? onDeploy : undefined}>
            <span className="op-stage-icon" aria-hidden="true">
              <Icon size={23} strokeWidth={1.6} />
              <span><Check size={11} strokeWidth={3} /></span>
            </span>
            <strong>{label}</strong>
            <code id={`release-${label}`}>{detail}</code>
          </a>
        ))}
      </nav>
      <div className="op-release-output">
        <Terminal size={16} aria-hidden="true" />
        <div key={run} className="op-release-messages">
          {hero.output.map((line, index) => <span key={line} aria-hidden={index < hero.output.length - 1}>{line}</span>)}
        </div>
        <button type="button" onClick={() => setRun(value => value + 1)} aria-label={hero.replayLabel}>
          <RotateCcw size={14} aria-hidden="true" /> <span>{hero.replay}</span>
        </button>
      </div>
    </div>
  );
}
