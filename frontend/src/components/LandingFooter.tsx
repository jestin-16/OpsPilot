import { Link } from 'react-router-dom';
import { ArrowUp, ArrowUpRight } from 'lucide-react';
import { OpsPilotLogo } from './OpsPilotLogo';
import { brand, links } from '../lib/landingDemo';
import '../styles/landing-footer.css';

export function LandingFooter() {
  return (
    <footer className="op-footer">
      <div className="landing-container footer-links">
        <a href="#home" className="op-footer-logo" aria-label={links.home}>
          <OpsPilotLogo size={30} variant="inverted" />{brand}
        </a>
        <nav aria-label="Footer">
          <a href="#platform">Platform</a>
          <a href="#incident">Incident response</a>
          <a href="#teams">Teams</a>
          <a href="#integrations">Integrations</a>
          <a href="#faq">FAQ</a>
          <Link to="/login">{links.login} <ArrowUpRight size={14} aria-hidden="true" /></Link>
        </nav>
        <a href="#home">{links.top} <ArrowUp size={14} aria-hidden="true" /></a>
        <small>&copy; {new Date().getFullYear()} {brand}</small>
      </div>
    </footer>
  );
}
