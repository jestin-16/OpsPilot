import { useState } from 'react';
import { Bell, ChartNoAxesCombined, GitBranch, Plus, Server } from 'lucide-react';
import { faq, integrations, teams } from '../lib/landingDemo';
import { LandingIllustration } from './LandingIllustrations';
import { Expand } from './LandingMotion';

const toolIcons = { Builds: GitBranch, Infrastructure: Server, Monitoring: ChartNoAxesCombined, Notifications: Bell };

export function Integrations() {
  return (
    <section id="integrations" className="landing-container landing-section lp-integrations" aria-labelledby="integrations-title">
      <h2 id="integrations-title">Keep the tools you use.</h2>
      <p>Connect your pipeline, watch your services and send alerts where your team already works.</p>
      <dl>
        {integrations.map(({ name, tools }) => {
          const Icon = toolIcons[name];
          return (
            <div key={name}>
              <dt><Icon size={20} strokeWidth={1.7} aria-hidden="true" />{name}</dt>
              {tools.map(tool => <dd key={tool}>{tool}</dd>)}
            </div>
          );
        })}
      </dl>
    </section>
  );
}

export function TeamExamples() {
  return (
    <section id="teams" className="landing-container landing-section lp-teams" aria-labelledby="teams-title">
      <LandingIllustration name="workspace" />
      <div>
        <h2 id="teams-title">One workspace for the whole team.</h2>
        <dl>
          {teams.map(([role, example]) => (
            <div key={role}>
              <dt>{role}</dt>
              <dd>{example}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

export function Questions() {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section id="faq" className="landing-container landing-section lp-faq" aria-labelledby="faq-title">
      <h2 id="faq-title">{faq.title}</h2>
      <div>{faq.items.map(([question, answer], i) =>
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
