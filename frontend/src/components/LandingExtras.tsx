import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'framer-motion';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Box, Check, ChevronDown, GitBranch, GitPullRequest, Layers, Plus, Radio, RotateCcw, Server, Terminal, Webhook, Bell } from 'lucide-react';
import { faq, integrations, links, perspective, pricing, queue, settings } from '../lib/landingDemo';
import { ease, useStaticMotion } from '../hooks/useLandingMotion';
import { CountUp, Expand, RevealTitle, Roll } from './LandingMotion';
import { LandingPixels } from './LandingPixels';

function DemoRow({ children }: { children: React.ReactNode }) {
  const present = useIsPresent();
  return <div className="demo-row" inert={!present} aria-hidden={!present}>{children}</div>;
}

export function ApprovalDemo() {
  const [filter, setFilter] = useState(0);
  const [approved, setApproved] = useState<string[]>([]);
  const [review, setReview] = useState<string | null>(null);
  const [undo, setUndo] = useState<string | null>(null);
  const resetButton = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const reduced = useStaticMotion();
  const pending = queue.items.filter(item => !approved.includes(item.id));
  const visible = pending.filter(item => !filter || item.type === filter);

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 4000);
    return () => clearTimeout(timer);
  }, [undo]);

  function approve(id: string) {
    if (approved.includes(id)) return;
    const next = visible.find(item => item.id !== id);
    const button = next && list.current?.querySelector<HTMLButtonElement>(`[data-approve="${next.id}"]`);
    (button || resetButton.current)?.focus({ preventScroll: true });
    setReview(null);
    setApproved(prev => [...prev, id]);
    setUndo(id);
  }

  return (
    <section id="demo" className="landing-section landing-container" aria-labelledby="demo-title">
      <div className="landing-section-intro">
        <RevealTitle id="demo-title">{queue.title}</RevealTitle><p data-motion>{queue.intro}</p>
      </div>
      <div data-motion>
      <motion.div className="approval-demo lp-card" layout={!reduced} transition={{ duration: .5, ease }}>
        <motion.div className="demo-head" layout={reduced ? false : 'position'}>
          <h3>{queue.heading} <Roll value={pending.length} duration={.35} /></h3>
          <div className="lp-tabs" role="group" aria-label={queue.filterLabel}>
            {queue.filters.map((text, i) => <button key={text} aria-pressed={i === filter}
              onClick={() => { setFilter(i); setReview(null); }}>{text}</button>)}
          </div>
        </motion.div>
        <ul ref={list}>
          <AnimatePresence initial={false} mode="popLayout">
          {visible.map(item => {
            const Icon = item.type === 1 ? Box : GitPullRequest;
            const expanded = review === item.id;
            return <motion.li key={item.id} layout={reduced ? false : 'position'}
              initial={reduced ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: reduced ? 0 : 40, transition: { duration: reduced ? 0 : .35 } }}
              transition={{ duration: reduced ? 0 : .5, ease }}>
              <DemoRow>
                <span className="lp-icon"><Icon size={19} /></span>
                <div><strong>{item.title}</strong><p>{item.detail}</p></div>
                <div className="demo-actions">
                  <button type="button" aria-expanded={expanded} aria-controls={'review-' + item.id}
                    onClick={() => setReview(expanded ? null : item.id)}>Review <ChevronDown size={14} /></button>
                  <button type="button" aria-label={`${queue.approve} ${item.title}`} data-approve={item.id}
                    onClick={() => approve(item.id)}>{queue.approve}</button>
                </div>
              </DemoRow>
              <Expand id={'review-' + item.id} open={expanded} duration={.4}><p>{item.plan}</p></Expand>
            </motion.li>;
          })}
          </AnimatePresence>
        </ul>
        {!visible.length && <p className="demo-empty">{queue.empty}</p>}
        <motion.div className="demo-bottom" layout={reduced ? false : 'position'} transition={{ duration: .5, ease }}>
          <span role="status"><Roll value={`${approved.length} / ${queue.items.length} ${queue.approved}`} duration={.35} /></span>
          <button ref={resetButton} onClick={() => { setApproved([]); setReview(null); setUndo(null); setFilter(0); }}>
            <RotateCcw size={14} /> {queue.reset}
          </button>
        </motion.div>
        <AnimatePresence>
          {undo && <motion.div key={undo} className="approval-undo" initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
            exit={{ y: 12, opacity: 0 }} transition={{ duration: reduced ? 0 : .35, ease }}>
            <span>{queue.items.find(item => item.id === undo)?.title}</span>
            <button onClick={() => { setApproved(ids => ids.filter(id => id !== undo)); setUndo(null); }}>Undo</button>
          </motion.div>}
        </AnimatePresence>
      </motion.div>
      </div>
    </section>
  );
}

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
        <RevealTitle id="settings-title">{settings.title}</RevealTitle>
        <p className="lp-description" data-motion>{settings.intro}</p>
        <div data-motion>
          <label className="lp-slider">{settings.slider}<output htmlFor="window">{minutes} {settings.unit}</output>
            <input id="window" type="range" min={1} max={30} value={minutes} aria-label={settings.slider}
              aria-valuetext={`${minutes} ${settings.unit}`} onChange={e => setMinutes(e.currentTarget.valueAsNumber)} />
          </label>
          {settings.sources.map((label, i) => <button className="source-switch" key={label} role="switch" aria-label={label} aria-checked={enabled[i]}
            onClick={() => setEnabled(prev => prev.map((on, index) => index === i ? !on : on))}>
            <span>{label}<small>{settings.descriptions[i]}</small></span><i />
          </button>)}
        </div>
      </div>
      <div className="lp-card groups-card" data-motion>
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

