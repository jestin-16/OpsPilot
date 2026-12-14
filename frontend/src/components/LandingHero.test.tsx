import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingHero } from './LandingHero';

afterEach(cleanup);

describe('Landing hero', () => {
  it('keeps the original headline, infrastructure photo and workflow labels together', () => {
    render(<MemoryRouter><LandingHero /></MemoryRouter>);
    const hero = within(screen.getByRole('region', { name: /Less noise/ }));
    expect(hero.getByRole('heading', { level: 1 })).toHaveTextContent(/Less noise\.\s*More control\./);
    expect(hero.getByRole('img')).toHaveAttribute('src', '/opspilot-hero-servers.jpg');
    for (const label of ['Connect', 'Deploy', 'Observe']) {
      expect(hero.getByText(label)).toBeInTheDocument();
    }
  });

  it('links to signup and the platform section', () => {
    render(<MemoryRouter><LandingHero /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Get started' })).toHaveAttribute('href', '/signup');
    expect(screen.getByRole('link', { name: 'Explore the platform' })).toHaveAttribute('href', '#platform');
  });
});
