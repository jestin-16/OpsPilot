import { ReleasePreview } from './LandingHero';
import { RevealTitle, SectionLabel } from './LandingMotion';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, ChevronRight, GitBranch, Search, Terminal } from 'lucide-react';
import { SAMPLE_EVENTS, SAMPLE_RELEASE, logs as copy, platform, hero } from '../lib/landingDemo';
import '../styles/observability.css';

export function ObservabilitySection({ onDeploy }: { onDeploy?: () => void }) {
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string>('timeout');
  const events = errorsOnly ? SAMPLE_EVENTS.filter(event => event.level === 'ERROR') : SAMPLE_EVENTS;
  const selected = events.find(event => event.id === selectedId) ?? events[0]!;

  return (
    <section id="observability" className="observability-section landing-section" aria-labelledby="observability-title">
      <div className="landing-container">
        <div className="lp-split observability-intro">
          <div>
            <SectionLabel>{copy.label}</SectionLabel>
            <RevealTitle id="observability-title">{copy.title}</RevealTitle>
            <p className="lp-description" data-motion>{copy.intro}</p>
          </div>
          <ReleasePreview onDeploy={onDeploy} />
        </div>
      </div>
      <div className="log-stage">
        <div className="observability-demo landing-container" data-motion>
          <div className="observability-toolbar">
            <div className="observability-breadcrumb"><Terminal size={16} aria-hidden="true" /><span>{platform.workspace}</span><ChevronRight size={12} aria-hidden="true" /><strong>{copy.name}</strong></div>
            <span className="observability-sample">{platform.sample}</span>
          </div>
          <div className="event-timeline" role="group" aria-label="Release timeline">
            {SAMPLE_EVENTS.map(event => <button key={event.id} type="button" data-level={event.level} aria-pressed={selected.id === event.id}
              aria-label={`Inspect ${event.level} at ${event.time}`} aria-controls="observability-event-detail"
              onClick={() => { setErrorsOnly(false); setSelectedId(event.id); }}>
              <i />{event.time}
            </button>)}
          </div>
          <div className="observability-demo-body">
            <div className="observability-stream">
              <div className="observability-filters">
                <div role="group" aria-label={copy.filter}>
                  <button type="button" aria-pressed={!errorsOnly} aria-controls="observability-events" onClick={() => setErrorsOnly(false)}>{copy.all} <span>{SAMPLE_EVENTS.length}</span></button>
                  <button type="button" aria-pressed={errorsOnly} aria-controls="observability-events" onClick={() => setErrorsOnly(true)}>{copy.errors} <span>{SAMPLE_EVENTS.filter(event => event.level === 'ERROR').length}</span></button>
                </div>
                <span>{hero.production.toLowerCase()}</span>
              </div>
              <div className="observability-list-heading"><span>{copy.time}</span><span>{copy.event}</span></div>
              <div id="observability-events" role="group" aria-label={copy.group} className="observability-events">
                {events.map(event => (
                  <button key={event.id} type="button" className="observability-event" aria-pressed={selected.id === event.id} aria-controls="observability-event-detail" onClick={() => setSelectedId(event.id)}>
                    <span className="observability-event-meta"><time>{event.time}</time><span className={`observability-level is-${event.level.toLowerCase()}`}>{event.level}</span></span>
                    <span className="observability-event-copy"><strong>{event.message}</strong><span>{event.source}</span></span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                ))}
              </div>
              <p className="observability-event-count" role="status">{copy.count(events.length)} <span>{copy.select}</span></p>
            </div>

            <div id="observability-event-detail" className="observability-detail" role="region" aria-label={copy.details} aria-live="polite" aria-atomic="true">
              <p className="observability-eyebrow"><Search size={13} aria-hidden="true" /> {copy.detailTitle}</p>
              <h3 key={selected.id}>{selected.message}</h3>
              <p className="observability-detail-description">{selected.detail}</p>
              <dl>
                <div><dt>{copy.service}</dt><dd>{selected.source}</dd></div>
                <div><dt>{copy.source}</dt><dd>{selected.origin}</dd></div>
                <div><dt>{copy.timestamp}</dt><dd>{selected.time} {copy.utc}</dd></div>
                <div><dt>{copy.level}</dt><dd>{selected.level}</dd></div>
              </dl>
              <div className="observability-release"><GitBranch size={17} aria-hidden="true" /><div><span>{copy.release}</span><strong>{selected.source === 'web-client' ? copy.other : `${SAMPLE_RELEASE.service} · ${SAMPLE_RELEASE.version}`}</strong><p>{platform.branchName} · {selected.source === SAMPLE_RELEASE.service && `${SAMPLE_RELEASE.commit} · `}{copy.releaseTime}</p></div></div>
              <p className="observability-context-note">{copy.note}</p>
            </div>
          </div>
        </div>

        <div className="observability-footer"><Link to="/logs">{copy.open} <ArrowRight size={15} aria-hidden="true" /></Link></div>
      </div>
    </section>
  );
}