const toolIcons = [GitBranch, Box, Server, Radio, Terminal, Webhook, Layers, Bell];

export function IntegrationGrid() {
  return (
    <section id="integrations" className="landing-container landing-section" aria-labelledby="tools-title">
      <div className="landing-section-intro"><RevealTitle id="tools-title">{integrations.title}</RevealTitle><p data-motion>{integrations.intro}</p></div>
      <ul className="lp-tools">{integrations.tools.map(([name, text], i) => {
        const Icon = toolIcons[i];
        return <li className="lp-card" data-motion data-motion-order={i % 4} key={name}>
          <span className="lp-icon"><Icon size={20} /></span><h3>{name}</h3><p>{text}</p>
        </li>;
      })}</ul>
    </section>
  );
}

export function Perspective() {
  const [selected, setSelected] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduced = useStaticMotion();
  const { quotes } = perspective;
  useEffect(() => {
    if (paused || reduced) return;
    const timer = window.setTimeout(() => setSelected((selected + 1) % quotes.length), 8000);
    return () => clearTimeout(timer);
  }, [selected, paused, reduced, quotes.length]);
  return (
    <section id="perspective" className="landing-container landing-section lp-perspective">
      <figure data-motion>
        <figcaption className="landing-section-index">{perspective.label}</figcaption>
        <div className="quote-stage">
          <AnimatePresence initial={false} mode="wait">
            <motion.blockquote key={selected} initial={{ opacity: 0, y: 14, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -10, filter: 'blur(6px)' }}
              transition={{ duration: reduced ? 0 : .6, ease }}>“{quotes[selected].text}”</motion.blockquote>
          </AnimatePresence>
        </div>
        <div className="quote-people" role="group" aria-label="Choose a sample perspective"
          onFocus={() => setPaused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false); }}>
          {quotes.map(({ name, role }, i) => <button key={name} aria-pressed={i === selected}
            onClick={() => setSelected(i)}>{name}<span>{role}</span></button>)}
        </div>
      </figure>
      <dl>{perspective.stats.map(([count, label], i) => <div key={label} data-motion data-motion-order={i}>
        <dt>{label}</dt><dd><CountUp value={count} /></dd>
      </div>)}</dl>
    </section>
  );
}

export function Pricing() {
  const reduced = useStaticMotion();
  const [yearly, setYearly] = useState(false);
  return (
    <section id="pricing" className="landing-container landing-section lp-pricing" aria-labelledby="pricing-title">
      <div className="landing-section-intro">
        <RevealTitle id="pricing-title">{pricing.title}</RevealTitle><p data-motion>{pricing.note}</p>
        <div className="lp-tabs" role="group" data-motion aria-label={pricing.billing}>
          {[pricing.monthly, pricing.annual].map((label, i) => <button key={label} aria-pressed={yearly === !!i} onClick={() => setYearly(!!i)}>
            {yearly === !!i && <motion.span className="billing-thumb" layoutId="billing-thumb" transition={{ duration: reduced ? 0 : .45, ease }} />}
            <span>{label}</span>
          </button>)}
        </div>
      </div>
      <div className="lp-plans">{pricing.plans.map((plan, i) => <article className="lp-card" key={plan.name} data-motion data-motion-order={i}>
        {i === 1 && <LandingPixels pattern="plan" />}
        <h3>{plan.name}</h3>
        <div className="plan-description">{plan.description}</div>
        <p aria-live="polite"><strong><Roll value={`$${yearly ? plan.year : plan.month}`} /></strong> {yearly ? pricing.perYear : pricing.perMonth}</p>
        <Link className="op-hero-secondary" to="/signup">{links.signup} <ArrowUpRight size={16} /></Link>
        <ul>{plan.features.map(feature => <li key={feature}><Check size={16} />{feature}</li>)}</ul>
      </article>)}</div>
    </section>
  );
}

export function Questions() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <section id="faq" className="landing-container landing-section lp-split lp-faq" aria-labelledby="faq-title">
      <RevealTitle id="faq-title">{faq.title}</RevealTitle>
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
