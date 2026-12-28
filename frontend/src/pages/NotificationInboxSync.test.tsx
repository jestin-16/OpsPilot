import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NotificationCenter } from './NotificationCenter';
import { SidebarLayout } from '../components/SidebarLayout';
import { AuthContext } from '../context/AuthContext';
import { ProjectContext } from '../context/ProjectContext';
import {
  api,
  type NotificationFeedParams,
  type NotificationFeedResponse,
  type NotificationItemDto,
  type NotificationSummaryResponse,
  type Project,
} from '../services/api';
import { classifyTool, isAiAlertNotification, isNotificationUnread } from '../lib/notificationRouting';
import { compareNotificationKeyDesc, resetNotificationSyncState } from '../lib/notificationEvents';
import { notificationKeys } from '../hooks/useNotifications';

vi.mock('../services/api', () => ({
  api: {
    getNotifications: vi.fn(),
    getNotificationFeed: vi.fn(),
    getNotificationSummary: vi.fn(),
    getIncidentGroupNotifications: vi.fn(),
    markNotificationRead: vi.fn(),
    markAllNotificationsRead: vi.fn(),
    analyzeNotification: vi.fn(),
  },
}));

vi.mock('../services/projectApi', async () => {
  const actual = await vi.importActual<typeof import('../services/projectApi')>('../services/projectApi');
  return {
    ...actual,
    projectApi: {
      ...actual.projectApi,
      listIntegrations: vi.fn().mockResolvedValue([]),
    },
  };
});

const ALPHA: Project = {
  id: 1,
  projectName: 'Alpha',
  name: 'Alpha',
  environment: 'prod',
  status: 'Active',
  createdAt: '2026-12-01T00:00:00Z',
} as Project;

const BETA: Project = {
  id: 2,
  projectName: 'Beta',
  name: 'Beta',
  environment: 'staging',
  status: 'Active',
  createdAt: '2026-12-02T00:00:00Z',
} as Project;

const OWNER_USER = { id: 10, name: 'Owner', email: 'owner@example.com', roles: ['DEVELOPER'] };
const ADMIN_USER = { id: 30, name: 'Admin', email: 'admin@example.com', roles: ['ADMIN'] };

function makeNotice(overrides: Partial<NotificationItemDto>): NotificationItemDto {
  return {
    notificationId: 1,
    type: 'SYSTEM_ALERT',
    sourceType: 'SYSTEM_LOGS',
    title: 'Alert',
    message: 'Alert message',
    read: false,
    createdAt: '2026-12-28T09:00:00Z',
    groupCount: 1,
    groupHasUnread: overrides.read ? false : true,
    ...overrides,
  };
}

function makeHttpError(status: number, message: string): Error & { response: { status: number; data: { message: string } } } {
  const err = new Error(message) as Error & { response: { status: number; data: { message: string } } };
  err.response = { status, data: { message } };
  return err;
}

function summarize(items: NotificationItemDto[], projectId?: number | null): NotificationSummaryResponse {
  const scoped = items.filter((n) => projectId == null || n.projectId == null || n.projectId === projectId);
  const toolCounts: Record<string, number> = {
    cicd: 0,
    kubernetes: 0,
    docker: 0,
    blackbox: 0,
    logs: 0,
    deployments: 0,
    metrics: 0,
  };
  let unreadCount = 0;
  let unreadAiCount = 0;
  let latestUnreadAiAlert: NotificationItemDto | null = null;
  for (const n of scoped) {
    toolCounts[classifyTool(n).tab] += 1;
    if (isNotificationUnread(n)) {
      unreadCount += 1;
      if (isAiAlertNotification(n)) {
        unreadAiCount += 1;
        if (!latestUnreadAiAlert) latestUnreadAiAlert = { ...n };
      }
    }
  }
  return {
    totalCount: scoped.length,
    unreadCount,
    unreadAiCount,
    latestUnreadAiAlert,
    toolCounts,
  };
}

function encodeCursor(item: NotificationItemDto): string {
  return `k:${item.createdAt}|${item.notificationId}`;
}

function decodeCursor(cursor: string): { createdAt: string; notificationId: number } | null {
  if (!cursor.startsWith('k:')) return null;
  const sep = cursor.lastIndexOf('|');
  if (sep <= 2) return null;
  const createdAt = cursor.slice(2, sep);
  const notificationId = Number(cursor.slice(sep + 1));
  if (Number.isNaN(notificationId)) return null;
  return { createdAt, notificationId };
}

function paginate(
  items: NotificationItemDto[],
  params: NotificationFeedParams = {},
): NotificationFeedResponse {
  const limit = params.limit ?? 25;
  const q = params.search?.trim().toLowerCase() ?? '';
  const filtered = items
    .filter((n) => params.projectId == null || n.projectId == null || n.projectId === params.projectId)
    .filter((n) => !params.unreadOnly || !n.read)
    .filter((n) => !params.tool || params.tool === 'all' || classifyTool(n).tab === params.tool)
    .filter((n) => {
      if (!q) return true;
      return `${n.title ?? ''} ${n.message ?? ''} ${n.sourceType ?? ''} ${n.aiExplanation ?? ''} ${n.aiRemediation ?? ''}`
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => compareNotificationKeyDesc(a, b));

  let rows: NotificationItemDto[];
  if (params.groupByIncident) {
    const grouped = new Map<string, NotificationItemDto[]>();
    for (const n of filtered) {
      const key = n.projectId && n.incidentId ? `inc-${n.projectId}-${n.incidentId}` : `id-${n.notificationId}`;
      const list = grouped.get(key);
      if (list) list.push(n);
      else grouped.set(key, [n]);
    }
    rows = [...grouped.values()]
      .map((members) => ({
        ...members[0],
        groupCount: members.length,
        groupHasUnread: members.some((m) => !m.read),
        groupLatestCreatedAt: members[0].createdAt,
      }))
      .sort((a, b) => compareNotificationKeyDesc(a, b));
  } else {
    rows = filtered.map((n) => ({ ...n, groupCount: 1, groupHasUnread: !n.read }));
  }

  let afterCursor = rows;
  if (params.cursor) {
    const decoded = decodeCursor(params.cursor);
    if (decoded) {
      afterCursor = rows.filter((row) => compareNotificationKeyDesc(row, decoded) > 0);
    }
  }
  const slice = afterCursor.slice(0, limit);
  const hasMore = afterCursor.length > limit;
  return {
    items: slice,
    nextCursor: hasMore && slice.length > 0 ? encodeCursor(slice[slice.length - 1]) : null,
    hasMore,
  };
}

function wireServer(
  getItems: () => NotificationItemDto[],
  overrides?: {
    onRead?: (id: number) => void;
    onReadAll?: (pid?: number | null) => void;
  },
) {
  vi.mocked(api.getNotificationSummary).mockImplementation(async (pid) => summarize(getItems(), pid));
  vi.mocked(api.getNotificationFeed).mockImplementation(async (params) => paginate(getItems(), params));
  vi.mocked(api.getIncidentGroupNotifications).mockImplementation(async (projectId, incidentId, params) => {
    const groupRows = getItems().filter((n) => n.projectId === projectId && n.incidentId === incidentId);
    return paginate(groupRows, { ...params, projectId, groupByIncident: false });
  });
  vi.mocked(api.markNotificationRead).mockImplementation(async (id) => {
    overrides?.onRead?.(id);
    const found = getItems().find((n) => n.notificationId === id);
    if (found) found.read = true;
    return found ? { ...found, read: true } : makeNotice({ notificationId: id, read: true });
  });
  vi.mocked(api.markAllNotificationsRead).mockImplementation(async (pid) => {
    overrides?.onReadAll?.(pid);
    getItems().forEach((n) => {
      if (pid == null || n.projectId == null || n.projectId === pid) n.read = true;
    });
  });
}

const LocationProbe: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="current-location">{`${loc.pathname}${loc.search}`}</div>;
};

