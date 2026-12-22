import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { api, type MetricPoint } from '../services/api';

export function useMonitoringMetrics(provider: string, interval: number) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['metrics', user?.id, provider],
    queryFn: () => api.getMetrics(provider),
    refetchInterval: interval,
    retry: false,
  });
  const error = query.isError ? 'Monitoring service unavailable'
    : query.data?.status === 'UNAVAILABLE' ? query.data.error || 'Metrics unavailable' : null;
  const metrics = error ? undefined : query.data;
  const source = metrics?.source || provider;
  const limited = metrics?.status === 'LIMITED';
  const { dataUpdatedAt } = query;
  const [samples, setSamples] = useState<{ source: string; points: MetricPoint[] }>({ source, points: [] });

  // The metrics endpoint can return a single JVM reading or a Prometheus snapshot
  // without history. Chart readings observed in this session, keeping sources separate.
  useEffect(() => {
    if (!metrics) return;
    const point = {
      time: new Date(dataUpdatedAt).toLocaleTimeString(),
      cpu: metrics.cpuUsagePercent,
      memory: metrics.memoryUsedMb,
      requests: metrics.activeRequests,
    };
    setSamples(previous => ({
      source,
      points: [...(previous.source === source ? previous.points : []).slice(-59), point],
    }));
  }, [source, metrics, dataUpdatedAt]);

  const history = !metrics ? [] : metrics.history?.length > 1 ? metrics.history
    : samples.source === source ? samples.points : [];
  return { metrics, history, limited, source, error };
}
