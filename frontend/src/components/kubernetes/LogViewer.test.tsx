import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { LogViewer } from './LogViewer';
import { api } from '../../services/api';

vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1 } }) }));
vi.mock('../../services/api', () => ({
  api: {
    getWatcherPods: vi.fn(async () => ['east', 'west'].map(namespace => ({
      namespace, name: 'web', status: 'Running', containers: ['app'],
    }))),
    getWatcherStatus: vi.fn(async () => ({ connected: true })),
    getWatcherStreamUrl: vi.fn((namespace, name) => '/' + namespace + '/' + name),
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('switches streams by namespace and avoids reconnecting when pause is toggled', async () => {
  const user = userEvent.setup();
  const close = vi.fn();
  vi.stubGlobal('EventSource', class extends EventTarget { close = close; });
  const select = vi.fn();
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <LogViewer onSelectPod={select} />
    </QueryClientProvider>
  );
  const picker = screen.getByRole('combobox', { name: 'Pod' });
  await waitFor(() => expect(picker).toHaveValue('east/web'));
  await user.selectOptions(picker, 'west/web');
  expect(select).toHaveBeenLastCalledWith('web', 'west');
  expect(api.getWatcherStreamUrl).toHaveBeenLastCalledWith('west', 'web', undefined, 100);
  expect(close).toHaveBeenCalledTimes(1);
  await user.click(screen.getByTitle('Pause Live Stream'));
  await user.click(screen.getByTitle('Resume Live Stream'));
  expect(api.getWatcherStreamUrl).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(close).toHaveBeenCalledTimes(2);
});
