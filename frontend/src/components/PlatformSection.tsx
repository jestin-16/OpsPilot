import { useEffect, useRef } from 'react';
import { useStaticMotion } from '../hooks/useLandingMotion';
import { RevealTitle } from './LandingMotion';
import { Activity, Check, CheckCheck, ChevronRight, GitBranch, GitCommitHorizontal, LockKeyhole, Server, Terminal } from 'lucide-react';
import { OpsPilotMark } from './OpsPilotLogo';
import { SAMPLE_EVENTS, SAMPLE_RELEASE, capabilities as CAPABILITIES, platform as copy, hero } from '../lib/landingDemo';
import { WorkflowDiagram } from './WorkflowDiagram';
import '../styles/platform.css';


export type CapabilityId = typeof CAPABILITIES[number]['id'];

const cycles = {
  deployments: { seconds: 7.6, stages: [[0, 'Build queued'], [.15, 'Running checks'], [.54, 'Release deployed']] },
  infrastructure: { seconds: 8.4, stages: [[0, 'Checking nodes'], [.12, 'Probing pods'], [.56, '8 pods healthy']] },
  logs: { seconds: 9.2, stages: [[0, 'Opening stream'], [.11, 'Reading logs'], [.38, 'Tracing timeout'], [.65, 'Retry passed'], [.75, 'Service restored']] },
  access: { seconds: 10.4, stages: [[0, 'Reading roles'], [.36, 'Checking access'], [.7, 'Roles verified'], [.8, 'Audit recorded']] },
} as const;

function JobArt({ view }: { view: CapabilityId }) {
  const art = useRef<HTMLSpanElement>(null);
  const reduced = useStaticMotion();
  const { stages, seconds } = cycles[view];
  useEffect(() => {
    const el = art.current;
    const button = el?.closest('button');
    const status = el?.querySelector('.job-status');
    if (!el || !button || !status || reduced) return;
    let last = 0, time = 0, boost = 0, frame = 0;
    const tick = (now: number) => {
      const dt = Math.min(.05, (now - last) / 1000);
      last = now;
      boost += (Number(button.matches(':hover')) - boost) * 3.2 * dt;
      time = (time + dt * (1 + .7 * boost)) % seconds;
      const progress = time / seconds;
      const label = stages.findLast(([at]) => progress >= at)![1];
      if (status.textContent !== label) status.textContent = label;
      el.style.setProperty('--scan', String(progress));
      frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    });
    observer.observe(el);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [reduced, seconds, stages]);
  return <span className="feature-art" aria-hidden="true" ref={art}>
    <span className="job-status">{stages.at(-1)![1]}</span>
    <WorkflowDiagram view={view} />
    <span className="job-scan" />
  </span>;
}

