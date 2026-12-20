import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Plus } from 'lucide-react';
import { faq, settings, teams } from '../lib/landingDemo';
import { ease, useStaticMotion } from '../hooks/useLandingMotion';
import { CountUp, Expand, RevealTitle, Roll, SectionLabel } from './LandingMotion';
import { RoleArt } from './LandingArtwork';
import { LandingPixels } from './LandingPixels';

export function AlertControls() {
  const [minutes, setMinutes] = useState(15);
  const [enabled, setEnabled] = useState([true, true, true]);
  const groups: number[][] = [];
  const times = settings.times.filter((_, i) => enabled[i % enabled.length]);
  for (const time of times) {
    const last = groups.at(-1);
    if (!last || time - last[0] > minutes) groups.push([time]);
    else last.push(time);
  }
  const level = .82 - (minutes - 1) / 29 * .69;
  function drag(e: React.PointerEvent<HTMLElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientY - box.top) / box.height;
    setMinutes(Math.max(1, Math.min(30, 1 + Math.round((.82 - ratio) / .69 * 29))));
  }
  return (
    <section className="landing-section landing-container lp-split" id="controls" aria-labelledby="settings-title">
      <div>
        <SectionLabel>{settings.label}</SectionLabel>
        <RevealTitle id="settings-title">{settings.title}</RevealTitle>
        <p className="lp-description" data-motion>{settings.intro}</p>
        <div data-motion>
          <label className="lp-slider">{settings.slider}<output htmlFor="window">{minutes} {settings.unit}</output>
            <input id="window" type="range" min={1} max={30} value={minutes} aria-label={settings.slider}
              aria-valuetext={`${minutes} ${settings.unit}`} onChange={e => setMinutes(e.currentTarget.valueAsNumber)} />
          </label>
          {settings.sources.map((label, i) => <button className="source-switch" key={label} role="switch" aria-label={label} aria-checked={enabled[i]}
            onClick={() => setEnabled(prev => prev.map((on, index) => index === i ? !on : on))}>
            <span><b className="source-dot" aria-hidden="true" />{label}<small>{settings.descriptions[i]}</small></span><i />
          </button>)}
        </div>
      </div>
      <div className="alert-plot" data-motion>
        <div className="alert-flow" aria-hidden="true">
          <LandingPixels pattern="alerts" level={level} sources={enabled} />
          {[30, 20, 10, 1].map(n => <span className="alert-tick" key={n} style={{ top: (.82 - (n - 1) / 29 * .69) * 100 + '%' }}>{n} min</span>)}
          <span className="alert-guide" style={{ top: level * 100 + '%' }} />
          <div className="alert-handle" onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drag(e); }}
            onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e); }}>
            <span style={{ top: level * 100 + '%' }}>{minutes} {settings.unit}</span>
          </div>
        </div>
        <dl aria-live="polite">{[[settings.alerts, times.length], [settings.groups, groups.length], [settings.grouped, times.length - groups.length]].map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd><Roll value={value} duration={.3} /></dd></div>)}</dl>
      </div>
    </section>
  );
}

export function TeamExamples() {
  const [selected, setSelected] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduced = useStaticMotion();
  const { examples } = teams;
  useEffect(() => {
    if (paused || reduced) return;
    const timer = window.setTimeout(() => setSelected((selected + 1) % examples.length), 8000);
    return () => clearTimeout(timer);
  }, [selected, paused, reduced, examples.length]);
  return (
    <section id="teams" className="landing-container landing-section lp-teams" aria-labelledby="teams-title">
      <div className="team-layout" data-motion onFocus={() => setPaused(true)}>
        <RoleArt role={examples[selected].role} />
        <div className="team-copy">
          <h2 id="teams-title">{teams.label}</h2>
          <div className="role-examples" aria-live={paused ? 'polite' : 'off'}>
            {examples.map(({ role, text }, i) => (
              <motion.p key={role} initial={false} aria-hidden={i !== selected}
                animate={i === selected ? { opacity: 1, y: 0, filter: 'blur(0px)' } : { opacity: 0, y: -10, filter: 'blur(6px)' }}
                transition={{ duration: reduced ? 0 : .6, delay: reduced || i !== selected ? 0 : .6, ease }}>
                {text}
              </motion.p>
            ))}
          </div>
          <div className="role-options" role="group" aria-label="Choose a workspace role">
            {examples.map(({ role }, i) => <button key={role} aria-pressed={i === selected}
              onClick={() => { setPaused(true); setSelected(i); }}>{role}</button>)}
          </div>
        </div>
      </div>
      <dl>{teams.stats.map(([count, label], i) => <div key={label} data-motion data-motion-order={i}>
        <dt>{label}</dt><dd><CountUp value={count} /></dd>
      </div>)}</dl>
    </section>
  );
}

export function Questions() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="landing-container landing-section lp-split lp-faq" aria-labelledby="faq-title">
      <div><SectionLabel>FAQ</SectionLabel><RevealTitle id="faq-title">{faq.title}</RevealTitle></div>
      <div data-motion>{faq.items.map(([question, answer], i) =>
        <div className="faq-item" key={question}>
          <h3><button aria-expanded={open === i} aria-controls={'answer-' + i} onClick={() => setOpen(open === i ? null : i)}>
            {question}<Plus aria-hidden="true" size={18} />
          </button></h3>
          <Expand open={open === i} id={'answer-' + i}><p>{answer}</p></Expand>
        </div>
      )}</div>
    </section>
  );
}