interface HarnessProps {
  initialProjectId?: number | null;
  initialRoute?: string;
  initialUser?: typeof OWNER_USER;
  projects?: Project[];
  queryClient?: QueryClient;
  children?: React.ReactNode;
}

const Harness: React.FC<HarnessProps> = ({
  initialProjectId = 1,
  initialRoute = '/notifications',
  initialUser = OWNER_USER,
  projects = [ALPHA, BETA],
  queryClient: externalClient,
  children,
}) => {
  const [projectId, setProjectId] = useState<number | null>(initialProjectId);
  const [user, setUser] = useState(initialUser);
  const [queryClient] = useState(
    () => externalClient ?? new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } }),
  );
  const currentProject = projectId == null ? null : projects.find((p) => p.id === projectId) ?? null;

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          user,
          token: 'test-token',
          login: vi.fn(),
          logout: vi.fn().mockResolvedValue(undefined),
          isAuthenticated: true,
          isSessionLoading: false,
        }}
      >
        <MemoryRouter initialEntries={[initialRoute]}>
          <ProjectContext.Provider
            value={{
              projects,
              projectsLoading: false,
              projectsError: false,
              currentProject,
              currentProjectId: projectId,
              selectProject: setProjectId,
              refreshProjects: vi.fn().mockResolvedValue(undefined),
            }}
          >
            <LocationProbe />
            <div className="mb-2 flex gap-2">
              <button type="button" onClick={() => setProjectId(1)}>Harness Alpha</button>
              <button type="button" onClick={() => setProjectId(2)}>Harness Beta</button>
              <button type="button" onClick={() => setProjectId(null)}>Harness All</button>
              <button type="button" onClick={() => setUser(ADMIN_USER)}>Harness Admin</button>
            </div>
            <Routes>
              <Route path="/notifications" element={<NotificationCenter />} />
              <Route path="/dashboard" element={<SidebarLayout><div>Dashboard body</div></SidebarLayout>} />
              <Route path="/pipelines/:id" element={<div>Pipeline detail page</div>} />
              <Route path="/github" element={<div>GitHub page</div>} />
              <Route path="/kubernetes" element={<div>Kubernetes page</div>} />
              <Route path="/docker" element={<div>Docker page</div>} />
              <Route path="/blackbox" element={<div>Blackbox page</div>} />
              <Route path="/operations" element={<div>Operations page</div>} />
              <Route path="/incidents" element={<div>Incidents page</div>} />
            </Routes>
            {children}
          </ProjectContext.Provider>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
};

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function getTopbarBell(label: RegExp): HTMLElement {
  const topbar = document.querySelector('header.dashboard-topbar') as HTMLElement;
  return within(topbar).getByRole('link', { name: label });
}

function setDocumentHidden(hidden: boolean) {
  const prev = document.hidden;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
  if (prev !== hidden) {
    document.dispatchEvent(new Event('visibilitychange'));
  }
}

async function waitForQueriesSettled(queryClient: QueryClient) {
  await waitFor(() => {
    expect(queryClient.isFetching()).toBe(0);
    expect(queryClient.isMutating()).toBe(0);
  });
}

