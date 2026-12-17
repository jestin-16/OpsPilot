import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { DashboardAtmosphere } from './DashboardAtmosphere';
import { MetricSparkline } from './MetricSparkline';
import { LiveTelemetryTicker } from './LiveTelemetryTicker';
import { InfrastructureConduit } from './InfrastructureConduit';
import * as copilotEvents from '../../lib/copilotEvents';

describe('Dashboard Cinematic Components', () => {
  it('renders DashboardAtmosphere with aria-hidden canvas', () => {
    const { container } = render(<DashboardAtmosphere />);
    const canvas = container.querySelector('canvas');
    expect(canvas).toBeInTheDocument();
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
  });

  it('renders MetricSparkline wave, gauge, radar, and bars', () => {
    const { container: waveContainer } = render(<MetricSparkline type="wave" color="#526c57" />);
    expect(waveContainer.querySelector('svg')).toBeInTheDocument();

    const { container: gaugeContainer } = render(<MetricSparkline type="gauge" value={88} color="#10b981" />);
    expect(screen.getByText('88%')).toBeInTheDocument();
    expect(gaugeContainer.querySelector('svg')).toBeInTheDocument();

    const { container: radarContainer } = render(<MetricSparkline type="radar" value={2} />);
    expect(radarContainer.querySelector('.animate-ping')).toBeInTheDocument();

    const { container: barsContainer } = render(<MetricSparkline type="bars" value={95} color="#526c57" />);
    expect(barsContainer.querySelectorAll('.rounded-full').length).toBeGreaterThan(0);
  });

  it('renders LiveTelemetryTicker and triggers AI Copilot on click', () => {
    const spy = vi.spyOn(copilotEvents, 'openAiCopilot');
    render(
      <LiveTelemetryTicker
        systemStatusText="All Systems Operational"
        isOperational={true}
      />
    );

    expect(screen.getByText('All Systems Operational')).toBeInTheDocument();

    const aiButton = screen.getByRole('button', { name: /ai diagnostics/i });
    expect(aiButton).toBeInTheDocument();

    fireEvent.click(aiButton);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('renders InfrastructureConduit and handles provider selection', () => {
    const onSelect = vi.fn();
    const mockCounts = {
      KUBERNETES: 12,
      DOCKER: 6,
      AWS: 3,
      VERCEL: 4,
      ORACLE_CLOUD: 2,
    };

    render(
      <InfrastructureConduit
        providerCounts={mockCounts}
        selectedProvider="ALL"
        onSelectProvider={onSelect}
      />
    );

    expect(screen.getByText(/Live Topology & Conduit/i)).toBeInTheDocument();
    expect(screen.getByText('Kubernetes')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('Docker Host')).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();

    // Click Docker Host
    const dockerBtn = screen.getByText('Docker Host').closest('button');
    expect(dockerBtn).not.toBeNull();
    fireEvent.click(dockerBtn!);
    expect(onSelect).toHaveBeenCalledWith('DOCKER');
  });

  it('renders clear filter button in InfrastructureConduit when provider selected', () => {
    const onSelect = vi.fn();
    render(
      <InfrastructureConduit
        providerCounts={{ KUBERNETES: 5 }}
        selectedProvider="KUBERNETES"
        onSelectProvider={onSelect}
      />
    );

    const clearBtn = screen.getByText(/Filtered: KUBERNETES/i);
    expect(clearBtn).toBeInTheDocument();
    fireEvent.click(clearBtn);
    expect(onSelect).toHaveBeenCalledWith('ALL');
  });

  it('renders custom sparkline series and LiveTelemetryTicker auto-refresh toggle', () => {
    const onToggle = vi.fn();
    const { container } = render(
      <>
        <MetricSparkline type="wave" series={[10, 40, 25, 80]} color="#526c57" />
        <MetricSparkline type="bars" series={[100, 25, 100]} color="#526c57" />
        <LiveTelemetryTicker
          systemStatusText="Operational"
          isOperational={true}
          autoRefresh={true}
          onToggleAutoRefresh={onToggle}
        />
      </>
    );

    expect(container.querySelector('svg[viewBox="0 0 160 40"]')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: /auto 30s/i });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
