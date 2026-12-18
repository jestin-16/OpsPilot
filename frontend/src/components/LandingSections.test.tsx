import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ObservabilitySection } from './ObservabilitySection';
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

  it('shows the details of the selected recovery event', () => {
    render(<MemoryRouter><ObservabilitySection /></MemoryRouter>);
    const event = screen.getByRole('button', { name: /Database connection restored/ });
    fireEvent.click(event);
    expect(event).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Selected event details' })).toHaveTextContent('Database connection restored');
  });

  it('opens the matching preview from the walkthrough and the centered hero', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('link', { name: /Follow the deployment/ }));
    expect(screen.getByRole('region', { name: 'Infrastructure overview' })).toBeInTheDocument();
    const workflow = within(screen.getByRole('navigation', { name: 'Deployment workflow' }));
    fireEvent.click(workflow.getByRole('link', { name: 'Deploy' }));
    expect(screen.getByRole('region', { name: 'Deployment pipeline' })).toBeInTheDocument();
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
  it('filters the approval queue, completes a sample action and resets it', async () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const demo = within(screen.getByRole('region', { name: /Review a fix/ }));
    expect(demo.getAllByRole('button', { name: /^Approve / })).toHaveLength(4);
    fireEvent.click(demo.getByRole('button', { name: 'Kubernetes' }));
    expect(demo.getAllByRole('button', { name: /^Approve / })).toHaveLength(2);
    fireEvent.click(demo.getByRole('button', { name: /Approve Restart failing/ }));
    await demo.findByText('1 / 4 approved');
    expect(demo.getAllByRole('button', { name: /^Approve / })).toHaveLength(1);
    fireEvent.click(demo.getByRole('button', { name: 'Reset demo' }));
    expect(demo.getAllByRole('button', { name: /^Approve / })).toHaveLength(4);
  });

  it('updates grouping counts and changes the displayed billing interval', () => {
    render(<MemoryRouter><LandingPage /></MemoryRouter>);
    const slider = screen.getByRole('slider', { name: 'Grouping window' });
    const groups = screen.getByText('Groups').nextElementSibling!;
    const initial = groups.textContent;
    fireEvent.change(slider, { target: { value: '30' } });
    expect(slider).toHaveAttribute('aria-valuetext', '30 min');
    expect(groups.textContent).not.toEqual(initial);
    const plans = within(screen.getByRole('region', { name: 'Pricing' }));
    fireEvent.click(plans.getByRole('button', { name: 'Annual' }));
    expect(plans.getByText('$290')).toBeInTheDocument();
    fireEvent.click(plans.getByRole('button', { name: 'Monthly' }));
    expect(plans.getByText('$29')).toBeInTheDocument();
  });
});
