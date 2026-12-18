import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, ChevronDown, Moon, Sun } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { ease, useStaticMotion } from '../hooks/useLandingMotion';
import { brand, links, nav, logs, queue, settings } from '../lib/landingDemo';
import { OpsPilotLogo } from './OpsPilotLogo';
import { LandingPixels } from './LandingPixels';

const menus = {
  '#architecture': [[queue.label, '#demo'], [settings.label, '#controls']],
  '#platform': [[logs.label, '#observability'], nav[2]],
} as const;

const mobileNav = [nav[0], [queue.label, '#demo'], nav[1], [logs.label, '#observability'], ...nav.slice(2)] as const;

export function ThemeSwitch({ light, toggle }: { light: boolean; toggle: () => void }) {
  const reduced = useStaticMotion();
  return <button className="lp-theme" aria-label={light ? 'Use dark theme' : 'Use light theme'} onClick={toggle}>
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span key={String(light)} initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        exit={{ y: -20, opacity: 0 }} transition={{ duration: reduced ? 0 : .45, ease }}>
        {light ? <Moon size={18} /> : <Sun size={18} />}
      </motion.span>
    </AnimatePresence>
  </button>;
}

export function LandingNav() {
  const reduced = useStaticMotion();
  const [mobile, setMobile] = useState(false);
  const [dropdown, setDropdown] = useState<string | null>(null);
  const [current, setCurrent] = useState<string>('#home');
  const [scrolled, setScrolled] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const timeout = useRef<number>(0);
  const openedOnHover = useRef(false);
  const select = (key: string | null, hover = false) => {
    openedOnHover.current = hover;
    clearTimeout(timeout.current);
    setDropdown(key);
  };
  const closeSoon = () => {
    clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => setDropdown(null), 160);
  };
  useEffect(() => {
    const update = () => {
      setScrolled(window.scrollY > 12);
      const active = nav.findLast(([, hash]) => {
        const section = document.querySelector(hash);
        return section && section.getBoundingClientRect().top <= window.innerHeight * .3;
      });
      setCurrent(active?.[1] ?? '#home');
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      clearTimeout(timeout.current);
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  useEffect(() => {
    if (!dropdown && !mobile) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (mobile) toggle.current?.focus();
      else document.getElementById('trigger-' + dropdown?.slice(1))?.focus();
      setMobile(false);
      select(null);
    };
    const desktop = window.matchMedia('(min-width: 981px)');
    const reset = () => { setMobile(false); select(null); };
    const main = document.getElementById('landing-main');
    if (mobile && main) main.inert = true;
    document.addEventListener('keydown', escape);
    desktop.addEventListener('change', reset);
    if (dropdown) window.addEventListener('wheel', closeSoon, { passive: true });
    return () => {
      if (main) main.inert = false;
      document.removeEventListener('keydown', escape);
      desktop.removeEventListener('change', reset);
      window.removeEventListener('wheel', closeSoon);
    };
  }, [dropdown, mobile]);

  return <header className={`landing-nav ${scrolled && !mobile ? 'is-scrolled' : ''}`}>
    <div className="landing-container landing-nav-inner">
      <a href="#home" onClick={() => setMobile(false)} className="landing-nav-brand" aria-label={links.home}>
        <OpsPilotLogo size={32} variant="inverted" /><span>{brand}</span>
      </a>
      <nav className="landing-nav-links" aria-label={links.primary}>
        {nav.map(([label, hash]) => {
          const items = hash === '#architecture' || hash === '#platform' ? menus[hash] : null;
          const open = dropdown === hash;
          const id = hash.slice(1);
          if (!items) return <a key={hash} href={hash} onPointerEnter={() => select(null)}
            aria-current={current === hash ? 'location' : undefined}>{label}</a>;
          return <div key={hash} onPointerEnter={e => {
              if (e.pointerType !== 'mouse') return;
              if (open) clearTimeout(timeout.current);
              else select(hash, true);
            }}
            onPointerLeave={closeSoon} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) closeSoon(); }}>
            <button id={'trigger-' + id} aria-expanded={open} aria-controls={'menu-' + id}
              aria-current={current === hash ? 'location' : undefined} onClick={e => {
                // A pointer click confirms a hover preview. Keyboard activation always toggles.
                const confirmHover = e.detail > 0 && openedOnHover.current;
                select(open && !confirmHover ? null : hash);
              }}>
              {label} <ChevronDown size={13} />
            </button>
            <AnimatePresence>
              {open && <motion.div className="lp-flyout" id={'menu-' + id}
                initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : .28, ease }}
                exit={{ opacity: 0, y: -4, transition: { duration: reduced ? 0 : .18, ease } }}>
                <LandingPixels pattern="menu" />
                <a href={hash} className="flyout-feature" onClick={() => select(null)}>
                  <LandingPixels pattern="feature" /><span>{label}</span>
                </a>
                <div>{items.map(([name, href], i) => <motion.a key={href} href={href} onClick={() => select(null)}
                  initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: reduced ? 0 : .45, delay: reduced ? 0 : .1 + .04 * i, ease }}>
                  {name}<ArrowUpRight size={16} />
                </motion.a>)}</div>
              </motion.div>}
            </AnimatePresence>
          </div>;
        })}
      </nav>
      <div className="landing-nav-actions">
        <Link to="/login" className="landing-nav-signin">{links.login}</Link>
        <Link to="/signup" className="landing-nav-launch">{links.signup} <ArrowUpRight size={14} aria-hidden="true" /></Link>
        <button ref={toggle} type="button" className="landing-nav-toggle" onClick={() => setMobile(!mobile)}
          aria-label={mobile ? links.close : links.open} aria-expanded={mobile} aria-controls="landing-mobile-menu">
          <span /><span />
        </button>
      </div>
    </div>
    <AnimatePresence>
      {mobile && <motion.nav id="landing-mobile-menu" className="landing-mobile-menu" aria-label={links.mobile} data-lenis-prevent=""
        initial={{ clipPath: 'inset(0 0 100% 0)' }} animate={{ clipPath: 'inset(0 0 0% 0)' }}
        transition={{ duration: reduced ? 0 : .7, ease }}
        exit={{ clipPath: 'inset(0 0 100% 0)', transition: { duration: reduced ? 0 : .5, ease: [.65, 0, .35, 1] } }}>
        {mobileNav.map(([label, href], i) => <motion.a key={href} href={href} onClick={() => setMobile(false)}
          initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduced ? 0 : .7, delay: reduced ? 0 : .14 + .06 * i, ease }}
          exit={{ opacity: 0, transition: { duration: reduced ? 0 : .15 } }}
          aria-current={current === href ? 'location' : undefined}>{label}<ArrowUpRight size={17} /></motion.a>)}
        <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduced ? 0 : .7, delay: reduced ? 0 : .14 + mobileNav.length * .06, ease }}
          exit={{ opacity: 0, transition: { duration: reduced ? 0 : .15 } }}>
          <Link to="/login" onClick={() => setMobile(false)}>{links.login} <ArrowRight size={16} /></Link>
        </motion.div>
      </motion.nav>}
    </AnimatePresence>
  </header>;
}