describe('Notification Inbox + Real SidebarLayout Integration (Task 2B)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getNotifications).mockReset();
    vi.mocked(api.getNotificationFeed).mockReset();
    vi.mocked(api.getNotificationSummary).mockReset();
    vi.mocked(api.getIncidentGroupNotifications).mockReset();
    vi.mocked(api.markNotificationRead).mockReset();
    vi.mocked(api.markAllNotificationsRead).mockReset();
    vi.mocked(api.analyzeNotification).mockReset();
    resetNotificationSyncState();
    localStorage.clear();
    setDocumentHidden(false);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    act(() => {
      setDocumentHidden(false);
    });
  });

  it('scopes Mark all read to Alpha + global, deduplicates summary across Sidebar & Inbox, and keeps Beta unread', async () => {
    const serverState: NotificationItemDto[] = [
      makeNotice({
        notificationId: 101,
        projectId: 1,
        title: 'Alpha CI Failure',
        type: 'PIPELINE_AI_DIAGNOSIS',
        sourceType: 'GITHUB_ACTIONS',
        pipelineRunId: 55,
        aiExplanation: 'Alpha failed',
        createdAt: '2026-12-28T09:10:00Z',
      }),
      makeNotice({
        notificationId: 202,
        projectId: 2,
        title: 'Beta CI Failure',
        type: 'PIPELINE_AI_DIAGNOSIS',
        sourceType: 'GITLAB_CI',
        pipelineRunId: 142,
        aiExplanation: 'Beta failed',
        createdAt: '2026-12-28T09:05:00Z',
      }),
      makeNotice({
        notificationId: 303,
        projectId: null,
        title: 'Global Maintenance Notice',
        sourceType: 'SYSTEM_LOGS',
      }),
    ];

    wireServer(() => serverState);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    const firstMount = render(<Harness initialProjectId={1} queryClient={client} />);

    // Shared summary query deduplicates between SidebarLayout & NotificationCenter -> 1 summary + 1 feed call!
    await screen.findByRole('heading', { name: 'Alpha CI Failure' });
    expect(api.getNotifications).not.toHaveBeenCalled();
    expect(api.getNotificationSummary).toHaveBeenCalledTimes(1);
    expect(api.getNotificationSummary).toHaveBeenCalledWith(1, expect.any(AbortSignal));
    expect(api.getNotificationFeed).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: /Notifications, 2 unread/i })).toBeInTheDocument();
    expect(screen.getByText('Global Maintenance Notice')).toBeInTheDocument();
    expect(screen.queryByText('Beta CI Failure')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Mark all read: Alpha \+ global \(2\)/i }));
    await waitFor(() => {
      expect(api.markAllNotificationsRead).toHaveBeenCalledWith(1);
      expect(getTopbarBell(/^Notifications$/i)).toBeInTheDocument();
      expect(within(screen.getByRole('navigation')).getByRole('link', { name: /^Notifications$/i })).toBeInTheDocument();
    });
    await waitForQueriesSettled(client);

    // Switch via real ProjectSwitcher while staying on /notifications.
    fireEvent.click(screen.getByRole('button', { name: /Project scope: Alpha/i }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('button', { name: /Beta/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Beta CI Failure' })).toBeInTheDocument();
    });
    expect(screen.getByTestId('current-location')).toHaveTextContent('/notifications');
    expect(screen.getByRole('link', { name: /Notifications, 1 unread/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mark all read: Beta \+ global \(1\)/i })).toBeInTheDocument();

    // Reload simulation on Beta: Beta stays unread while Alpha + global remain read.
    firstMount.unmount();
    resetNotificationSyncState();
    const client2 = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(<Harness initialProjectId={2} queryClient={client2} />);
    await screen.findByRole('heading', { name: 'Beta CI Failure' });
    expect(screen.getByRole('link', { name: /Notifications, 1 unread/i })).toBeInTheDocument();

    // Workspace mode shows all authorized notices and calls unscoped mark-all.
    fireEvent.click(screen.getByRole('button', { name: 'Harness All' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Mark all read: all authorized \(1\)/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Mark all read: all authorized \(1\)/i }));
    await waitFor(() => {
      expect(api.markAllNotificationsRead).toHaveBeenLastCalledWith();
      expect(getTopbarBell(/^Notifications$/i)).toBeInTheDocument();
    });
    await waitForQueriesSettled(client2);
  });

  it(
    'paginates multiple pages with identical timestamps, handles new arrivals on poll without refetching older pages or duplicates, and marks unloaded items read',
    async () => {
    const sameTs = '2026-12-28T10:00:00Z';
    const serverState: NotificationItemDto[] = Array.from({ length: 30 }, (_, idx) => {
      const id = 30 - idx;
      return makeNotice({
        notificationId: id,
        projectId: 1,
        title: `Tied Timestamp Alert #${id}`,
        createdAt: sameTs,
        read: false,
      });
    });

    wireServer(() => serverState);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

    render(<Harness initialProjectId={1} queryClient={client} />);
    await screen.findByRole('heading', { name: 'Tied Timestamp Alert #30' });
    const queue = screen.getByRole('list', { name: 'Notifications queue' });
    expect(within(queue).getAllByRole('button', { name: /Tied Timestamp Alert #/i })).toHaveLength(25);
    expect(screen.getByText(/Mark all read: Alpha \+ global \(30\)/i)).toBeInTheDocument();

    // Load page 2 (remaining 5 rows with the exact same timestamp)
    fireEvent.click(within(queue).getByRole('button', { name: /Load more notifications/i }));
    await waitFor(() => {
      expect(within(queue).getAllByRole('button', { name: /Tied Timestamp Alert #/i })).toHaveLength(30);
    });
    expect(screen.queryByRole('button', { name: /Load more notifications/i })).not.toBeInTheDocument();
    expect(api.getNotificationFeed).toHaveBeenCalledTimes(2);

    // A new alert (#31) arrives on page 1; refreshing refetches ONLY page 1 (NOT page 2) and deduplicates!
    serverState.unshift(
      makeNotice({
        notificationId: 31,
        projectId: 1,
        title: 'Tied Timestamp Alert #31',
        createdAt: sameTs,
        read: false,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
    await waitFor(() => {
      expect(within(queue).getAllByRole('button', { name: /Tied Timestamp Alert #/i })).toHaveLength(31);
    });
    // Only 1 additional feed request (page 1 only, zero page-2 refetch!).
    expect(api.getNotificationFeed).toHaveBeenCalledTimes(3);
    expect(api.getNotificationFeed).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ cursor: expect.anything() }),
      expect.any(AbortSignal),
    );
    const renderedTitles = within(queue).getAllByRole('button', { name: /Tied Timestamp Alert #/i }).map((el) => el.textContent);
    expect(new Set(renderedTitles).size).toBe(31);

    // Mark all read zeroes unreadCount including items beyond page 1.
    fireEvent.click(screen.getByRole('button', { name: /Mark all read: Alpha \+ global \(31\)/i }));
    await waitFor(() => {
      expect(getTopbarBell(/^Notifications$/i)).toBeInTheDocument();
    });
    expect(serverState.every((n) => n.read)).toBe(true);
    await waitForQueriesSettled(client);
  }, 15_000);

  it('debounces server-side search to find alerts beyond page 1 and paginates large incident groups', async () => {
    const serverState: NotificationItemDto[] = [
      ...Array.from({ length: 28 }, (_, idx) => {
        const id = 100 - idx;
        return makeNotice({
          notificationId: id,
          projectId: 1,
          incidentId: 500,
          title: id === 73 ? 'Deep Search Needle Alert' : `Incident Burst #${id}`,
          createdAt: '2026-12-28T10:00:00Z',
          read: false,
        });
      }),
      makeNotice({
        notificationId: 200,
        projectId: 1,
        title: 'Unrelated Alpha Alert',
        createdAt: '2026-12-28T11:00:00Z',
        read: false,
      }),
    ];

    wireServer(() => serverState);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

    render(<Harness initialProjectId={1} queryClient={client} />);
    await screen.findByRole('heading', { name: 'Unrelated Alpha Alert' });

    // Click the grouped incident #500 row -> fetches page 1 (25 of 28) via group endpoint!
    fireEvent.click(screen.getByRole('button', { name: /Incident Burst #100/i }));
    const loadMoreGroup = await screen.findByRole('button', { name: /Load more in incident/i });
    expect(screen.getAllByRole('option')).toHaveLength(25);
    fireEvent.click(loadMoreGroup);
    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(28);
    });
    await waitForQueriesSettled(client);

    // Server-side search finds the alert beyond page 1 after ~300ms debounce.
    const searchInput = screen.getByRole('textbox', { name: /Search notifications/i });
    fireEvent.change(searchInput, { target: { value: 'Needle' } });
    await waitFor(() => {
      expect(api.getNotificationFeed).toHaveBeenCalledWith(
        expect.objectContaining({ search: 'Needle', projectId: 1 }),
        expect.any(AbortSignal),
      );
      expect(screen.getByRole('heading', { name: 'Deep Search Needle Alert' })).toBeInTheDocument();
    });
    await waitForQueriesSettled(client);
  });

  it('drops delayed Alpha responses when switching Alpha -> Beta during fetch and AI reanalysis', async () => {
    const delayedAlphaFeed = createDeferred<NotificationFeedResponse>();
    const delayedAlphaSummary = createDeferred<NotificationSummaryResponse>();
    const delayedAnalyze = createDeferred<NotificationItemDto>();
    const betaNotice = makeNotice({
      notificationId: 202,
      projectId: 2,
      title: 'Beta Fresh Alert',
      sourceType: 'DOCKER',
    });

    vi.mocked(api.getNotificationFeed).mockImplementation((params) => {
      if (params?.projectId === 1) return delayedAlphaFeed.promise;
      return Promise.resolve({ items: [betaNotice], nextCursor: null, hasMore: false });
    });
    vi.mocked(api.getNotificationSummary).mockImplementation((pid) => {
      if (pid === 1) return delayedAlphaSummary.promise;
      return Promise.resolve(summarize([betaNotice], pid));
    });
    vi.mocked(api.analyzeNotification).mockImplementation(() => delayedAnalyze.promise);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(<Harness initialProjectId={1} queryClient={client} />);
    await waitFor(() => expect(api.getNotificationFeed).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Harness Beta' }));
    await screen.findByRole('heading', { name: 'Beta Fresh Alert' });
    expect(screen.getByRole('link', { name: /Notifications, 1 unread/i })).toBeInTheDocument();

    delayedAlphaFeed.resolve({
      items: [
        makeNotice({ notificationId: 101, projectId: 1, title: 'Stale Alpha Alert' }),
        makeNotice({ notificationId: 102, projectId: 1, title: 'Stale Alpha Alert 2' }),
      ],
      nextCursor: null,
      hasMore: false,
    });
    delayedAlphaSummary.resolve(
      summarize([
        makeNotice({ notificationId: 101, projectId: 1, title: 'Stale Alpha Alert' }),
        makeNotice({ notificationId: 102, projectId: 1, title: 'Stale Alpha Alert 2' }),
      ], 1),
    );
    await waitForQueriesSettled(client);
    expect(screen.getByRole('heading', { name: 'Beta Fresh Alert' })).toBeInTheDocument();
    expect(screen.queryByText('Stale Alpha Alert')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Notifications, 1 unread/i })).toBeInTheDocument();

    const alphaNow = [makeNotice({ notificationId: 101, projectId: 1, title: 'Alpha Active' })];
    wireServer(() => alphaNow);
    fireEvent.click(screen.getByRole('button', { name: /^Generate AI Rescue$/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Harness Alpha' }));
    await screen.findByRole('heading', { name: 'Alpha Active' });

    delayedAnalyze.resolve({ ...betaNotice, aiExplanation: 'Should never bleed into Alpha' });
    await waitForQueriesSettled(client);
    expect(screen.getByRole('heading', { name: 'Alpha Active' })).toBeInTheDocument();
    expect(screen.queryByText('Should never bleed into Alpha')).not.toBeInTheDocument();
  });

  it('keeps both fresh AI explanation and read=true when reanalysis and mark-as-read race', async () => {
    const notice = makeNotice({
      notificationId: 10,
      projectId: 1,
      title: 'Race Alert',
      sourceType: 'SYSTEM_LOGS',
      read: false,
    });
    const serverItems = [notice];
    const analyzeDeferred = createDeferred<NotificationItemDto>();
    wireServer(() => serverItems);
    vi.mocked(api.analyzeNotification).mockReturnValueOnce(analyzeDeferred.promise);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(<Harness initialProjectId={1} queryClient={client} />);
    await screen.findByRole('heading', { name: 'Race Alert' });
    expect(screen.getByRole('link', { name: /Notifications, 1 unread/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Generate AI Rescue$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Mark read$/i }));

    await waitFor(() => {
      expect(api.markNotificationRead).toHaveBeenCalledWith(10);
      expect(getTopbarBell(/^Notifications$/i)).toBeInTheDocument();
    });

    analyzeDeferred.resolve({
      ...notice,
      aiExplanation: 'Concurrent root cause found',
      aiRemediation: 'Apply safe mitigation',
      read: false,
    });

    await screen.findByText('Concurrent root cause found');
    await waitForQueriesSettled(client);
    expect(getTopbarBell(/^Notifications$/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Mark read$/i })).not.toBeInTheDocument();
  });

  it('shows distinct error state on network failure and recovers on Retry, and clears forbidden project without unscoped fallback', async () => {
    vi.mocked(api.getNotificationFeed)
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce({
        items: [makeNotice({ notificationId: 101, projectId: 1, title: 'Recovered Alpha Alert' })],
        nextCursor: null,
        hasMore: false,
      });
    vi.mocked(api.getNotificationSummary).mockResolvedValue(
      summarize([makeNotice({ notificationId: 101, projectId: 1, title: 'Recovered Alpha Alert' })], 1),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(<Harness initialProjectId={1} queryClient={client} />);
    await screen.findByRole('heading', { name: 'Unable to load notifications' }, { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }));
    await screen.findByRole('heading', { name: 'Recovered Alpha Alert' });
    await waitForQueriesSettled(client);

    // Forbidden project clears stale state without falling back to unscoped fetch.
    vi.mocked(api.getNotificationFeed).mockImplementation(async (params) => {
      if (params?.projectId === 2) throw makeHttpError(403, 'You do not have access to this project');
      return paginate([makeNotice({ notificationId: 101, projectId: 1, title: 'Alpha Visible' })], params);
    });
    vi.mocked(api.getNotificationSummary).mockImplementation(async (pid) => {
      if (pid === 2) throw makeHttpError(403, 'You do not have access to this project');
      return summarize([makeNotice({ notificationId: 101, projectId: 1, title: 'Alpha Visible' })], pid);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Harness Beta' }));
    await screen.findByText(/Access to this project was revoked/i);
    await waitForQueriesSettled(client);
    expect(screen.queryByText('Recovered Alpha Alert')).not.toBeInTheDocument();
    expect(getTopbarBell(/^Notifications$/i)).toBeInTheDocument();
    expect(api.getNotifications).not.toHaveBeenCalled();
  });

  // ISSUE 1 REGRESSION TESTS
  it('immediately removes cached data, selection, group drawer, badge, and AI banner when access is revoked on the SAME project while preserving unrelated authorized projects and distinguishing network errors', async () => {
    const alphaItems: NotificationItemDto[] = [
      makeNotice({
        notificationId: 10,
        projectId: 1,
        incidentId: 500,
        type: 'PIPELINE_AI_DIAGNOSIS',
        title: 'Alpha incident',
        aiExplanation: 'Alpha AI diagnosis',
        createdAt: '2026-12-28T10:05:00Z',
      }),
      makeNotice({
        notificationId: 11,
        projectId: 1,
        incidentId: 500,
        title: 'Alpha incident member 2',
        createdAt: '2026-12-28T10:00:00Z',
      }),
    ];
    const betaItem = makeNotice({
      notificationId: 20,
      projectId: 2,
      title: 'Beta authorized alert',
      createdAt: '2026-12-28T10:00:00Z',
    });

    let alphaStatus: 'ok' | 'network' | 'forbidden' = 'ok';
    const delayedAlphaFeed = createDeferred<NotificationFeedResponse>();
    let serveDelayedOnce = false;

    vi.mocked(api.getNotificationSummary).mockImplementation(async (pid) => {
      if (pid === 1) {
        if (alphaStatus === 'forbidden') throw makeHttpError(403, 'Project access revoked');
        if (alphaStatus === 'network') throw new Error('Temporary network timeout');
        return summarize(alphaItems, 1);
      }
      return summarize([betaItem], 2);
    });
    vi.mocked(api.getNotificationFeed).mockImplementation(async (params) => {
      if (params?.projectId === 1) {
        if (serveDelayedOnce) {
          serveDelayedOnce = false;
          return delayedAlphaFeed.promise;
        }
        if (alphaStatus === 'forbidden') throw makeHttpError(403, 'Project access revoked');
        if (alphaStatus === 'network') throw new Error('Temporary network timeout');
        return paginate(alphaItems, params);
      }
      return paginate([betaItem], params);
    });
    vi.mocked(api.getIncidentGroupNotifications).mockImplementation(async (projectId, incidentId, params) => {
      if (projectId === 1 && alphaStatus === 'forbidden') {
        throw makeHttpError(403, 'Project access revoked');
      }
      return paginate(alphaItems.filter((n) => n.projectId === projectId && n.incidentId === incidentId), {
        ...params,
        projectId,
        groupByIncident: false,
      });
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    // Pre-seed unrelated authorized Beta cache entry so we prove revocation never wipes Beta.
    const betaSummaryKey = notificationKeys.summary(OWNER_USER.id, 2);
    const betaFeedKey = notificationKeys.feed(OWNER_USER.id, {
      projectId: 2,
      limit: 25,
      unreadOnly: false,
      tool: 'all',
      search: '',
      groupByIncident: true,
    });
    client.setQueryData(betaSummaryKey, summarize([betaItem], 2));
    client.setQueryData(betaFeedKey, paginate([betaItem], { projectId: 2, groupByIncident: true }));

    render(<Harness initialProjectId={1} queryClient={client} />);
    await screen.findByRole('heading', { name: 'Alpha incident' });
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /2 linked notifications/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Notifications, 2 unread/i })).toBeInTheDocument();
    });
    await waitForQueriesSettled(client);

    // 1) Temporary network error keeps previously loaded authorized content visible with connection banner.
    alphaStatus = 'network';
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
    await screen.findByText(/Temporary network timeout/i);
    await waitForQueriesSettled(client);
    expect(screen.getByRole('heading', { name: 'Alpha incident' })).toBeInTheDocument();
    expect(screen.queryByText(/Access denied/i)).not.toBeInTheDocument();

    // 2) Kick off an authorized request that stalls, then trigger HTTP 403 revocation on the SAME Alpha project.
    serveDelayedOnce = true;
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
    await waitFor(() => expect(serveDelayedOnce).toBe(false));

    alphaStatus = 'forbidden';
    // Trigger 403 via summary/group/feed on the same project.
    vi.mocked(api.markNotificationRead).mockRejectedValueOnce(makeHttpError(403, 'Project access revoked'));
    fireEvent.click(screen.getByRole('button', { name: /^Mark read$/i }));

    await screen.findByText(/Access denied/i);
    await screen.findByRole('heading', { name: /Access to this project was revoked/i });
    expect(screen.queryByText('Alpha incident')).not.toBeInTheDocument();
    expect(screen.queryByText('Alpha incident member 2')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(getTopbarBell(/^Notifications$/i)).toBeInTheDocument();

    // Resolve the delayed pre-revocation response: it must NOT restore revoked Alpha content.
    delayedAlphaFeed.resolve(paginate(alphaItems, { projectId: 1, groupByIncident: true }));
    await waitForQueriesSettled(client);
    expect(screen.queryByText('Alpha incident')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Access to this project was revoked/i })).toBeInTheDocument();

    // Confirm Alpha cache cleared, zero unscoped fallback requests made, and Beta cache preserved!
    expect(client.getQueryData(notificationKeys.summary(OWNER_USER.id, 1))).toBeUndefined();
    expect(client.getQueryData(betaSummaryKey)).toEqual(summarize([betaItem], 2));
    expect(client.getQueryData(betaFeedKey)).toEqual(paginate([betaItem], { projectId: 2, groupByIncident: true }));
    expect(vi.mocked(api.getNotificationFeed).mock.calls.every(([p]) => p?.projectId === 1)).toBe(true);
    expect(vi.mocked(api.getNotificationSummary).mock.calls.every(([pid]) => pid === 1)).toBe(true);
    expect(api.getNotifications).not.toHaveBeenCalled();

    // Also test direct Refresh on same revoked project clears AI banner & badge on SidebarLayout (/dashboard).
    const dashClient = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    alphaStatus = 'ok';
    const dashView = render(<Harness initialProjectId={1} initialRoute="/dashboard" queryClient={dashClient} />);
    expect(await within(dashView.container).findByText('Alpha AI diagnosis', { exact: false })).toBeInTheDocument();
    await waitForQueriesSettled(dashClient);

    alphaStatus = 'forbidden';
    vi.mocked(api.markNotificationRead).mockRejectedValueOnce(makeHttpError(403, 'Project access revoked'));
    fireEvent.click(within(dashView.container).getByRole('button', { name: /^Dismiss$/i }));
    await waitFor(() => {
      expect(within(dashView.container).queryByText('Alpha AI diagnosis', { exact: false })).not.toBeInTheDocument();
      expect(within(dashView.container).queryByText(/Failed to dismiss/i)).not.toBeInTheDocument();
    });
    await waitForQueriesSettled(dashClient);
  });

  // ISSUE 2 REGRESSION TESTS (ungrouped & grouped)
  it.each([false, true])(
    'removes all read notifications across loaded pages under Unread filter on Mark all read + Refresh (groupByIncident=%s) while preserving new arrivals and All view',
    async (grouped) => {
      const serverState: NotificationItemDto[] = Array.from({ length: 30 }, (_, idx) => {
        const id = 30 - idx;
        return makeNotice({
          notificationId: id,
          projectId: 1,
          incidentId: grouped ? 1000 + id : undefined,
          title: `Unread Alpha #${id}`,
          createdAt: '2026-12-28T10:00:00Z',
          read: false,
        });
      });
      wireServer(() => serverState);
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

      render(<Harness initialProjectId={1} queryClient={client} />);
      await screen.findByRole('heading', { name: 'Unread Alpha #30' });
      if (!grouped) {
        fireEvent.click(screen.getByRole('button', { name: /Grouped by incident/i }));
        await waitForQueriesSettled(client);
      }

      // Enable Unread filter and load both page 1 (25) and page 2 (5).
      fireEvent.click(screen.getByRole('button', { name: /Unread \(30\)/i }));
      const queue = await screen.findByRole('list', { name: 'Notifications queue' });
      await waitFor(() => {
        expect(within(queue).getAllByRole('button', { name: /Unread Alpha #/i })).toHaveLength(25);
      });
      fireEvent.click(within(queue).getByRole('button', { name: /Load more notifications/i }));
      await waitFor(() => {
        expect(within(queue).getAllByRole('button', { name: /Unread Alpha #/i })).toHaveLength(30);
      });

      // Mark all read -> all server rows read, Refresh -> empty state!
      fireEvent.click(screen.getByRole('button', { name: /Mark all read: Alpha \+ global \(30\)/i }));
      await waitFor(() => {
        expect(serverState.every((n) => n.read)).toBe(true);
        expect(screen.getByRole('heading', { name: /No alerts match your current view/i })).toBeInTheDocument();
      });
      await waitForQueriesSettled(client);

      fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
      await waitForQueriesSettled(client);
      expect(screen.getByRole('heading', { name: /No alerts match your current view/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Unread Alpha #/i })).not.toBeInTheDocument();

      // Newly arriving unread notification #31 after Mark all read is preserved on Refresh!
      serverState.unshift(
        makeNotice({
          notificationId: 31,
          projectId: 1,
          incidentId: grouped ? 1031 : undefined,
          title: 'Fresh Unread #31',
          createdAt: '2026-12-28T10:05:00Z',
          read: false,
        }),
      );
      fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
      await screen.findByRole('heading', { name: 'Fresh Unread #31' });
      await waitForQueriesSettled(client);

      // Switching to All Notifications keeps all 31 notifications intact (30 read + 1 unread).
      fireEvent.click(screen.getByRole('button', { name: /Unread \(1\)/i }));
      const allQueue = await screen.findByRole('list', { name: 'Notifications queue' });
      await waitFor(() => {
        expect(within(allQueue).getAllByRole('button', { name: /(Unread Alpha|Fresh Unread) #/i })).toHaveLength(25);
      });
      fireEvent.click(within(allQueue).getByRole('button', { name: /Load more notifications/i }));
      await waitFor(() => {
        expect(within(allQueue).getAllByRole('button', { name: /(Unread Alpha|Fresh Unread) #/i })).toHaveLength(31);
      });
      await waitForQueriesSettled(client);
    },
    15_000,
  );

  it('reconciles incident group member reads, recalculates groupCount/groupHasUnread, rolls back failed reads, and keeps All view intact', async () => {
    const serverState: NotificationItemDto[] = [
      makeNotice({
        notificationId: 103,
        projectId: 1,
        incidentId: 500,
        title: 'Incident 500 Member 103',
        createdAt: '2026-12-28T10:03:00Z',
      }),
      makeNotice({
        notificationId: 102,
        projectId: 1,
        incidentId: 500,
        title: 'Incident 500 Member 102',
        createdAt: '2026-12-28T10:02:00Z',
      }),
      makeNotice({
        notificationId: 101,
        projectId: 1,
        incidentId: 500,
        title: 'Incident 500 Member 101',
        createdAt: '2026-12-28T10:01:00Z',
      }),
    ];
    wireServer(() => serverState);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

    render(<Harness initialProjectId={1} queryClient={client} />);
    await screen.findByRole('heading', { name: 'Incident 500 Member 103' });
    fireEvent.click(screen.getByRole('button', { name: /Unread \(3\)/i }));

    await waitFor(() => {
      expect(screen.getByText(/3 linked notifications/i)).toBeInTheDocument();
      expect(screen.getAllByRole('option')).toHaveLength(3);
    });
    await waitForQueriesSettled(client);

    // Select non-representative member #101 and mark read -> count drops 3 -> 2, drawer loses #101.
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '101' } });
    fireEvent.click(screen.getByRole('button', { name: /^Mark read$/i }));
    await waitFor(() => {
      expect(screen.getByText(/2 linked notifications/i)).toBeInTheDocument();
      expect(screen.getAllByRole('option')).toHaveLength(2);
    });
    await waitForQueriesSettled(client);

    // Failed read on #102 restores #102 and groupCount=2 cleanly.
    vi.mocked(api.markNotificationRead).mockRejectedValueOnce(new Error('Read failed'));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '102' } });
    fireEvent.click(screen.getByRole('button', { name: /^Mark read$/i }));
    await screen.findByText(/Read failed/i);
    await waitFor(() => {
      expect(screen.getByText(/2 linked notifications/i)).toBeInTheDocument();
      expect(screen.getAllByRole('option')).toHaveLength(2);
    });
    await waitForQueriesSettled(client);

    // Read remaining two members (#102 and #103) -> unread view becomes empty.
    fireEvent.click(screen.getByRole('button', { name: /^Mark read$/i }));
    await waitFor(() => {
      expect(getTopbarBell(/Notifications, 1 unread/i)).toBeInTheDocument();
    });
    await waitForQueriesSettled(client);

    fireEvent.click(screen.getByRole('button', { name: /^Mark read$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /No alerts match your current view/i })).toBeInTheDocument();
      expect(getTopbarBell(/^Notifications$/i)).toBeInTheDocument();
    });
    await waitForQueriesSettled(client);

    // All Notifications keeps incident #500 visible with groupCount=3 and no unread dot.
    fireEvent.click(screen.getByRole('button', { name: /Unread \(0\)/i }));
    await screen.findByRole('heading', { name: 'Incident 500 Member 103' });
    expect(screen.getByText(/3 linked notifications/i)).toBeInTheDocument();
    const queue = screen.getByRole('list', { name: 'Notifications queue' });
    expect(within(queue).queryByTitle('Unread')).not.toBeInTheDocument();
    await waitForQueriesSettled(client);
  });

  // ISSUE 3 REGRESSION TESTS
  it('preserves notification #31 and recovers pagination gap across multiple polls with identical timestamps and >1 page of arrivals', async () => {
    const sameTs = '2026-12-28T10:00:00Z';
    const serverState: NotificationItemDto[] = Array.from({ length: 30 }, (_, idx) => {
      const id = 30 - idx;
      return makeNotice({
        notificationId: id,
        projectId: 1,
        title: `SameTs #${id}`,
        createdAt: sameTs,
        read: false,
      });
    });
    wireServer(() => serverState);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

    render(<Harness initialProjectId={1} queryClient={client} />);
    await screen.findByRole('heading', { name: 'SameTs #30' });
    const queue = screen.getByRole('list', { name: 'Notifications queue' });
    expect(within(queue).getAllByRole('button', { name: /SameTs #/i })).toHaveLength(25);

    // Step 2: Load remaining 5 -> 30 items (#30..#1).
    fireEvent.click(within(queue).getByRole('button', { name: /Load more notifications/i }));
    await waitFor(() => {
      expect(within(queue).getAllByRole('button', { name: /SameTs #/i })).toHaveLength(30);
    });
    expect(api.getNotificationFeed).toHaveBeenCalledTimes(2);

    // Step 3-4: Insert #31 and Refresh page 1 -> 31 items, 0 bridge requests!
    serverState.unshift(
      makeNotice({
        notificationId: 31,
        projectId: 1,
        title: 'SameTs #31',
        createdAt: sameTs,
        read: false,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
    await waitFor(() => {
      expect(within(queue).getAllByRole('button', { name: /SameTs #/i })).toHaveLength(31);
    });
    expect(api.getNotificationFeed).toHaveBeenCalledTimes(3);

    // Step 5-6: Insert #32-#56 (25 items, identical timestamp) and Refresh page 1 again!
    // Must preserve #31 and display all 56 unique notifications using bounded cursor bridging.
    const burst = Array.from({ length: 25 }, (_, idx) => {
      const id = 56 - idx;
      return makeNotice({
        notificationId: id,
        projectId: 1,
        title: `SameTs #${id}`,
        createdAt: sameTs,
        read: false,
      });
    });
    serverState.unshift(...burst);

    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
    await waitFor(() => {
      expect(within(queue).getAllByRole('button', { name: /SameTs #/i })).toHaveLength(56);
    });
    await waitForQueriesSettled(client);

    const titles = within(queue).getAllByRole('button', { name: /SameTs #/i }).map((el) => el.textContent || '');
    expect(titles.some((t) => t.includes('SameTs #31'))).toBe(true);
    expect(new Set(titles).size).toBe(56);
    // Page 1 refresh (call #4) + 1 bounded bridge cursor request (call #5).
    expect(api.getNotificationFeed).toHaveBeenCalledTimes(5);
  });

  it('bounds gap bridging when >4 pages arrive at once and lets the user load missing alerts without dropping older items', async () => {
    const sameTs = '2026-12-28T10:00:00Z';
    const serverState: NotificationItemDto[] = Array.from({ length: 30 }, (_, idx) =>
      makeNotice({
        notificationId: 30 - idx,
        projectId: 1,
        title: `Burst #${30 - idx}`,
        createdAt: sameTs,
      }),
    );
    wireServer(() => serverState);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

    render(<Harness initialProjectId={1} queryClient={client} />);
    await screen.findByRole('heading', { name: 'Burst #30' });
    const queue = screen.getByRole('list', { name: 'Notifications queue' });
    fireEvent.click(within(queue).getByRole('button', { name: /Load more notifications/i }));
    await waitFor(() => {
      expect(within(queue).getAllByRole('button', { name: /Burst #/i })).toHaveLength(30);
    });

    // Insert 130 new items (5+ pages) -> exceeds MAX_GAP_BRIDGE_PAGES (4).
    const burst = Array.from({ length: 130 }, (_, idx) =>
      makeNotice({
        notificationId: 160 - idx,
        projectId: 1,
        title: `Burst #${160 - idx}`,
        createdAt: sameTs,
      }),
    );
    serverState.unshift(...burst);

    const callsBefore = vi.mocked(api.getNotificationFeed).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
    const loadMissing = await screen.findByRole('button', { name: /Load missing alerts/i }, { timeout: 5_000 });
    // Strictly bounded: 1 page-1 call + 4 bridge pages = 5 calls max!
    expect(vi.mocked(api.getNotificationFeed).mock.calls.length - callsBefore).toBe(5);
    // Older items (#1..#30) are still preserved.
    expect(within(queue).getByRole('button', { name: /Burst #1\b/i })).toBeInTheDocument();

    // Clicking Load missing alerts bridges the remainder to 160 items cleanly!
    fireEvent.click(loadMissing);
    await waitFor(() => {
      expect(within(queue).getAllByRole('button', { name: /Burst #/i })).toHaveLength(160);
    }, { timeout: 5_000 });
    expect(screen.queryByRole('button', { name: /Load missing alerts/i })).not.toBeInTheDocument();
    await waitForQueriesSettled(client);
  }, 15_000);

  it('handles concurrent Load more and refresh plus incident group representative updates without losing items', async () => {
    const serverState: NotificationItemDto[] = Array.from({ length: 30 }, (_, idx) => {
      const id = 30 - idx;
      return makeNotice({
        notificationId: id,
        projectId: 1,
        incidentId: id === 5 ? 777 : undefined,
        title: `Row #${id}`,
        createdAt: '2026-12-28T10:00:00Z',
      });
    });

    const deferredLoadMore = createDeferred<NotificationFeedResponse>();
    let interceptLoadMore = true;

    vi.mocked(api.getNotificationSummary).mockImplementation(async (pid) => summarize(serverState, pid));
    vi.mocked(api.getNotificationFeed).mockImplementation(async (params) => {
      if (params?.cursor && interceptLoadMore) {
        interceptLoadMore = false;
        return deferredLoadMore.promise;
      }
      return paginate(serverState, params);
    });
    vi.mocked(api.getIncidentGroupNotifications).mockImplementation(async (projectId, incidentId, params) =>
      paginate(serverState.filter((n) => n.projectId === projectId && n.incidentId === incidentId), {
        ...params,
        projectId,
        groupByIncident: false,
      }),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(<Harness initialProjectId={1} queryClient={client} />);
    await screen.findByRole('heading', { name: 'Row #30' });
    const queue = screen.getByRole('list', { name: 'Notifications queue' });

    // Capture page 2 payload, start Load more, then concurrently refresh with #31 + new incident 777 rep #32!
    const page2Payload = paginate(serverState, {
      projectId: 1,
      cursor: encodeCursor(serverState[24]),
      groupByIncident: true,
    });
    fireEvent.click(within(queue).getByRole('button', { name: /Load more notifications/i }));

    serverState.unshift(
      makeNotice({
        notificationId: 32,
        projectId: 1,
        incidentId: 777,
        title: 'Row #32 (New Rep)',
        createdAt: '2026-12-28T10:01:00Z',
      }),
      makeNotice({
        notificationId: 31,
        projectId: 1,
        title: 'Row #31',
        createdAt: '2026-12-28T10:00:00Z',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Refresh$/i }));
    await waitFor(() => {
      expect(within(queue).getByRole('button', { name: /Row #32 \(New Rep\)/i })).toBeInTheDocument();
    });

    // Resolve the delayed Load more containing stale rep #5 for incident 777.
    deferredLoadMore.resolve(page2Payload);
    await waitFor(() => {
      expect(within(queue).getByRole('button', { name: /Row #1\b/i })).toBeInTheDocument();
    });
    await waitForQueriesSettled(client);

    // #31 preserved, #32 replaced stale #5 (so 31 unique grouped rows: 32 total - 1 grouped member #5).
    const buttons = within(queue).getAllByRole('button', { name: /Row #/i });
    expect(buttons).toHaveLength(31);
    expect(buttons.some((b) => b.textContent?.includes('Row #31'))).toBe(true);
    expect(buttons.some((b) => b.textContent?.includes('Row #32 (New Rep)'))).toBe(true);
    expect(buttons.some((b) => /Row #5\b/.test(b.textContent || ''))).toBe(false);
    expect(within(queue).getByText(/2 linked/i)).toBeInTheDocument();
  }, 15_000);

  it('pauses summary and feed polling while the browser tab is hidden and resumes on visibilitychange', async () => {
    vi.useFakeTimers();
    const serverState = [makeNotice({ notificationId: 1, projectId: 1, title: 'Live Alert' })];
    wireServer(() => serverState);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(<Harness initialProjectId={1} queryClient={client} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(screen.getByRole('heading', { name: 'Live Alert' })).toBeInTheDocument();
    const initialFeedCalls = vi.mocked(api.getNotificationFeed).mock.calls.length;
    const initialSummaryCalls = vi.mocked(api.getNotificationSummary).mock.calls.length;

    act(() => {
      setDocumentHidden(true);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(vi.mocked(api.getNotificationFeed).mock.calls.length).toBe(initialFeedCalls);
    expect(vi.mocked(api.getNotificationSummary).mock.calls.length).toBe(initialSummaryCalls);

    act(() => {
      setDocumentHidden(false);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(vi.mocked(api.getNotificationFeed).mock.calls.length).toBeGreaterThan(initialFeedCalls);
    expect(vi.mocked(api.getNotificationSummary).mock.calls.length).toBeGreaterThan(initialSummaryCalls);
  });

  it('resets owner read state when switching to admin user so broadcasts remain independent', async () => {
    const ownerItems = [makeNotice({ notificationId: 50, projectId: 1, title: 'Shared Broadcast', read: false })];
    const adminItems = [makeNotice({ notificationId: 50, projectId: 1, title: 'Shared Broadcast', read: false })];
    let activeUser = 'owner';
    wireServer(() => (activeUser === 'owner' ? ownerItems : adminItems));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(<Harness initialProjectId={1} initialUser={OWNER_USER} queryClient={client} />);
    await screen.findByRole('heading', { name: 'Shared Broadcast' });
    fireEvent.click(screen.getByRole('button', { name: /^Mark read$/i }));
    await waitFor(() => expect(getTopbarBell(/^Notifications$/i)).toBeInTheDocument());
    await waitForQueriesSettled(client);

    activeUser = 'admin';
    fireEvent.click(screen.getByRole('button', { name: 'Harness Admin' }));
    await waitFor(() => {
      expect(screen.getByRole('link', { name: /Notifications, 1 unread/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Mark read$/i })).toBeInTheDocument();
    });
    await waitForQueriesSettled(client);
  });

  it('restores AI banner and keeps badge unchanged when SidebarLayout dismissal fails', async () => {
    const serverItems = [
      makeNotice({
        notificationId: 88,
        projectId: 1,
        title: 'Jenkins Failure',
        type: 'PIPELINE_AI_DIAGNOSIS',
        sourceType: 'JENKINS',
        pipelineRunId: 301,
        aiExplanation: 'Build step failed',
      }),
    ];
    vi.mocked(api.getNotificationSummary).mockImplementation(async (pid) => summarize(serverItems, pid));
    vi.mocked(api.markNotificationRead).mockRejectedValueOnce(new Error('Network down'));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(<Harness initialProjectId={1} initialRoute="/dashboard" queryClient={client} />);
    const banner = await screen.findByRole('alert');
    expect(within(banner).getByRole('link', { name: /Inspect & Rectify/i })).toHaveAttribute('href', '/pipelines/301');
    expect(screen.getByRole('link', { name: /Notifications, 1 unread/i })).toBeInTheDocument();
    expect(api.getNotifications).not.toHaveBeenCalled();

    fireEvent.click(within(banner).getByRole('button', { name: /Dismiss/i }));

    await waitFor(() => {
      expect(screen.getByText(/Failed to dismiss alert/i)).toBeInTheDocument();
    });
    await waitForQueriesSettled(client);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Notifications, 1 unread/i })).toBeInTheDocument();
  });

  it.each([
    ['GitHub Actions', { sourceType: 'GITHUB_ACTIONS', pipelineRunId: 55 }, '/github?tab=actions&runId=55'],
    ['GitLab CI', { sourceType: 'GITLAB_CI', pipelineRunId: 142 }, '/pipelines/142'],
    ['Jenkins', { sourceType: 'JENKINS', pipelineRunId: 301 }, '/pipelines/301'],
    ['Kubernetes', { sourceType: 'KUBERNETES' }, '/kubernetes'],
    ['Docker', { sourceType: 'DOCKER' }, '/docker'],
    ['Blackbox', { sourceType: 'BLACKBOX' }, '/blackbox'],
    ['Prometheus', { sourceType: 'PROMETHEUS', projectId: 1 }, '/operations?project=1'],
    ['Incident', { sourceType: 'INCIDENT', incidentId: 9, projectId: 1 }, '/incidents?incident=9&project=1'],
  ])('routes SidebarLayout AI banner Inspect & Rectify for %s to %s', async (_, overrides, expectedHref) => {
    const items = [
      makeNotice({
        notificationId: 99,
        projectId: 1,
        type: 'PIPELINE_AI_DIAGNOSIS',
        aiExplanation: 'Root cause',
        ...overrides,
      }),
    ];
    vi.mocked(api.getNotificationSummary).mockResolvedValue(summarize(items, 1));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    render(<Harness initialProjectId={1} initialRoute="/dashboard" queryClient={client} />);
    const banner = await screen.findByRole('alert');
    expect(within(banner).getByRole('link', { name: /Inspect & Rectify/i })).toHaveAttribute('href', expectedHref);
    await waitForQueriesSettled(client);
  });
});
