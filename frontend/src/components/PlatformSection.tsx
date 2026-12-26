import { LandingIllustration } from './LandingIllustrations';
import { platform } from '../lib/landingDemo';
import '../styles/platform.css';

const icons = { 'platform-preview': 'release', infrastructure: 'health', observability: 'console' } as const;

export function PlatformSection() {
  return (
    <section id="platform" className="landing-container landing-section platform-section" aria-labelledby="platform-title">
      <h2 id="platform-title">{platform.title}</h2>
      <ul className="platform-features">
        {platform.features.map(({ id, title, text }) => (
          <li key={id} id={id}>
            <LandingIllustration name={icons[id]} />
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
