import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, Moon, Sun } from 'lucide-react';
import { LandingIllustration } from '../components/LandingIllustrations';
import { LandingHero } from '../components/LandingHero';
import { LandingFooter } from '../components/LandingFooter';
import { PlatformSection } from '../components/PlatformSection';
import { LandingNav } from '../components/LandingNav';
import { LandingPixels } from '../components/LandingPixels';
import { useOpsPilotTheme } from '../lib/theme';
import { useLandingMotion } from '../hooks/useLandingMotion';
import { ObservabilitySection } from '../components/ObservabilitySection';
import { Integrations, TeamExamples, Questions } from '../components/LandingExtras';
import { hero, links, positioning, closing } from '../lib/landingDemo';
import '../styles/landing.css';
import '../styles/landing-composition.css';
import '../styles/landing-motion.css';

export function LandingPage() {
  const { hash } = useLocation();
  const [theme, setTheme] = useOpsPilotTheme();
  const light = theme === 'light';
  const ThemeIcon = light ? Moon : Sun;
  const themeLabel = light ? 'Dark mode' : 'Light mode';
  const [intro, setIntro] = useState(() => !hash && window.scrollY === 0);
  const rootRef = useRef<HTMLDivElement>(null);
  const navigate = useLandingMotion(rootRef);

  useLayoutEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta || !rootRef.current) return;
    const previous = meta.content;
    meta.content = getComputedStyle(rootRef.current).getPropertyValue('--canvas').trim();
    return () => { meta.content = previous; };
  }, [light]);

  useEffect(() => {
    if (!intro) return;
    const skip = () => setIntro(false);
    const timer = window.setTimeout(skip, 3350);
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
      const target = document.getElementById(hash.slice(1));
      if (target) navigate(target, true);
    });
    return () => cancelAnimationFrame(frame);
  }, [hash, navigate]);

  return (
    <div ref={rootRef} id="home" className="landing-root" data-intro={intro || undefined} data-light={light || undefined}>
      {intro && <LandingPixels pattern="intro" />}
      <a className="landing-skip-link" href="#landing-main">{links.main}</a>
      <LandingNav />
      <button type="button" className="lp-theme" onClick={() => setTheme(light ? 'dark' : 'light')}
        aria-label={themeLabel} title={themeLabel}>
        <ThemeIcon size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <main id="landing-main" tabIndex={-1}>
        <LandingHero />
        <section id="architecture" className="landing-section story" aria-labelledby="workflow-title">
          <div className="story-pin landing-container lp-split">
            <div>
              <h2 id="workflow-title">
                <span className="sr-only">{positioning.title} {positioning.intro}</span>
                <span aria-hidden="true">{[positioning.title, positioning.intro].join(' ').split(' ').map((word, i) =>
                  <span className="story-word" key={i}>{word} </span>
                )}</span>
              </h2>
              <ol className="landing-workflow-steps">
                {positioning.steps.map(([title, description, href]) => (
                  <li key={title}>
                    <a href={href}>
                      <strong>{title}.</strong> {description}
                    </a>
                  </li>
                ))}
              </ol>
            </div>
            <div className="story-target" aria-hidden="true" />
          </div>
        </section>
        <PlatformSection />
        <ObservabilitySection />
        <TeamExamples />
        <Integrations />
        <Questions />
        <section id="get-started" className="landing-closing" aria-labelledby="closing-title">
          <div className="landing-container">
            <LandingIllustration name="rocket" />
            <h2 id="closing-title">{closing}</h2>
            <p>Connect a repository and follow your first deployment in OpsPilot.</p>
            <div className="op-hero-actions">
              <Link to="/signup" className="op-hero-primary">{hero.start} <ArrowUpRight size={16} aria-hidden="true" /></Link>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