function PlatformPreview({ view }: { view: CapabilityId }) {
  if (view === 'deployments') return (
    <>
      <div className="platform-preview-heading"><span className="platform-demo-icon"><GitBranch size={20} /></span><div><h3>{SAMPLE_RELEASE.service}</h3><p>{hero.production} · {SAMPLE_RELEASE.version}</p></div><span className="platform-demo-status"><Check size={12} /> {copy.deployed}</span></div>
      <div className="platform-commit"><GitCommitHorizontal size={15} /><span>{copy.commit}</span><code>{SAMPLE_RELEASE.commit}</code></div>
      <div className="platform-pipeline" aria-label={copy.complete}>
        {copy.pipeline.map((stage, index) => <div key={stage}><span className={index === 3 ? 'is-final' : ''}><Check size={14} /></span><p>{stage}</p></div>)}
      </div>
      <div className="platform-demo-details"><div><span>{copy.repo}</span><strong>{copy.repoName}</strong></div><div><span>{copy.branch}</span><strong><GitBranch size={12} /> {copy.branchName}</strong></div><div><span>{copy.environment}</span><strong>{hero.production}</strong></div></div>
      <div className="platform-demo-note"><CheckCheck size={14} /><span>{copy.deploymentNote}</span></div>
    </>
  );
  if (view === 'infrastructure') return (
    <>
      <div className="platform-preview-heading"><span className="platform-demo-icon"><Server size={20} /></span><div><h3>{copy.cluster}</h3><p>{copy.workloads}</p></div><span className="platform-demo-status"><Check size={12} /> {copy.healthy}</span></div>
      <div className="platform-runtime-summary">{copy.runtime.map(([value, name]) => <div key={name}><strong>{value}</strong><span>{name}</span></div>)}</div>
      {copy.resources.map(({ label, value }) => <div key={label} className="platform-resource"><span>{label}</span><strong>{value}%</strong><div><i style={{ width: value + '%' }} /></div></div>)}
      <div className="platform-demo-details">{copy.workers.map(worker => <div key={worker}><span>{worker}</span><strong><Check size={12} /> {copy.ready}</strong></div>)}</div>
      <div className="platform-demo-note"><Activity size={14} /><span>{copy.runtimeNote}</span></div>
    </>
  );
  if (view === 'logs') return (
    <>
      <div className="platform-preview-heading"><span className="platform-demo-icon"><Terminal size={20} /></span><div><h3>{SAMPLE_RELEASE.service}</h3><p>{copy.stream}</p></div><span className="platform-demo-status">{copy.logProvider}</span></div>
      <div className="platform-log-filter"><Terminal size={14} /><code>{copy.query}</code><span>{hero.production.toLowerCase()}</span></div>
      <div className="platform-log-lines">
        {SAMPLE_EVENTS.filter(event => event.source === SAMPLE_RELEASE.service).map(event => (
          <div key={event.id}><time>{event.time}</time><span>{event.level}</span><code>{event.message}</code></div>
        ))}
      </div>
      <div className="platform-demo-note"><Terminal size={14} /><span>{copy.logNote}</span></div>
    </>
  );
  return (
    <>
      <div className="platform-preview-heading"><span className="platform-demo-icon"><LockKeyhole size={20} /></span><div><h3>{copy.access}</h3><p>{copy.permissions}</p></div><span className="platform-demo-status">{copy.accessTag}</span></div>
      <div className="platform-roles">
        {copy.roles.map(([role, description]) => <div key={role}><span className="platform-role-avatar">{role[0]}</span><div><strong>{role}</strong><p>{description}</p></div><Check size={14} /></div>)}
      </div>
      <div className="platform-audit"><span>{copy.audit}</span><p><span className="platform-audit-dot" />{copy.recorded} <span>{copy.owner}</span></p></div>
      <div className="platform-demo-note"><LockKeyhole size={14} /><span>{copy.accessNote}</span></div>
    </>
  );
}

interface PlatformSectionProps {
  selected: CapabilityId;
  onSelect: (view: CapabilityId) => void;
}

export function PlatformSection({ selected, onSelect }: PlatformSectionProps) {
  const active = CAPABILITIES.find(item => item.id === selected)!;

  return (
    <section id="platform" className="platform-section landing-section" aria-labelledby="platform-title">
      <div className="landing-container">
        <div className="landing-section-intro">
          <p className="landing-section-index" data-motion>{copy.label}</p>
          <RevealTitle id="platform-title">{copy.title}</RevealTitle>
        </div>
        <div className="platform-options" role="group" aria-label={copy.selector}>
          {CAPABILITIES.map(({ id, shortLabel, description }, index) => {
            return (
              <button type="button" key={id} data-motion data-motion-order={index % 2} className="platform-option lp-card" aria-pressed={selected === id}
                aria-controls="platform-preview" onClick={() => onSelect(id)}>
                <JobArt view={id} />
                <span className="feature-copy"><strong>{shortLabel}</strong><span>{description}</span></span>
              </button>
            );
          })}
        </div>
        <div id="platform-preview" className="platform-preview lp-card" data-motion role="region" aria-label={active.view} aria-live="polite" aria-atomic="true">
          <div className="platform-preview-bar">
            <OpsPilotMark size={24} /><span>{copy.workspace}</span><ChevronRight size={13} /><span>{active.view}</span>
            <small>{copy.sample}</small>
          </div>
          <div className="platform-preview-body" key={selected}><PlatformPreview view={selected} /></div>
        </div>
      </div>
    </section>
  );
}
