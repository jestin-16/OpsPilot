import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { LandingHero, ReleasePreview } from '../components/LandingHero';
import { LandingFooter } from '../components/LandingFooter';
import { PlatformSection, type CapabilityId } from '../components/PlatformSection';
import { ObservabilitySection } from '../components/ObservabilitySection';
import { LandingNav, ThemeSwitch } from '../components/LandingNav';
import { LandingPixels } from '../components/LandingPixels';
import { RevealTitle } from '../components/LandingMotion';
import { useLandingMotion } from '../hooks/useLandingMotion';
import { ApprovalDemo, AlertControls, IntegrationGrid, Perspective, Pricing, Questions } from '../components/LandingExtras';
import { links, positioning, closing } from '../lib/landingDemo';
import '../styles/landing.css';
import '../styles/landing-composition.css';
import '../styles/landing-editorial.css';

import '../styles/landing-motion.css';

export function LandingPage() {
  const { hash } = useLocation();
  const [capability, setCapability] = useState<CapabilityId>('deployments');
  const [light, setLight] = useState(false);
  const [intro, setIntro] = useState(() => !hash && window.scrollY === 0);
  const rootRef = useRef<HTMLDivElement>(null);
  useLandingMotion(rootRef);

  useEffect(() => {
    if (!intro) return;
    const skip = () => setIntro(false);
    const timer = window.setTimeout(skip, 3100);
    window.addEventListener('scroll', skip, { once: true });
    window.addEventListener('keydown', skip, { once: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', skip);
      window.removeEventListener('keydown', skip);
    };
  }, [intro]);

  useEffect(() => {
    if (!hash) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [hash]);

  return (
    <div ref={rootRef} id="home" className="landing-root" data-intro={intro || undefined} data-light={light || undefined}>
      {intro && <LandingPixels pattern="intro" />}
      <a className="landing-skip-link" href="#landing-main">{links.main}</a>
      <LandingNav />
      <ThemeSwitch light={light} toggle={() => setLight(!light)} />
      <main id="landing-main" tabIndex={-1}>
        <LandingHero />
        <section id="architecture" className="landing-section story" aria-labelledby="workflow-title">
          <div className="story-pin landing-container lp-split">
          <div>
            <p className="landing-section-index">{positioning.label}</p>
            <h2 id="workflow-title">{positioning.title}</h2>
            <p className="lp-description"><span className="sr-only">{positioning.intro}</span>
              <span aria-hidden="true">{positioning.intro.split(' ').map((word, i) => <span className="story-word" key={i}>{word} </span>)}</span></p>
            <ol className="landing-workflow-steps">
              {positioning.steps.map(([title, description, view]) => (
                <li key={title}>
                  <a href={view ? '#platform' : '#observability'} onClick={() => { if (view) setCapability(view); }}>
                    <strong>{title}.</strong> {description}
                  </a>
                </li>
              ))}
            </ol>
          </div>
          <div className="story-preview">
            <div className="story-target" aria-hidden="true" />
            <ReleasePreview onDeploy={() => setCapability('deployments')} />
          </div>
          </div>
        </section>
        <ApprovalDemo />
        <PlatformSection selected={capability} onSelect={setCapability} />
        <ObservabilitySection />
        <AlertControls />
        <IntegrationGrid />
        <Perspective />
        <Pricing />
        <Questions />
        <section className="landing-closing" aria-labelledby="closing-title">
          <LandingPixels pattern="closing" />
          <div className="landing-container landing-closing-inner">
            <RevealTitle id="closing-title">{closing}</RevealTitle>
            <div className="op-hero-actions" data-motion>
              <Link to="/signup" className="op-hero-primary">{links.create} <ArrowUpRight size={16} aria-hidden="true" /></Link>
              <Link to="/dashboard" className="op-hero-secondary">{links.console} <ArrowRight size={15} aria-hidden="true" /></Link>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
