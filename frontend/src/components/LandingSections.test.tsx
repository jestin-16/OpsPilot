import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ObservabilitySection } from './ObservabilitySection';
import { PlatformSection } from './PlatformSection';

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

  it('switches all four platform views with one active selection', () => {
    render(<PlatformSection />);
    const options = within(screen.getByRole('group', { name: 'Explore platform capabilities' }));
    for (const [index, name] of ['Deployment pipeline', 'Infrastructure overview', 'Service logs', 'Access and activity'].entries()) {
      const button = options.getAllByRole('button')[index]!;
      fireEvent.click(button);
      expect(options.getByRole('button', { pressed: true })).toBe(button);
      expect(screen.getByRole('region', { name })).toBeInTheDocument();
    }
  });
});
