import { LandingPixels } from './LandingPixels';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUp, ArrowUpRight } from 'lucide-react';
import { OpsPilotLogo } from './OpsPilotLogo';
import { brand, links, logs, nav } from '../lib/landingDemo';
import '../styles/landing-footer.css';

export function LandingFooter() {
  return (
    <footer className="op-footer">
      <div className="landing-container">
        <div className="op-footer-main" data-motion>
          <div className="op-footer-brand">
            <a href="#home" className="op-footer-logo" aria-label={links.home}>
              <OpsPilotLogo size={30} variant="inverted" /><span>{brand}</span>
            </a>
            <p>Deployments, service health and logs in one workspace.</p>
          </div>

          <nav className="op-footer-links" aria-labelledby="footer-platform-heading">
            <h2 id="footer-platform-heading">{links.explore}</h2>
            {nav.map(([label, href]) => <a key={href} href={href}>{label} <ArrowUpRight size={14} aria-hidden="true" /></a>)}
          </nav>

          <nav className="op-footer-links" aria-labelledby="footer-demos-heading">
            <h2 id="footer-demos-heading">Try a demo</h2>
            <a href="#platform-preview">Workspace <ArrowUpRight size={14} aria-hidden="true" /></a>
            <a href="#observability">{logs.name} <ArrowUpRight size={14} aria-hidden="true" /></a>
            <a href="#controls">Alert grouping <ArrowUpRight size={14} aria-hidden="true" /></a>
          </nav>

          <nav className="op-footer-links" aria-labelledby="footer-workspace-heading">
            <h2 id="footer-workspace-heading">{links.account}</h2>
            <Link to="/signup">{links.create} <ArrowUpRight size={14} aria-hidden="true" /></Link>
            <Link to="/login">{links.login} <ArrowUpRight size={14} aria-hidden="true" /></Link>
            <Link to="/dashboard" className="op-footer-start">{links.console} <ArrowRight size={14} aria-hidden="true" /></Link>
          </nav>
        </div>

        <div className="op-signature" aria-hidden="true">{brand}<LandingPixels pattern="signature" /></div>
        <div className="op-footer-bottom">
          <span>&copy; {new Date().getFullYear()} {brand}</span>
          <a href="#home" className="op-footer-top">{links.top} <span><ArrowUp size={15} aria-hidden="true" /></span></a>
        </div>
      </div>
    </footer>
  );
}
