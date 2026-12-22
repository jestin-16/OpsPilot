import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, axiosInstance } from './api';

afterEach(() => { vi.restoreAllMocks(); });

describe('operational API data', () => {
  it('collects every project page and propagates later page failures', async () => {
    const get = vi.spyOn(axiosInstance, 'get')
      .mockResolvedValueOnce({ data: { content: [{ id: 10 }], totalPages: 2, last: false } })
      .mockResolvedValueOnce({ data: { content: [{ id: 20 }], totalPages: 2, last: true } });
    expect(await api.getProjects()).toEqual([{ id: 10 }, { id: 20 }]);
    expect(get.mock.calls[1][0]).toContain('page=1');
    get.mockResolvedValueOnce({ data: { content: [{ id: 10 }], totalPages: 2 } })
      .mockRejectedValueOnce(new Error('offline'));
    await expect(api.getProjects()).rejects.toThrow('offline');
  });

  it('preserves disabled integrations, disconnected watchers and stale Docker timestamps', async () => {
    const health = { overallStatus: 'CRITICAL', integrations: [{ provider: 'LOKI', status: 'DISABLED' }] };
    const source = [{ id: 1, status: 'STALE', lastSeenAt: null }];
    const watcher = { connected: false, enabled: false, message: 'Disabled' };
    vi.spyOn(axiosInstance, 'get')
      .mockResolvedValueOnce({ data: health })
      .mockResolvedValueOnce({ data: source })
      .mockResolvedValueOnce({ data: watcher })
      .mockResolvedValueOnce({ data: { status: 'Disconnected', podCount: 0 } });
    expect(await api.getIntegrationHealth()).toEqual(health);
    expect(await api.getDockerSources()).toEqual(source);
    expect(await api.getWatcherStatus()).toEqual(watcher);
    expect(await api.getKubernetesOverview()).toEqual({ status: 'Disconnected', podCount: 0 });
  });

  it('distinguishes an empty inventory from an unavailable service', async () => {
    const get = vi.spyOn(axiosInstance, 'get').mockResolvedValue({ data: [] });
    for (const load of [api.getWatcherPods, api.getEnhancedPods, api.getKubernetesPods,
      api.getKubernetesNodes, api.getKubernetesServices, api.getKubernetesNamespaces,
      api.getDockerSources, () => api.getWatcherLogs('default', 'test')]) {
      expect(await load()).toEqual([]);
    }
    get.mockResolvedValueOnce({ data: {} });
    await expect(api.getKubernetesPodDetails('testing', 'web')).rejects.toThrow('unavailable');
    get.mockRejectedValue(new Error('offline'));
    await expect(api.getIntegrationHealth()).rejects.toThrow('offline');
    await expect(api.getDockerSources()).rejects.toThrow('offline');
    await expect(api.getClusterHealthSummary()).rejects.toThrow('offline');
  });
});
