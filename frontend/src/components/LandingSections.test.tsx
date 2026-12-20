import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ObservabilitySection } from './ObservabilitySection';
import { getStoredTheme } from '../lib/theme';
import { LandingPage } from '../pages/LandingPage';

afterEach(cleanup);

describe('Landing page demos', () => {
  it('filters sample logs while keeping the event details in sync', () => {
    render(<MemoryRouter><ObservabilitySection /></MemoryRouter>);
    const details = screen.getByRole('region', { name: 'Selected event details' });
    const logs = within(screen.getByRole('group', { name: 'Sample log events' }));
    fireEvent.click(logs.getByRole('button', { name: /Health check passed/ }));
    expect(details).toHaveTextContent('web-client');
    fireEvent.click(screen.getByRole('button', { name: /Errors only/ }));
    expect(logs.getAllByRole('button')).toHaveLength(1);
    expect(details).toHaveTextContent('Database connection timed out');
    fireEvent.click(screen.getByRole('button', { name: /All events/ }));
    expect(logs.getAllByRole('button')).toHaveLength(5);
    expect(details).toHaveTextContent('Health check passed');
  });

  it('restores the full stream and synchronizes the details when a timeline event is selected', () => {
    render(<MemoryRouter><ObservabilitySection /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /Errors only/ }));
    const event = screen.getByRole('button', { name: 'Inspect INFO at 12:04:03' });
    fireEvent.click(event);
    expect(event).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /All events/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Health check passed/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Selected event details' })).toHaveTextContent('web-client');
  });

  it('shows the details of the selected recovery event', () => {
    render(<MemoryRouter><ObservabilitySection /></MemoryRouter>);
    const event = screen.getByRole('button', { name: /Database connection restored/ });
    fireEvent.click(event);
    expect(event).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Selected event details' })).toHaveTextContent('Database connection restored');
  });

  it('reveals the full original walkthrough as one heading before the three steps', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const name = 'From commit to production. When a service fails, see which commit went live, which pods restarted and when the first error appeared.';
    const story = within(screen.getByRole('region', { name }));
    const heading = story.getByRole('heading', { name });
    const words = Array.from(heading.querySelectorAll('.story-word'), word => word.textContent);
    expect(words.join('').trim()).toBe(name);
    expect(story.getAllByRole('link')).toHaveLength(3);
  });

  it('opens the matching preview from the walkthrough and release replay', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('link', { name: /Follow the deployment/ }));
    expect(screen.getByRole('region', { name: 'Infrastructure overview' })).toBeInTheDocument();
    const workflow = within(screen.getByRole('navigation', { name: 'Deployment workflow' }));
    fireEvent.click(workflow.getByRole('link', { name: 'Deploy' }));
    expect(screen.getByRole('region', { name: 'Deployment pipeline' })).toBeInTheDocument();
  });

  it('moves focus to the selected preview and cycles views without returning to the selector', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const options = within(screen.getByRole('group', { name: 'Explore platform capabilities' }));
    fireEvent.click(options.getByRole('button', { name: /Access & roles/ }));
    const access = screen.getByRole('region', { name: 'Access and activity' });
    expect(access).toHaveFocus();
    expect(access).toHaveTextContent('Pod restart approved');
    expect(access).toHaveTextContent(/expected impact before approving/);
    fireEvent.click(screen.getByRole('button', { name: 'Next view, Deployment pipeline' }));
    expect(options.getByRole('button', { pressed: true })).toHaveTextContent('Deployments');
    fireEvent.click(screen.getByRole('button', { name: 'Previous view, Access and activity' }));
    expect(options.getByRole('button', { pressed: true })).toHaveTextContent('Access & roles');
  });

  it('switches all four platform views with one active selection', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const options = within(screen.getByRole('group', { name: 'Explore platform capabilities' }));
    for (const [index, name] of ['Deployment pipeline', 'Infrastructure overview', 'Service logs', 'Access and activity'].entries()) {
      const button = options.getAllByRole('button')[index]!;
      fireEvent.click(button);
      expect(options.getByRole('button', { pressed: true })).toBe(button);
      expect(screen.getByRole('region', { name })).toBeInTheDocument();
    }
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

  it('goes straight from the walkthrough to the platform preview', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const story = screen.getByRole('region', { name: /From commit to production/ });
    expect(story.nextElementSibling).toBe(screen.getByRole('region', { name: 'Inside the workspace.' }));
    expect(screen.queryByText(/Pending approvals/)).not.toBeInTheDocument();
  });

  it('goes from alert grouping to team examples with two workspace counts', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const alerts = screen.getByRole('region', { name: /Group alerts/ });
    const roles = screen.getByRole('region', { name: 'OpsPilot by role' });
    expect(alerts.nextElementSibling).toBe(roles);
    expect(within(roles).getAllByRole('term').map(term => term.textContent))
      .toEqual(['Workspace previews', 'Workspace roles']);
    expect(screen.queryByRole('link', { name: 'Integrations' })).not.toBeInTheDocument();
  });

  it('updates grouping counts when the alert window changes', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const slider = screen.getByRole('slider', { name: 'Grouping window' });
    const groups = screen.getByText('Groups').nextElementSibling!;
    const initial = groups.textContent;
    fireEvent.change(slider, { target: { value: '30' } });
    expect(slider).toHaveAttribute('aria-valuetext', '30 min');
    expect(groups.textContent).not.toEqual(initial);
  });

  it('links to existing sections on desktop and mobile without advertising paid plans', () => {
    const { container } = render(<MemoryRouter><LandingPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    const mobile = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
    expect(mobile.getByRole('link', { name: 'Teams' })).toHaveAttribute('href', '#teams');
    expect(mobile.getByRole('link', { name: 'Alert grouping demo' })).toHaveAttribute('href', '#controls');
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
    const section = within(screen.getByRole('region', { name: 'Frequently asked questions' }));
    const [first, second] = section.getAllByRole('button');
    expect(first).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(second);
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(second).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(second);
    expect(section.queryByRole('button', { expanded: true })).toBeNull();
  });

  it('keeps both alert counters consistent when sources are disabled', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const controls = within(screen.getByRole('region', { name: /Group alerts/ }));
    for (const button of controls.getAllByRole('switch')) fireEvent.click(button);
    for (const value of controls.getAllByRole('definition')) expect(value).toHaveTextContent(/^0$/);
    fireEvent.click(controls.getByRole('switch', { name: 'Pod health' }));
    const [total, groups, grouped] = controls.getAllByRole('definition').map(el => Number(el.textContent));
    expect(total).toBeGreaterThan(0);
    expect(groups + grouped).toBe(total);
  });

  it('keeps a hovered menu open on the first click and closes it on the next', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const primary = within(screen.getByRole('navigation', { name: 'Primary navigation' }));
    const menu = primary.getByRole('button', { name: 'How it works' });
    fireEvent(menu, Object.assign(new MouseEvent('pointerover', { bubbles: true }), { pointerType: 'mouse' }));
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(menu, { detail: 1 });
    expect(primary.getByRole('link', { name: 'How it works' })).toHaveAttribute('href', '#architecture');
    expect(primary.getByRole('link', { name: 'Workspace preview' })).toHaveAttribute('href', '#platform-preview');
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(menu, { detail: 1 });
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  it('changes the active team example and restores focus when a flyout is dismissed', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const developer = screen.getByRole('button', { name: 'Developer' });
    fireEvent.click(developer);
    expect(developer).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Open a failed build/)).toHaveAttribute('aria-hidden', 'false');
    expect(screen.getByText(/Check which pods restarted/)).toHaveAttribute('aria-hidden', 'true');
    const menu = screen.getByRole('button', { name: 'Platform' });
    fireEvent.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(menu).toHaveFocus();
    expect(menu).toHaveAttribute('aria-expanded', 'false');
  });
});
