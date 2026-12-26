import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingHero } from './LandingHero';

afterEach(cleanup);

describe('Landing hero', () => {
  it('presents one headline and the product description', () => {
    render(<MemoryRouter><LandingHero /></MemoryRouter>);
    const hero = within(screen.getByRole('region', { name: /Less noise/ }));
    expect(hero.getByRole('heading', { level: 1 })).toHaveTextContent(/Less noise\.\s*More control\./);
    expect(hero.getByText(/The developer control plane/i)).toBeInTheDocument();
    expect(hero.getByText(/Track deployments, check pod health/)).toBeInTheDocument();
  });

  it('links to signup and the platform', () => {
    render(<MemoryRouter><LandingHero /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Get started' })).toHaveAttribute('href', '/signup');
    expect(screen.getByRole('link', { name: 'Explore the platform' })).toHaveAttribute('href', '#platform');
  });
});
