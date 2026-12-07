import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUp, ArrowUpRight } from 'lucide-react';
import { OpsPilotLogo } from './OpsPilotLogo';
import '../styles/landing-footer.css';

export function LandingFooter() {
  return (
    <footer className="op-footer">
      <div className="op-footer-container">
        <div className="op-footer-main" data-motion>
          <div className="op-footer-brand">
            <a href="#home" className="op-footer-logo" aria-label="OpsPilot home">
              <OpsPilotLogo size={30} showWordmark />
            </a>
            <p className="op-footer-statement">One workspace.<br />Your entire workflow.</p>
            <p className="op-footer-description">Projects, releases, and service health<br />connected in one operational view.</p>
          </div>

          <nav className="op-footer-links" aria-labelledby="footer-platform-heading">
            <h2 id="footer-platform-heading">Explore OpsPilot</h2>
            <a href="#architecture">How it works <ArrowUpRight size={14} aria-hidden="true" /></a>
            <a href="#platform">Platform <ArrowUpRight size={14} aria-hidden="true" /></a>
            <a href="#observability">Observability <ArrowUpRight size={14} aria-hidden="true" /></a>
          </nav>

          <nav className="op-footer-links" aria-labelledby="footer-workspace-heading">
            <h2 id="footer-workspace-heading">Your workspace</h2>
            <Link to="/signup">Create a workspace <ArrowUpRight size={14} aria-hidden="true" /></Link>
            <Link to="/login">Sign in <ArrowUpRight size={14} aria-hidden="true" /></Link>
            <Link to="/dashboard" className="op-footer-start">Launch console <ArrowRight size={14} aria-hidden="true" /></Link>
          </nav>
        </div>

        <div className="op-footer-bottom">
          <span>&copy; {new Date().getFullYear()} OpsPilot</span>
          <p>Built for the people behind production.</p>
          <a href="#home" className="op-footer-top">Back to top <span><ArrowUp size={15} aria-hidden="true" /></span></a>
        </div>
      </div>
    </footer>
  );
}
