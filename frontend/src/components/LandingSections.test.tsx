import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { getStoredTheme } from '../lib/theme';
import { LandingPage } from '../pages/LandingPage';

afterEach(cleanup);

describe('Landing page overview', () => {
  it('reveals the full original walkthrough as one heading before the three steps', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const name = 'From commit to production. When a service fails, see which commit went live, which pods restarted and when the first error appeared.';
    const story = within(screen.getByRole('region', { name }));
    const heading = story.getByRole('heading', { name });
    const words = Array.from(heading.querySelectorAll('.story-word'), word => word.textContent);
    expect(words.join('').trim()).toBe(name);
    expect(story.getAllByRole('link')).toHaveLength(3);
  });

  it('links each walkthrough step to its matching feature', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const story = within(screen.getByRole('region', { name: /From commit to production/ }));
    const features = within(screen.getByRole('region', { name: 'One view of your stack.' }));
    const headings = features.getAllByRole('heading', { level: 3 });
    expect(headings.map(heading => heading.textContent)).toEqual(['Deployments', 'Service health', 'AI log analysis']);
    story.getAllByRole('link').forEach((link, index) => {
      const target = document.querySelector(link.getAttribute('href')!);
      expect(target).toContainElement(headings[index]);
    });
  });

  it('explains incident response without displaying deployment records on the public page', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const response = screen.getByRole('region', { name: 'From alert to recovery.' });
    const steps = within(response).getAllByRole('listitem');
    expect(steps).toHaveLength(3);
    expect(steps[1]).toHaveTextContent(/authorized teammate/);
    expect(screen.getByRole('main')).not.toHaveTextContent(/\bcommit\s+[a-f0-9]{7,40}\b|\bv?\d+\.\d+\.\d+\b/i);
    const footer = within(screen.getByRole('contentinfo'));
    expect(footer.getByRole('link', { name: 'Incident response' })).toHaveAttribute('href', '#' + response.id);
  });

  it('explains supported tools and team responsibilities before the FAQ and signup', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const sections = within(screen.getByRole('main')).getAllByRole('region');
    expect(sections.slice(2).map(section => section.id)).toEqual(['platform', 'incident', 'teams', 'integrations', 'faq', 'get-started']);
    const integrations = within(screen.getByRole('region', { name: 'Keep the tools you use.' }));
    for (const tool of ['GitHub Actions', 'Docker', 'Grafana', 'Slack']) {
      expect(integrations.getByText(tool, { exact: false })).toBeInTheDocument();
    }
    const teams = within(screen.getByRole('region', { name: 'One workspace for the whole team.' }));
    expect(teams.getAllByRole('term').map(role => role.textContent)).toEqual(['Developers', 'DevOps engineers', 'Admins']);
    const closing = within(screen.getByRole('region', { name: 'Ready for your next release?' }));
    expect(closing.getByRole('link')).toHaveAttribute('href', '/signup');
    const footer = within(screen.getByRole('contentinfo'));
    expect(footer.getByRole('link', { name: 'Back to top' })).toHaveAttribute('href', '#home');
    expect(footer.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  });
});

describe('Landing page controls', () => {
  it('restores the shared theme across visits and switches back to dark', () => {
    const first = render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const theme = screen.getByRole('button', { name: 'Light mode' });
    expect(screen.getByRole('banner')).not.toContainElement(theme);
    expect(theme).toHaveTextContent(/^$/);
    expect(theme.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(theme);
    expect(getStoredTheme()).toBe('light');
    expect(first.container.firstElementChild).toHaveAttribute('data-light');
    expect(screen.getByRole('button', { name: 'Dark mode' })).toBeInTheDocument();
    first.unmount();
    const next = render(<MemoryRouter><LandingPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Dark mode' }));
    expect(next.container.firstElementChild).not.toHaveAttribute('data-light');
    expect(getStoredTheme()).toBe('dark');
  });

  it('links to existing sections on desktop and mobile without advertising paid plans', () => {
    const { container } = render(<MemoryRouter><LandingPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    const mobile = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
    expect(mobile.getByRole('link', { name: 'Teams' })).toHaveAttribute('href', '#teams');
    expect(mobile.getByRole('link', { name: 'FAQ' })).toHaveAttribute('href', '#faq');
    expect(container).not.toHaveTextContent(/pricing|billing period|start free|sample plans/i);
    for (const anchor of container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
      expect(document.getElementById(anchor.hash.slice(1)), anchor.hash).toBeInTheDocument();
    }
    const footer = container.querySelector('footer')!;
    const theme = container.querySelector<HTMLElement>('.lp-theme')!;
    expect(theme.inert).toBe(true);
    expect(footer.inert).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(footer.inert).toBe(false);
    expect(theme.inert).toBe(false);
  });
});

describe('Landing motion controls', () => {
  it('opens only one answer and allows the active answer to close', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const section = within(screen.getByRole('region', { name: 'Common questions.' }));
    const [first, second] = section.getAllByRole('button');
    expect(section.queryByRole('button', { expanded: true })).toBeNull();
    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(first.getAttribute('aria-controls')!)).toHaveTextContent(/existing pipeline/);
    fireEvent.click(second);
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(second).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(second);
    expect(section.queryByRole('button', { expanded: true })).toBeNull();
  });

  it('keeps a hovered menu open on the first click and closes it on the next', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const primary = within(screen.getByRole('navigation', { name: 'Primary navigation' }));
    const menu = primary.getByRole('button', { name: 'How it works' });
    fireEvent(menu, Object.assign(new MouseEvent('pointerover', { bubbles: true }), { pointerType: 'mouse' }));
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(menu, { detail: 1 });
    expect(primary.getByRole('link', { name: 'How it works' })).toHaveAttribute('href', '#architecture');
    expect(primary.getByRole('link', { name: 'Platform overview' })).toHaveAttribute('href', '#platform');
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(menu, { detail: 1 });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  it('restores focus when a flyout is dismissed', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const menu = screen.getByRole('button', { name: 'Platform' });
    fireEvent.click(menu);
    const primary = within(screen.getByRole('navigation', { name: 'Primary navigation' }));
    for (const name of ['Deployments', 'Service health', 'AI log analysis']) {
      const link = primary.getByRole('link', { name });
      expect(document.querySelector(link.getAttribute('href')!)).toContainElement(screen.getByRole('heading', { name }));
    }
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(menu).toHaveFocus();
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
});
