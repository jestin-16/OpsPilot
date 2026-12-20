import { useRef } from 'react';
import { RevealTitle, SectionLabel } from './LandingMotion';
import { Activity, Check, CheckCheck, ChevronLeft, ChevronRight, GitBranch, GitCommitHorizontal, LockKeyhole, Server, Terminal } from 'lucide-react';
import { SAMPLE_EVENTS, SAMPLE_RELEASE, capabilities as CAPABILITIES, platform as copy, hero } from '../lib/landingDemo';
import { WorkflowDiagram } from './WorkflowDiagram';
import '../styles/platform.css';


export type CapabilityId = typeof CAPABILITIES[number]['id'];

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
  navigate: (target: HTMLElement) => void;
}

export function PlatformSection({ selected, onSelect, navigate }: PlatformSectionProps) {
  const preview = useRef<HTMLDivElement>(null);
  const index = CAPABILITIES.findIndex(item => item.id === selected);
  const active = CAPABILITIES[index];
  const previous = CAPABILITIES[(index + CAPABILITIES.length - 1) % CAPABILITIES.length];
  const next = CAPABILITIES[(index + 1) % CAPABILITIES.length];

  return (
    <section id="platform" className="platform-section landing-section" aria-labelledby="platform-title">
      <div className="landing-container">
        <div className="landing-section-intro">
          <div><SectionLabel>{copy.label}</SectionLabel><RevealTitle id="platform-title">{copy.title}</RevealTitle></div>
          <p data-motion>{copy.intro}</p>
        </div>
        <div className="platform-options" role="group" aria-label={copy.selector} data-motion>
          {CAPABILITIES.map(({ id, shortLabel }, i) => (
            <button type="button" key={id} className="platform-option" aria-pressed={selected === id}
              aria-controls="platform-preview" onClick={() => {
                onSelect(id);
                const panel = preview.current;
                if (!panel) return;
                const bounds = panel.getBoundingClientRect();
                if (bounds.top >= 80 && bounds.bottom <= innerHeight) panel.focus({ preventScroll: true });
                else navigate(panel);
              }}>
              <span aria-hidden="true">0{i + 1}</span>{shortLabel}
            </button>
          ))}
        </div>
        <div ref={preview} tabIndex={-1} id="platform-preview" className="platform-preview" data-motion role="region" aria-label={active.view}>
          <div className="platform-figure">
            <WorkflowDiagram key={selected} view={selected} />
            <p>{active.description}</p>
          </div>
          <div className="platform-data">
            <div className="platform-preview-bar">
              <span aria-live="polite">{active.view}</span>
              <small>{copy.sample}</small>
              <div className="preview-controls">
                <button aria-label={`Previous view, ${previous.view}`} onClick={() => onSelect(previous.id)}><ChevronLeft size={18} /></button>
                <button aria-label={`Next view, ${next.view}`} onClick={() => onSelect(next.id)}><ChevronRight size={18} /></button>
              </div>
            </div>
            <div className="platform-preview-body" key={selected}><PlatformPreview view={selected} /></div>
          </div>
        </div>
      </div>
    </section>
  );
}
