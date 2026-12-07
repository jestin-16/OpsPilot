import { Link } from 'react-router-dom';
import { Activity, ArrowRight, ArrowUpRight, GitBranch, Layers, Server } from 'lucide-react';
import '../styles/hero.css';

export function LandingHero() {
  return (
    <section className="op-hero-section" aria-labelledby="op-hero-title">
      <div className="op-hero-container">
        <div className="op-hero-intro" data-motion>
          <p className="op-hero-eyebrow"><span aria-hidden="true" /> THE DEVELOPER CONTROL PLANE</p>
          <h1 id="op-hero-title" className="op-hero-headline">Less noise.<br />More control.</h1>
          <p className="op-hero-description">
            Your projects, deployments, and infrastructure.
            Connected in one place, so you can focus on what comes next.
          </p>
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
        <figure className="op-hero-visual" data-motion data-motion-order="1" aria-label="Illustrative view of connected infrastructure and operations signals">
          <img src="/opspilot-hero-control-plane.jpg" alt="" />
          <div className="op-hero-visual-label"><span>OPS / FIELD NOTES</span><span>01 — CONNECTED SYSTEMS</span></div>
          <div className="op-hero-visual-card op-hero-visual-card-runtime">
            <span className="op-hero-visual-icon"><Server size={16} aria-hidden="true" /></span>
            <div><small>PRODUCTION CLUSTER</small><strong>Runtime, in view</strong></div>
            <span className="op-hero-visual-status"><i /> Healthy</span>
          </div>
          <div className="op-hero-visual-card op-hero-visual-card-release">
            <span className="op-hero-visual-icon"><GitBranch size={16} aria-hidden="true" /></span>
            <div><small>LATEST RELEASE</small><strong>api-service · main</strong></div>
            <Activity size={17} aria-hidden="true" />
          </div>
          <figcaption><span>From the change to the system it reaches.</span><ArrowUpRight size={14} aria-hidden="true" /></figcaption>
        </figure>
      </div>
    </section>
  );
}
