import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { hero } from '../lib/landingDemo';
import { LandingEmblem } from './LandingEmblem';
import '../styles/hero.css';

export function LandingHero() {
  return (
    <section className="op-hero-section" aria-labelledby="op-hero-title">
      <div className="op-hero-intro">
        <div className="emblem-slot" aria-hidden="true">
          <LandingEmblem />
        </div>
        <div className="op-hero-copy">
          <p className="sr-only">{hero.eyebrow}</p>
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
