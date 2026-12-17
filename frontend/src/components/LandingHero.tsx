import { Link } from 'react-router-dom';
import { Activity, ArrowRight, ArrowUpRight, GitBranch, Layers } from 'lucide-react';
import '../styles/hero.css';

export function LandingHero() {
  return (
    <section className="op-hero-section" aria-labelledby="op-hero-title">
      <div className="op-hero-container">
        <div className="op-hero-intro" data-motion>
          <p className="op-hero-eyebrow"><span aria-hidden="true" /> THE DEVELOPER CONTROL PLANE</p>
          <h1 id="op-hero-title" className="op-hero-headline">Less noise.<br /><span>More control.</span></h1>
          <p className="op-hero-description">Your projects, deployments, and infrastructure. Connected in one place, so you can focus on what comes next.</p>
          <div className="op-hero-actions">
            <Link to="/signup" className="op-hero-primary">Get started <ArrowUpRight size={17} aria-hidden="true" /></Link>
            <a href="#platform" className="op-hero-secondary">Explore the platform <ArrowRight size={16} aria-hidden="true" /></a>
          </div>
          <div className="op-hero-workflow" aria-label="Connect, deploy, and observe">
            <span><GitBranch size={14} aria-hidden="true" /> Connect</span>
            <span className="op-hero-workflow-line" aria-hidden="true" />
            <span><Layers size={14} aria-hidden="true" /> Deploy</span>
            <span className="op-hero-workflow-line" aria-hidden="true" />
            <span><Activity size={14} aria-hidden="true" /> Observe</span>
          </div>
        </div>
        <figure className="op-hero-visual" data-motion data-motion-order="1" aria-label="Server infrastructure connected in the OpsPilot control plane">
          <img src="/opspilot-hero-servers.jpg" alt="Network servers connected in a data center rack" />
          <div className="op-hero-visual-label" aria-hidden="true">
            <span><i /> PLATFORM PREVIEW</span>
            <span>SAMPLE WORKSPACE</span>
          </div>
          <div className="op-hero-visual-card op-hero-visual-card-release" aria-hidden="true">
            <span className="op-hero-visual-icon"><Activity size={17} /></span>
            <span><small>ONE CONNECTED VIEW</small><strong>From code to service health</strong></span>
          </div>
        </figure>
      </div>
    </section>
  );
}
