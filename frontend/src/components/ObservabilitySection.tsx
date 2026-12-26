import { incident } from '../lib/landingDemo';
import '../styles/observability.css';

export function ObservabilitySection() {
  return (
    <section id="incident" className="landing-section lp-incident" aria-labelledby="incident-title">
      <div className="landing-container">
        <div>
          <h2 id="incident-title">{incident.title}</h2>
          <p>{incident.intro}</p>
        </div>
        <ol role="list">
          {incident.steps.map(([title, description]) => (
            <li key={title}>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
