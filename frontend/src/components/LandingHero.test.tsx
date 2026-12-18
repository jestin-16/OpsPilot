import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingHero, ReleasePreview } from './LandingHero';

afterEach(cleanup);

describe('Landing hero', () => {
  it('presents one headline and the workflow labels in the hero', () => {
    render(<MemoryRouter><LandingHero /><ReleasePreview /></MemoryRouter>);
    const hero = within(screen.getByRole('region', { name: /Less noise/ }));
    expect(hero.getByRole('heading', { level: 1 })).toHaveTextContent(/Less noise\.\s*More control\./);
    expect(hero.getByText(/The developer control plane/i)).toBeInTheDocument();
    const flow = within(screen.getByRole('navigation', { name: 'Deployment workflow' }));
    for (const label of ['Connect', 'Deploy', 'Observe']) {
      expect(flow.getByText(label)).toBeInTheDocument();
    }
  });

  it('links to signup, the platform and the workflow section', () => {
    render(<MemoryRouter><LandingHero /><ReleasePreview /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Get started' })).toHaveAttribute('href', '/signup');
    expect(screen.getByRole('link', { name: 'Explore the platform' })).toHaveAttribute('href', '#platform');
    expect(screen.getByRole('link', { name: 'Connect' })).toHaveAttribute('href', '#architecture');
    expect(screen.getByRole('link', { name: 'Deploy' })).toHaveAttribute('href', '#platform-preview');
    expect(screen.getByRole('link', { name: 'Observe' })).toHaveAttribute('href', '#observability');
  });

  it('replays the sample deployment without navigating away', () => {
    render(<MemoryRouter><LandingHero /><ReleasePreview /></MemoryRouter>);
    const output = screen.getByText('Deployment complete. All pods ready.');
    fireEvent.click(screen.getByRole('button', { name: 'Replay sample release' }));
    expect(output).not.toBeInTheDocument();
    expect(screen.getByText('Deployment complete. All pods ready.')).toBeInTheDocument();
    expect(screen.getByText('8/8 pods ready')).toBeInTheDocument();
  });
});
