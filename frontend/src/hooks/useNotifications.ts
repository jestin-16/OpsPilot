import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import {
  api,
  type NotificationFeedResponse,
  type NotificationItem,
  type NotificationItemDto,
  type NotificationSummaryResponse,
} from '../services/api';
import { AuthContext } from '../context/AuthContext';
import { errorMessage } from '../services/projectApi';
import { isAiAlertNotification } from '../lib/notificationRouting';
import {
  beginOptimisticRead,
  beginOptimisticReadAll,
  commitOptimisticRead,
  commitOptimisticReadAll,
  compareNotificationKeyDesc,
  emitNotificationAnalyzed,
  emitNotificationUserChanged,
  emitProjectAccessRevoked,
  ensureNotificationSyncUser,
  getActiveNotificationUser,
  getNotificationMutationSeq,
  getRevokedProjectError,
  isAuthorizationError,
  isProjectRevokedSince,
  mergeAnalyzedItem,
  reconcileNotifications,
  reconcileSummary,
  rollbackOptimisticMutation,
  subscribeNotificationSync,
} from '../lib/notificationEvents';

export const NOTIFICATION_DEFAULT_PAGE_SIZE = 25;
export const NOTIFICATION_RECENT_LIMIT = 10;
export const NOTIFICATION_CACHE_GC_MS = 2 * 60_000;
export const NOTIFICATION_MAX_GAP_BRIDGE_PAGES = 4;
export const NOTIFICATION_MAX_AUTO_REFILL_PAGES = 2;
export const NOTIFICATION_MAX_CACHED_ITEMS = 500;

export function emptyNotificationSummary(): NotificationSummaryResponse {
  return {
    totalCount: 0,
    unreadCount: 0,
    unreadAiCount: 0,
    latestUnreadAiAlert: null,
    toolCounts: {
      cicd: 0,
      kubernetes: 0,
      docker: 0,
      blackbox: 0,
      logs: 0,
      deployments: 0,
      metrics: 0,
    },
  };
}

export const notificationKeys = {
  all: ['notifications'] as const,
  user: (userId: number | null) => ['notifications', userId ?? 'anon'] as const,
  summaries: (userId: number | null) =>
    ['notifications', userId ?? 'anon', 'summary'] as const,
  summary: (userId: number | null, projectId: number | null) =>
    ['notifications', userId ?? 'anon', 'summary', projectId ?? 'all'] as const,
  feeds: (userId: number | null) =>
    ['notifications', userId ?? 'anon', 'feed'] as const,
  feed: (
    userId: number | null,
    params: {
      projectId: number | null;
      limit: number;
      unreadOnly: boolean;
      tool: string;
      search: string;
      groupByIncident: boolean;
    },
  ) =>
    [
      'notifications',
      userId ?? 'anon',
      'feed',
      params.projectId ?? 'all',
      params.tool,
      params.unreadOnly ? 'unread' : 'all',
      params.search,
      params.groupByIncident ? 'grouped' : 'flat',
      params.limit,
    ] as const,
  recents: (userId: number | null) =>
    ['notifications', userId ?? 'anon', 'recent'] as const,
  recent: (userId: number | null, projectId: number | null, limit: number) =>
    ['notifications', userId ?? 'anon', 'recent', projectId ?? 'all', limit] as const,
  groups: (userId: number | null) =>
    ['notifications', userId ?? 'anon', 'group'] as const,
  group: (
    userId: number | null,
    params: {
      projectId: number;
      incidentId: number;
      limit: number;
      unreadOnly: boolean;
      tool: string;
      search: string;
    },
  ) =>
    [
      'notifications',
      userId ?? 'anon',
      'group',
      params.projectId,
      params.incidentId,
      params.tool,
      params.unreadOnly ? 'unread' : 'all',
      params.search,
      params.limit,
    ] as const,
};

function queryKeyMatchesProject(key: QueryKey, projectId: number | null): boolean {
  const scope = key[3];
  if (projectId == null) return scope === 'all';
  return scope === projectId;
}

/**
 * Immediately clears cached data and transitions active observers for the revoked
 * project scope to an error state without touching unrelated authorized projects
 * and without triggering an unscoped workspace fallback request.
 */
function revokeProjectAccess(
  queryClient: QueryClient,
  userId: number | null,
  projectId: number | null,
  error: unknown,
): void {
  emitProjectAccessRevoked(userId, projectId, error);
  const now = Date.now();
  const userQueries = queryClient.getQueryCache().findAll({
    queryKey: notificationKeys.user(userId),
  });

  for (const query of userQueries) {
    const key = query.queryKey;
    const section = key[2];
    if (queryKeyMatchesProject(key, projectId)) {
      if (query.getObserversCount() === 0) {
        queryClient.removeQueries({ queryKey: key, exact: true });
      } else {
        query.setState({
          data: undefined,
          dataUpdatedAt: 0,
          error: error instanceof Error ? error : new Error('Access denied'),
          errorUpdatedAt: now,
          status: 'error',
        });
      }
      continue;
    }

    // If an explicit project was revoked, strip its items from any cached workspace ('all')
    // entries without issuing an unscoped network request. Unrelated projects stay intact.
    if (projectId != null && key[3] === 'all') {
      if (query.getObserversCount() === 0) {
        queryClient.removeQueries({ queryKey: key, exact: true });
      } else if (section === 'summary') {
        const prev = query.state.data as NotificationSummaryResponse | undefined;
        if (prev?.latestUnreadAiAlert?.projectId === projectId) {
          queryClient.setQueryData<NotificationSummaryResponse>(key, {
            ...prev,
            latestUnreadAiAlert: null,
          });
        }
        void queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' });
      } else if (section === 'feed' || section === 'recent') {
        const prev = query.state.data as NotificationFeedResponse | undefined;
        if (prev?.items.some((item) => item.projectId === projectId)) {
          queryClient.setQueryData<NotificationFeedResponse>(key, {
            ...prev,
            items: prev.items.filter((item) => item.projectId !== projectId),
          });
        }
        void queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' });
      }
    }
  }
}

/**
 * Reads the authenticated user id if rendered inside AuthProvider; returns null otherwise
 * so isolated unit tests that omit AuthProvider still work cleanly.
 */
export function useOptionalNotificationUserId(): number | null {
  const auth = useContext(AuthContext);
  return auth?.user?.id ?? null;
}

/**
 * Keeps notificationEvents and React Query cache isolated across user changes.
 */
export function useSyncNotificationUser(userId: number | null): void {
  const queryClient = useQueryClient();
  const prevUserRef = useRef<number | null | undefined>(undefined);

  // Ensure the sync bus matches synchronously before child effects issue fetches.
  ensureNotificationSyncUser(userId);

  useEffect(() => {
    if (prevUserRef.current !== undefined && prevUserRef.current !== userId) {
      const targetUserKey = userId ?? 'anon';
      void queryClient.cancelQueries({
        queryKey: notificationKeys.all,
        predicate: (q) => q.queryKey[1] !== targetUserKey,
      });
      queryClient.removeQueries({
        queryKey: notificationKeys.all,
        predicate: (q) => q.queryKey[1] !== targetUserKey,
      });
      emitNotificationUserChanged(userId);
    }
    prevUserRef.current = userId;
  }, [queryClient, userId]);
}

export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() =>
    typeof document === 'undefined' ? true : !document.hidden,
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      setVisible(!document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  return visible;
}

export function shouldRetryNotificationRequest(failureCount: number, error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return false;
  }
  return failureCount < 1;
}

interface StoredFeedEntry {
  item: NotificationItemDto;
  fetchedAtSeq: number;
}

interface ServerPageMeta {
  fetchId: number;
  scopeKey: string;
  startedAtSeq: number;
}

const serverPageMetaMap = new WeakMap<NotificationFeedResponse, ServerPageMeta>();
let serverFetchIdCounter = 0;

function groupKeyOf(item: NotificationItemDto): string | null {
  return item.projectId != null && item.incidentId != null
    ? `${item.projectId}:${item.incidentId}`
    : null;
}

function dedupeEntries(entries: StoredFeedEntry[], groupByIncident: boolean): StoredFeedEntry[] {
  const seenIds = new Set<number>();
  const seenGroups = new Set<string>();
  const result: StoredFeedEntry[] = [];
  for (const entry of entries) {
    if (seenIds.has(entry.item.notificationId)) continue;
    if (groupByIncident) {
      const gk = groupKeyOf(entry.item);
      if (gk) {
        if (seenGroups.has(gk)) continue;
        seenGroups.add(gk);
      }
    }
    seenIds.add(entry.item.notificationId);
    result.push(entry);
  }
  return result;
}

function mergeEntriesSorted(
  preferred: StoredFeedEntry[],
  older: StoredFeedEntry[],
  groupByIncident: boolean,
): StoredFeedEntry[] {
  const deduped = dedupeEntries([...preferred, ...older], groupByIncident);
  return deduped.sort((a, b) => compareNotificationKeyDesc(a.item, b.item));
}

function mergeAuthoritativeRange(
  authoritative: StoredFeedEntry[],
  existing: StoredFeedEntry[],
  gapHeadAnchor: NotificationItemDto | null,
  boundaryTail: NotificationItemDto | null,
  completeFromEnd: boolean,
  groupByIncident: boolean,
): StoredFeedEntry[] {
  if (completeFromEnd && !gapHeadAnchor) {
    return mergeEntriesSorted(authoritative, [], groupByIncident);
  }

  const authGroupKeys = new Set<string>();
  if (groupByIncident) {
    for (const entry of authoritative) {
      const gk = groupKeyOf(entry.item);
      if (gk) authGroupKeys.add(gk);
    }
  }

  const preserved = existing.filter((entry) => {
    if (groupByIncident) {
      const gk = groupKeyOf(entry.item);
      if (gk && authGroupKeys.has(gk)) {
        return false;
      }
    }
    const isAtOrNewerThanHead =
      gapHeadAnchor != null && compareNotificationKeyDesc(entry.item, gapHeadAnchor) <= 0;
    if (isAtOrNewerThanHead) {
      // Preserve newer already-loaded section when continuing a mid-stream gap bridge.
      return true;
    }
    if (completeFromEnd) {
      return false;
    }
    if (boundaryTail && compareNotificationKeyDesc(entry.item, boundaryTail) <= 0) {
      // Covered by the authoritative server range; missing here means read/filtered/deleted.
      return false;
    }
    return true;
  });

  return mergeEntriesSorted(authoritative, preserved, groupByIncident);
}

function hasRangeOverlap(existing: StoredFeedEntry[], tail: NotificationItemDto): boolean {
  return existing.some((entry) => compareNotificationKeyDesc(entry.item, tail) <= 0);
}

function useSyncBusVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    return subscribeNotificationSync((event) => {
      if (
        event.type === 'optimistic-changed' ||
        event.type === 'optimistic-rollback' ||
        event.type === 'read' ||
        event.type === 'read-all' ||
        event.type === 'analyzed' ||
        event.type === 'user-changed'
      ) {
        setVersion((v) => v + 1);
      }
    });
  }, []);
  return version;
}

export interface UseNotificationSummaryOptions {
  enabled?: boolean;
  refetchInterval?: number | false;
}

export function useNotificationSummary(
  projectId: number | null,
  options: UseNotificationSummaryOptions = {},
) {
  const userId = useOptionalNotificationUserId();
  useSyncNotificationUser(userId);
  const queryClient = useQueryClient();
  const isVisible = useDocumentVisible();
  const { enabled = true, refetchInterval = false } = options;

  const query = useQuery<NotificationSummaryResponse>({
    queryKey: notificationKeys.summary(userId, projectId),
    queryFn: async ({ signal }) => {
      const reqUserId = userId;
      const startedAtSeq = getNotificationMutationSeq();
      try {
        const res = await api.getNotificationSummary(projectId, signal);
        if (reqUserId !== getActiveNotificationUser()) {
          return res;
        }
        if (isProjectRevokedSince(projectId, startedAtSeq, reqUserId)) {
          throw getRevokedProjectError(projectId, reqUserId) ?? new Error('Access denied');
        }
        return reconcileSummary(res, startedAtSeq, reqUserId, projectId);
      } catch (err) {
        if (reqUserId === getActiveNotificationUser() && isAuthorizationError(err)) {
          revokeProjectAccess(queryClient, reqUserId, projectId, err);
        }
        throw err;
      }
    },
    enabled,
    staleTime: 5_000,
    gcTime: NOTIFICATION_CACHE_GC_MS,
    retry: shouldRetryNotificationRequest,
    refetchOnWindowFocus: false,
    refetchIntervalInBackground: false,
    refetchInterval: (q) =>
      enabled && isVisible && !isAuthorizationError(q.state.error) ? refetchInterval : false,
  });

  // Immediately refresh once when returning to a previously hidden tab if polling is enabled.
  const wasHiddenRef = useRef(false);
  useEffect(() => {
    if (!isVisible) {
      wasHiddenRef.current = true;
      return;
    }
    if (wasHiddenRef.current && enabled && refetchInterval !== false) {
      wasHiddenRef.current = false;
      if (!isAuthorizationError(query.error)) {
        void query.refetch();
      }
    }
  }, [isVisible, enabled, refetchInterval, query]);

  const safeData = isAuthorizationError(query.error) ? undefined : query.data;
  return { ...query, data: safeData };
}

export interface UseRecentNotificationsOptions {
  limit?: number;
  enabled?: boolean;
  refetchInterval?: number | false;
}

export function useRecentNotifications(
  projectId: number | null,
  options: UseRecentNotificationsOptions = {},
) {
  const userId = useOptionalNotificationUserId();
  useSyncNotificationUser(userId);
  const queryClient = useQueryClient();
  const isVisible = useDocumentVisible();
  const { limit = NOTIFICATION_RECENT_LIMIT, enabled = true, refetchInterval = false } = options;

  const query = useQuery<NotificationFeedResponse>({
    queryKey: notificationKeys.recent(userId, projectId, limit),
    queryFn: async ({ signal }) => {
      const reqUserId = userId;
      const startedAtSeq = getNotificationMutationSeq();
      try {
        const res = await api.getNotificationFeed(
          { projectId, limit },
          signal,
        );
        if (reqUserId !== getActiveNotificationUser()) {
          return res;
        }
        if (isProjectRevokedSince(projectId, startedAtSeq, reqUserId)) {
          throw getRevokedProjectError(projectId, reqUserId) ?? new Error('Access denied');
        }
        return {
          ...res,
          items: reconcileNotifications(res.items, startedAtSeq, reqUserId),
        };
      } catch (err) {
        if (reqUserId === getActiveNotificationUser() && isAuthorizationError(err)) {
          revokeProjectAccess(queryClient, reqUserId, projectId, err);
        }
        throw err;
      }
    },
    enabled,
    staleTime: 2_000,
    gcTime: NOTIFICATION_CACHE_GC_MS,
    retry: shouldRetryNotificationRequest,
    refetchOnWindowFocus: false,
    refetchIntervalInBackground: false,
    refetchInterval: (q) =>
      enabled && isVisible && !isAuthorizationError(q.state.error) ? refetchInterval : false,
  });

  const wasHiddenRef = useRef(false);
  useEffect(() => {
    if (!isVisible) {
      wasHiddenRef.current = true;
      return;
    }
    if (wasHiddenRef.current && enabled && refetchInterval !== false) {
      wasHiddenRef.current = false;
      if (!isAuthorizationError(query.error)) {
        void query.refetch();
      }
    }
  }, [isVisible, enabled, refetchInterval, query]);

  const safeData = isAuthorizationError(query.error) ? undefined : query.data;
  return { ...query, data: safeData };
}

interface ExtraPagesState {
  scopeKey: string;
  entries: StoredFeedEntry[];
  nextCursor: string | null;
  hasMore: boolean;
  initialized: boolean;
  loadingMore: boolean;
  loadMoreError: string;
  bridging: boolean;
  hasGap: boolean;
  gapCursor: string | null;
  gapHeadAnchor: NotificationItemDto | null;
  gapError: string;
  revokedError: unknown | null;
}

function emptyExtraPages(scopeKey: string): ExtraPagesState {
  return {
    scopeKey,
    entries: [],
    nextCursor: null,
    hasMore: false,
    initialized: false,
    loadingMore: false,
    loadMoreError: '',
    bridging: false,
    hasGap: false,
    gapCursor: null,
    gapHeadAnchor: null,
    gapError: '',
    revokedError: null,
  };
}

export interface UseNotificationFeedOptions {
  projectId: number | null;
  limit?: number;
  unreadOnly?: boolean;
  tool?: string;
  search?: string;
  groupByIncident?: boolean;
  enabled?: boolean;
  refetchInterval?: number | false;
}

/**
 * Cursor-paginated feed hook where background polling refreshes ONLY page 1
 * when overlapping previously loaded rows, reconciles gaps with bounded cursor
 * requests when >= 1 page arrives, removes read items from unread-only views,
 * and clears revoked project data immediately.
 */
export function useNotificationFeed(options: UseNotificationFeedOptions) {
  const {
    projectId,
    limit = NOTIFICATION_DEFAULT_PAGE_SIZE,
    unreadOnly = false,
    tool = 'all',
    search = '',
    groupByIncident = false,
    enabled = true,
    refetchInterval = 15_000,
  } = options;

  const userId = useOptionalNotificationUserId();
  useSyncNotificationUser(userId);
  const queryClient = useQueryClient();
  const isVisible = useDocumentVisible();
  const syncVersion = useSyncBusVersion();

  const normalizedSearch = search.trim();
  const normalizedTool = tool || 'all';
  const scopeKey = `${userId ?? 'anon'}|${projectId ?? 'all'}|${normalizedTool}|${unreadOnly ? '1' : '0'}|${normalizedSearch}|${groupByIncident ? '1' : '0'}|${limit}`;
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;

  const [extra, setExtra] = useState<ExtraPagesState>(() => emptyExtraPages(scopeKey));
  const extraRef = useRef(extra);
  extraRef.current = extra;

  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const bridgeAbortRef = useRef<AbortController | null>(null);
  const lastMergedFetchIdRef = useRef<number>(0);
  const autoRefillCountRef = useRef<number>(0);
  const latestPage1Ref = useRef<{
    scopeKey: string;
    entries: StoredFeedEntry[];
    fetchedAtSeq: number;
    hasMore: boolean;
    nextCursor: string | null;
  } | null>(null);

  useEffect(() => {
    loadMoreAbortRef.current?.abort();
    loadMoreAbortRef.current = null;
    bridgeAbortRef.current?.abort();
    bridgeAbortRef.current = null;
    lastMergedFetchIdRef.current = 0;
    autoRefillCountRef.current = 0;
    latestPage1Ref.current = null;
    setExtra(emptyExtraPages(scopeKey));
    return () => {
      loadMoreAbortRef.current?.abort();
      loadMoreAbortRef.current = null;
      bridgeAbortRef.current?.abort();
      bridgeAbortRef.current = null;
    };
  }, [scopeKey]);

  const query = useQuery<NotificationFeedResponse>({
    queryKey: notificationKeys.feed(userId, {
      projectId,
      limit,
      unreadOnly,
      tool: normalizedTool,
      search: normalizedSearch,
      groupByIncident,
    }),
    queryFn: async ({ signal }) => {
      const reqUserId = userId;
      const reqScopeKey = scopeKey;
      const startedAtSeq = getNotificationMutationSeq();
      try {
        const res = await api.getNotificationFeed(
          {
            projectId,
            limit,
            unreadOnly,
            tool: normalizedTool,
            search: normalizedSearch,
            groupByIncident,
          },
          signal,
        );
        if (reqUserId !== getActiveNotificationUser()) {
          return res;
        }
        if (isProjectRevokedSince(projectId, startedAtSeq, reqUserId)) {
          throw getRevokedProjectError(projectId, reqUserId) ?? new Error('Access denied');
        }
        const wrapped: NotificationFeedResponse = {
          items: res.items,
          nextCursor: res.nextCursor,
          hasMore: res.hasMore,
        };
        serverPageMetaMap.set(wrapped, {
          fetchId: ++serverFetchIdCounter,
          scopeKey: reqScopeKey,
          startedAtSeq,
        });
        if (reqScopeKey === scopeKeyRef.current) {
          latestPage1Ref.current = {
            scopeKey: reqScopeKey,
            entries: wrapped.items.map((item) => ({ item, fetchedAtSeq: startedAtSeq })),
            fetchedAtSeq: startedAtSeq,
            hasMore: wrapped.hasMore,
            nextCursor: wrapped.nextCursor,
          };
        }
        return wrapped;
      } catch (err) {
        if (reqUserId === getActiveNotificationUser() && isAuthorizationError(err)) {
          revokeProjectAccess(queryClient, reqUserId, projectId, err);
        }
        throw err;
      }
    },
    enabled,
    staleTime: 0,
    gcTime: NOTIFICATION_CACHE_GC_MS,
    structuralSharing: false,
    retry: shouldRetryNotificationRequest,
    refetchOnWindowFocus: false,
    refetchIntervalInBackground: false,
    refetchInterval: (q) =>
      enabled && isVisible && !isAuthorizationError(q.state.error) ? refetchInterval : false,
  });

  // Immediately refresh page 1 once when returning to a hidden tab.
  const wasHiddenRef = useRef(false);
  useEffect(() => {
    if (!isVisible) {
      wasHiddenRef.current = true;
      return;
    }
    if (wasHiddenRef.current && enabled && refetchInterval !== false) {
      wasHiddenRef.current = false;
      if (!isAuthorizationError(query.error)) {
        void query.refetch();
      }
    }
  }, [isVisible, enabled, refetchInterval, query]);

  // Synchronize extra pages on confirmed mutations, revocation, and user changes.
  useEffect(() => {
    return subscribeNotificationSync((event) => {
      if (event.type === 'user-changed') {
        loadMoreAbortRef.current?.abort();
        bridgeAbortRef.current?.abort();
        latestPage1Ref.current = null;
        setExtra(emptyExtraPages(scopeKeyRef.current));
        return;
      }
      if (event.type === 'access-revoked' && event.userId === userId && event.projectId === projectId) {
        loadMoreAbortRef.current?.abort();
        loadMoreAbortRef.current = null;
        bridgeAbortRef.current?.abort();
        bridgeAbortRef.current = null;
        latestPage1Ref.current = null;
        setExtra({
          ...emptyExtraPages(scopeKeyRef.current),
          revokedError: event.error,
        });
        return;
      }
      if (event.type === 'read-all' && event.userId === userId) {
        if (unreadOnly) {
          if (event.projectId == null || event.projectId === projectId) {
            loadMoreAbortRef.current?.abort();
            bridgeAbortRef.current?.abort();
            latestPage1Ref.current = null;
            setExtra(emptyExtraPages(scopeKeyRef.current));
          } else {
            setExtra((prev) => {
              if (prev.scopeKey !== scopeKeyRef.current || prev.entries.length === 0) return prev;
              return {
                ...prev,
                entries: prev.entries.filter(
                  (entry) => entry.item.projectId != null && entry.item.projectId !== event.projectId,
                ),
              };
            });
          }
        }
        return;
      }
      if (event.type === 'analyzed' && event.userId === userId) {
        if (event.projectId !== null && projectId !== null && event.projectId !== projectId) {
          return;
        }
        setExtra((prev) => {
          if (prev.scopeKey !== scopeKeyRef.current || prev.entries.length === 0) return prev;
          return {
            ...prev,
            entries: prev.entries.map((entry) =>
              entry.item.notificationId === event.item.notificationId
                ? { ...entry, item: mergeAnalyzedItem(entry.item, event.item, userId) }
                : entry,
            ),
          };
        });
      }
    });
  }, [userId, projectId, unreadOnly]);

  // Clear local revoked error once a fresh non-error page-1 response arrives.
  const page1Meta = query.data ? serverPageMetaMap.get(query.data) : undefined;

  const runGapBridge = useCallback(
    async (params: {
      reqScopeKey: string;
      reqUserId: number | null;
      startCursor: string;
      initialAuthoritative: StoredFeedEntry[];
      initialTail: NotificationItemDto | null;
      gapHeadAnchor: NotificationItemDto | null;
      startedAtSeq: number;
    }) => {
      bridgeAbortRef.current?.abort();
      const controller = new AbortController();
      bridgeAbortRef.current = controller;

      setExtra((prev) => {
        const base = prev.scopeKey === params.reqScopeKey ? prev : emptyExtraPages(params.reqScopeKey);
        return {
          ...base,
          bridging: true,
          gapError: '',
          revokedError: null,
        };
      });

      const collected: StoredFeedEntry[] = [...params.initialAuthoritative];
      let cursor: string | null = params.startCursor;
      let lastTail: NotificationItemDto | null = params.initialTail;
      let lastHasMore = true;
      let pagesFetched = 0;
      let bridged = false;

      try {
        while (cursor && pagesFetched < NOTIFICATION_MAX_GAP_BRIDGE_PAGES) {
          const currentExtra = extraRef.current;
          if (
            controller.signal.aborted ||
            params.reqScopeKey !== scopeKeyRef.current ||
            params.reqUserId !== getActiveNotificationUser()
          ) {
            return;
          }
          const page = await api.getNotificationFeed(
            {
              projectId,
              cursor,
              limit,
              unreadOnly,
              tool: normalizedTool,
              search: normalizedSearch,
              groupByIncident,
            },
            controller.signal,
          );
          if (
            controller.signal.aborted ||
            params.reqScopeKey !== scopeKeyRef.current ||
            params.reqUserId !== getActiveNotificationUser()
          ) {
            return;
          }
          if (isProjectRevokedSince(projectId, params.startedAtSeq, params.reqUserId)) {
            throw getRevokedProjectError(projectId, params.reqUserId) ?? new Error('Access denied');
          }

          pagesFetched += 1;
          const pageEntries: StoredFeedEntry[] = page.items.map((item) => ({
            item,
            fetchedAtSeq: params.startedAtSeq,
          }));
          collected.push(...pageEntries);
          lastHasMore = page.hasMore;
          cursor = page.nextCursor;
          if (page.items.length > 0) {
            lastTail = page.items[page.items.length - 1];
          }

          const allExisting =
            currentExtra.scopeKey === params.reqScopeKey ? currentExtra.entries : [];
          const existingBelowGap = params.gapHeadAnchor
            ? allExisting.filter(
                (entry) => compareNotificationKeyDesc(entry.item, params.gapHeadAnchor as NotificationItemDto) > 0,
              )
            : allExisting;
          if (!page.hasMore || !page.nextCursor || page.items.length === 0) {
            bridged = true;
            break;
          }
          if (lastTail && hasRangeOverlap(existingBelowGap, lastTail)) {
            bridged = true;
            break;
          }
          if (collected.length + existingBelowGap.length >= NOTIFICATION_MAX_CACHED_ITEMS) {
            break;
          }
        }

        setExtra((prev) => {
          const base = prev.scopeKey === params.reqScopeKey ? prev : emptyExtraPages(params.reqScopeKey);
          const merged = mergeAuthoritativeRange(
            collected,
            base.entries,
            params.gapHeadAnchor,
            lastTail,
            !lastHasMore,
            groupByIncident,
          );
          const hasRemainingGap = !bridged && lastHasMore && Boolean(cursor);
          return {
            ...base,
            scopeKey: params.reqScopeKey,
            entries: merged,
            nextCursor: !lastHasMore ? null : base.nextCursor,
            hasMore: !lastHasMore ? false : base.hasMore,
            initialized: true,
            bridging: false,
            hasGap: hasRemainingGap,
            gapCursor: hasRemainingGap ? cursor : null,
            gapHeadAnchor: hasRemainingGap ? lastTail : null,
            gapError: '',
            revokedError: null,
          };
        });
      } catch (err) {
        if (controller.signal.aborted || params.reqScopeKey !== scopeKeyRef.current) {
          return;
        }
        if (params.reqUserId === getActiveNotificationUser() && isAuthorizationError(err)) {
          revokeProjectAccess(queryClient, params.reqUserId, projectId, err);
          return;
        }
        setExtra((prev) => {
          const base = prev.scopeKey === params.reqScopeKey ? prev : emptyExtraPages(params.reqScopeKey);
          return {
            ...base,
            entries: mergeEntriesSorted(collected, base.entries, groupByIncident),
            bridging: false,
            hasGap: lastHasMore && Boolean(cursor),
            gapCursor: lastHasMore ? cursor : null,
            gapHeadAnchor: lastHasMore ? lastTail : null,
            gapError: errorMessage(err, 'Could not load newer alerts between pages.'),
          };
        });
      } finally {
        if (bridgeAbortRef.current === controller) {
          bridgeAbortRef.current = null;
        }
      }
    },
    [projectId, limit, unreadOnly, normalizedTool, normalizedSearch, groupByIncident, queryClient],
  );

  // Merge every genuine server page-1 response into extra.entries when extra pages are loaded,
  // bridging any pagination gap caused by >= 1 page of incoming notifications.
  useEffect(() => {
    const res = query.data;
    if (!res || !page1Meta || page1Meta.scopeKey !== scopeKey) return;
    if (page1Meta.fetchId === lastMergedFetchIdRef.current) return;
    lastMergedFetchIdRef.current = page1Meta.fetchId;

    const currentExtra = extraRef.current;
    if (currentExtra.scopeKey !== scopeKey || !currentExtra.initialized) {
      if (currentExtra.revokedError) {
        setExtra(emptyExtraPages(scopeKey));
      }
      return;
    }

    const freshEntries: StoredFeedEntry[] = res.items.map((item) => ({
      item,
      fetchedAtSeq: page1Meta.startedAtSeq,
    }));

    // Complete server response (no more pages) replaces the full loaded snapshot cleanly.
    if (!res.hasMore) {
      bridgeAbortRef.current?.abort();
      setExtra((prev) => {
        if (prev.scopeKey !== scopeKey) return prev;
        return {
          ...prev,
          entries: mergeAuthoritativeRange(freshEntries, prev.entries, null, null, true, groupByIncident),
          nextCursor: null,
          hasMore: false,
          bridging: false,
          hasGap: false,
          gapCursor: null,
          gapHeadAnchor: null,
          gapError: '',
          revokedError: null,
        };
      });
      return;
    }

    if (res.items.length === 0) {
      setExtra((prev) => {
        if (prev.scopeKey !== scopeKey) return prev;
        return {
          ...prev,
          entries: [],
          nextCursor: res.nextCursor,
          hasMore: res.hasMore,
          bridging: false,
          hasGap: false,
          gapCursor: null,
          gapHeadAnchor: null,
          gapError: '',
          revokedError: null,
        };
      });
      return;
    }

    const tailItem = res.items[res.items.length - 1];
    const hasExisting = currentExtra.entries.length > 0;
    const overlaps = !hasExisting || hasRangeOverlap(currentExtra.entries, tailItem);

    if (overlaps) {
      bridgeAbortRef.current?.abort();
      setExtra((prev) => {
        if (prev.scopeKey !== scopeKey) return prev;
        const merged = mergeAuthoritativeRange(
          freshEntries,
          prev.entries,
          null,
          tailItem,
          false,
          groupByIncident,
        );
        return {
          ...prev,
          entries: merged,
          bridging: false,
          hasGap: false,
          gapCursor: null,
          gapHeadAnchor: null,
          gapError: '',
          revokedError: null,
        };
      });
      return;
    }

    if (currentExtra.entries.length >= NOTIFICATION_MAX_CACHED_ITEMS) {
      setExtra((prev) => {
        if (prev.scopeKey !== scopeKey) return prev;
        return {
          ...prev,
          entries: mergeEntriesSorted(freshEntries, prev.entries, groupByIncident),
          hasGap: true,
          gapCursor: res.nextCursor,
          gapHeadAnchor: tailItem,
          gapError: '',
          revokedError: null,
        };
      });
      return;
    }

    if (res.nextCursor) {
      void runGapBridge({
        reqScopeKey: scopeKey,
        reqUserId: userId,
        startCursor: res.nextCursor,
        initialAuthoritative: freshEntries,
        initialTail: tailItem,
        gapHeadAnchor: null,
        startedAtSeq: page1Meta.startedAtSeq,
      });
    }
  }, [query.data, page1Meta, scopeKey, groupByIncident, runGapBridge, userId]);

  const activeExtra = extra.scopeKey === scopeKey ? extra : emptyExtraPages(scopeKey);
  const authError =
    (isAuthorizationError(query.error) ? query.error : null) ??
    (activeExtra.revokedError && isAuthorizationError(activeExtra.revokedError)
      ? activeExtra.revokedError
      : null);

  const rawEntries = useMemo<StoredFeedEntry[]>(() => {
    if (authError) return [];
    const page1Seq = page1Meta?.scopeKey === scopeKey ? page1Meta.startedAtSeq : 0;
    const page1Entries: StoredFeedEntry[] = (query.data?.items ?? []).map((item) => ({
      item,
      fetchedAtSeq: page1Seq,
    }));
    if (activeExtra.initialized) {
      return mergeEntriesSorted(page1Entries, activeExtra.entries, groupByIncident);
    }
    return dedupeEntries(page1Entries, groupByIncident);
  }, [authError, query.data?.items, page1Meta, scopeKey, activeExtra.initialized, activeExtra.entries, groupByIncident]);

  const items = useMemo<NotificationItemDto[]>(() => {
    if (authError || rawEntries.length === 0) return [];
    const result: NotificationItemDto[] = [];
    for (const entry of rawEntries) {
      const reconciled = reconcileNotifications(
        [entry.item],
        entry.fetchedAtSeq,
        userId,
        { unreadOnly, groupByIncident },
      );
      if (reconciled.length > 0) {
        result.push(reconciled[0]);
      }
    }
    // Re-include syncVersion in dependency tracking so optimistic updates re-project losslessly.
    void syncVersion;
    return result;
  }, [authError, rawEntries, userId, unreadOnly, groupByIncident, syncVersion]);

  const nextCursor = authError
    ? null
    : activeExtra.initialized
    ? activeExtra.nextCursor
    : (query.data?.nextCursor ?? null);
  const hasMore = authError
    ? false
    : activeExtra.initialized
    ? activeExtra.hasMore
    : Boolean(query.data?.hasMore);

  const loadMoreInternal = useCallback(
    async (isAutoRefill: boolean) => {
      if (!enabled || authError || !hasMore || !nextCursor || activeExtra.loadingMore) return;
      if (!isAutoRefill) {
        autoRefillCountRef.current = 0;
      }
      loadMoreAbortRef.current?.abort();
      const controller = new AbortController();
      loadMoreAbortRef.current = controller;
      const reqScopeKey = scopeKey;
      const reqUserId = userId;
      const startedAtSeq = getNotificationMutationSeq();
      // Capture current raw page-1 entries so a later poll sliding past page 1 never drops them.
      const baselineEntries = rawEntries;

      setExtra((prev) => {
        const base = prev.scopeKey === reqScopeKey ? prev : emptyExtraPages(reqScopeKey);
        return { ...base, loadingMore: true, loadMoreError: '' };
      });

      try {
        const page = await api.getNotificationFeed(
          {
            projectId,
            cursor: nextCursor,
            limit,
            unreadOnly,
            tool: normalizedTool,
            search: normalizedSearch,
            groupByIncident,
          },
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          reqScopeKey !== scopeKeyRef.current ||
          reqUserId !== getActiveNotificationUser()
        ) {
          return;
        }
        if (isProjectRevokedSince(projectId, startedAtSeq, reqUserId)) {
          throw getRevokedProjectError(projectId, reqUserId) ?? new Error('Access denied');
        }
        const fetchedEntries: StoredFeedEntry[] = page.items.map((item) => ({
          item,
          fetchedAtSeq: startedAtSeq,
        }));
        setExtra((prev) => {
          const base = prev.scopeKey === reqScopeKey ? prev : emptyExtraPages(reqScopeKey);
          const latestPage1 =
            latestPage1Ref.current?.scopeKey === reqScopeKey
              ? latestPage1Ref.current.entries
              : [];
          return {
            ...base,
            scopeKey: reqScopeKey,
            entries: mergeEntriesSorted(
              fetchedEntries,
              [...latestPage1, ...base.entries, ...baselineEntries],
              groupByIncident,
            ),
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
            initialized: true,
            loadingMore: false,
            loadMoreError: '',
          };
        });
      } catch (err) {
        if (controller.signal.aborted || reqScopeKey !== scopeKeyRef.current) {
          return;
        }
        if (reqUserId === getActiveNotificationUser() && isAuthorizationError(err)) {
          revokeProjectAccess(queryClient, reqUserId, projectId, err);
          return;
        }
        setExtra((prev) => {
          const base = prev.scopeKey === reqScopeKey ? prev : emptyExtraPages(reqScopeKey);
          return {
            ...base,
            loadingMore: false,
            loadMoreError: errorMessage(err, 'Failed to load older notifications.'),
          };
        });
      } finally {
        if (loadMoreAbortRef.current === controller) {
          loadMoreAbortRef.current = null;
        }
      }
    },
    [
      enabled,
      authError,
      hasMore,
      nextCursor,
      activeExtra.loadingMore,
      scopeKey,
      userId,
      rawEntries,
      projectId,
      limit,
      unreadOnly,
      normalizedTool,
      normalizedSearch,
      groupByIncident,
      queryClient,
    ],
  );

  const loadMore = useCallback(() => loadMoreInternal(false), [loadMoreInternal]);

  const loadGap = useCallback(async () => {
    if (!enabled || authError || !activeExtra.gapCursor || activeExtra.bridging) return;
    const reqUserId = userId;
    const reqScopeKey = scopeKey;
    const startedAtSeq = getNotificationMutationSeq();
    await runGapBridge({
      reqScopeKey,
      reqUserId,
      startCursor: activeExtra.gapCursor,
      initialAuthoritative: [],
      initialTail: activeExtra.gapHeadAnchor,
      gapHeadAnchor: activeExtra.gapHeadAnchor,
      startedAtSeq,
    });
  }, [
    enabled,
    authError,
    activeExtra.gapCursor,
    activeExtra.gapHeadAnchor,
    activeExtra.bridging,
    userId,
    scopeKey,
    runGapBridge,
  ]);

  const resetToLatest = useCallback(async () => {
    loadMoreAbortRef.current?.abort();
    bridgeAbortRef.current?.abort();
    autoRefillCountRef.current = 0;
    setExtra(emptyExtraPages(scopeKey));
    await query.refetch();
  }, [scopeKey, query]);

  // Bounded auto-refill for multi-page unread-only views when local reads drop loaded items below one page.
  useEffect(() => {
    if (
      enabled &&
      unreadOnly &&
      activeExtra.initialized &&
      !authError &&
      !query.isFetching &&
      !query.isError &&
      !activeExtra.loadingMore &&
      !activeExtra.loadMoreError &&
      !activeExtra.bridging &&
      hasMore &&
      nextCursor &&
      items.length < limit &&
      autoRefillCountRef.current < NOTIFICATION_MAX_AUTO_REFILL_PAGES
    ) {
      autoRefillCountRef.current += 1;
      void loadMoreInternal(true);
    }
  }, [
    enabled,
    unreadOnly,
    activeExtra.initialized,
    authError,
    query.isFetching,
    query.isError,
    activeExtra.loadingMore,
    activeExtra.loadMoreError,
    activeExtra.bridging,
    hasMore,
    nextCursor,
    items.length,
    limit,
    loadMoreInternal,
  ]);

  return {
    items,
    hasMore,
    nextCursor,
    isLoading: query.isLoading,
    isFetching: query.isFetching || activeExtra.bridging,
    isRefetching: query.isRefetching || activeExtra.bridging,
    isBridging: activeExtra.bridging,
    isError: query.isError || Boolean(authError),
    error: authError ?? query.error,
    isLoadingMore: activeExtra.loadingMore,
    loadMoreError: activeExtra.loadMoreError,
    hasGap: activeExtra.hasGap,
    gapError: activeExtra.gapError,
    loadMore,
    loadGap,
    resetToLatest,
    refetch: query.refetch,
  };
}

export interface UseIncidentGroupNotificationsOptions {
  projectId: number | null;
  incidentId: number | null;
  limit?: number;
  unreadOnly?: boolean;
  tool?: string;
  search?: string;
  enabled?: boolean;
}

export function useIncidentGroupNotifications(options: UseIncidentGroupNotificationsOptions) {
  const {
    projectId,
    incidentId,
    limit = NOTIFICATION_DEFAULT_PAGE_SIZE,
    unreadOnly = false,
    tool = 'all',
    search = '',
    enabled = true,
  } = options;

  const userId = useOptionalNotificationUserId();
  useSyncNotificationUser(userId);
  const queryClient = useQueryClient();
  const syncVersion = useSyncBusVersion();

  const canQuery = enabled && projectId != null && incidentId != null;
  const normalizedSearch = search.trim();
  const normalizedTool = tool || 'all';
  const scopeKey = `${userId ?? 'anon'}|g|${projectId ?? 'none'}|${incidentId ?? 'none'}|${normalizedTool}|${unreadOnly ? '1' : '0'}|${normalizedSearch}|${limit}`;
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;

  const [extra, setExtra] = useState<ExtraPagesState>(() => emptyExtraPages(scopeKey));
  const loadMoreAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    loadMoreAbortRef.current?.abort();
    loadMoreAbortRef.current = null;
    setExtra(emptyExtraPages(scopeKey));
    return () => {
      loadMoreAbortRef.current?.abort();
      loadMoreAbortRef.current = null;
    };
  }, [scopeKey]);

  const query = useQuery<NotificationFeedResponse>({
    queryKey:
      projectId != null && incidentId != null
        ? notificationKeys.group(userId, {
            projectId,
            incidentId,
            limit,
            unreadOnly,
            tool: normalizedTool,
            search: normalizedSearch,
          })
        : ['notifications', userId ?? 'anon', 'group', 'disabled'],
    queryFn: async ({ signal }) => {
      const reqUserId = userId;
      const reqScopeKey = scopeKey;
      const startedAtSeq = getNotificationMutationSeq();
      try {
        const res = await api.getIncidentGroupNotifications(
          projectId as number,
          incidentId as number,
          {
            limit,
            unreadOnly,
            tool: normalizedTool,
            search: normalizedSearch,
          },
          signal,
        );
        if (reqUserId !== getActiveNotificationUser()) {
          return res;
        }
        if (isProjectRevokedSince(projectId, startedAtSeq, reqUserId)) {
          throw getRevokedProjectError(projectId, reqUserId) ?? new Error('Access denied');
        }
        const wrapped: NotificationFeedResponse = {
          items: res.items,
          nextCursor: res.nextCursor,
          hasMore: res.hasMore,
        };
        serverPageMetaMap.set(wrapped, {
          fetchId: ++serverFetchIdCounter,
          scopeKey: reqScopeKey,
          startedAtSeq,
        });
        return wrapped;
      } catch (err) {
        if (reqUserId === getActiveNotificationUser() && isAuthorizationError(err)) {
          revokeProjectAccess(queryClient, reqUserId, projectId, err);
        }
        throw err;
      }
    },
    enabled: canQuery,
    staleTime: 10_000,
    gcTime: NOTIFICATION_CACHE_GC_MS,
    structuralSharing: false,
    retry: shouldRetryNotificationRequest,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    return subscribeNotificationSync((event) => {
      if (event.type === 'user-changed') {
        loadMoreAbortRef.current?.abort();
        setExtra(emptyExtraPages(scopeKeyRef.current));
        return;
      }
      if (event.type === 'access-revoked' && event.userId === userId && event.projectId === projectId) {
        loadMoreAbortRef.current?.abort();
        setExtra({
          ...emptyExtraPages(scopeKeyRef.current),
          revokedError: event.error,
        });
        return;
      }
      if (event.type === 'read-all' && event.userId === userId && unreadOnly) {
        if (event.projectId == null || event.projectId === projectId) {
          loadMoreAbortRef.current?.abort();
          setExtra(emptyExtraPages(scopeKeyRef.current));
        }
        return;
      }
      if (event.type === 'analyzed' && event.userId === userId) {
        if (event.projectId !== null && projectId !== null && event.projectId !== projectId) {
          return;
        }
        setExtra((prev) => {
          if (prev.scopeKey !== scopeKeyRef.current || prev.entries.length === 0) return prev;
          return {
            ...prev,
            entries: prev.entries.map((entry) =>
              entry.item.notificationId === event.item.notificationId
                ? { ...entry, item: mergeAnalyzedItem(entry.item, event.item, userId) }
                : entry,
            ),
          };
        });
      }
    });
  }, [userId, projectId, unreadOnly]);

  const activeExtra = extra.scopeKey === scopeKey ? extra : emptyExtraPages(scopeKey);
  const authError =
    (isAuthorizationError(query.error) ? query.error : null) ??
    (activeExtra.revokedError && isAuthorizationError(activeExtra.revokedError)
      ? activeExtra.revokedError
      : null);

  const page1Meta = query.data ? serverPageMetaMap.get(query.data) : undefined;
  const rawEntries = useMemo<StoredFeedEntry[]>(() => {
    if (authError) return [];
    const page1Seq = page1Meta?.scopeKey === scopeKey ? page1Meta.startedAtSeq : 0;
    const page1Entries: StoredFeedEntry[] = (query.data?.items ?? []).map((item) => ({
      item,
      fetchedAtSeq: page1Seq,
    }));
    if (activeExtra.initialized) {
      return mergeEntriesSorted(page1Entries, activeExtra.entries, false);
    }
    return dedupeEntries(page1Entries, false);
  }, [authError, query.data?.items, page1Meta, scopeKey, activeExtra.initialized, activeExtra.entries]);

  const items = useMemo<NotificationItemDto[]>(() => {
    if (authError || rawEntries.length === 0) return [];
    const result: NotificationItemDto[] = [];
    for (const entry of rawEntries) {
      const reconciled = reconcileNotifications(
        [entry.item],
        entry.fetchedAtSeq,
        userId,
        { unreadOnly, groupByIncident: false },
      );
      if (reconciled.length > 0) {
        result.push(reconciled[0]);
      }
    }
    void syncVersion;
    return result;
  }, [authError, rawEntries, userId, unreadOnly, syncVersion]);

  const nextCursor = authError
    ? null
    : activeExtra.initialized
    ? activeExtra.nextCursor
    : (query.data?.nextCursor ?? null);
  const hasMore = authError
    ? false
    : activeExtra.initialized
    ? activeExtra.hasMore
    : Boolean(query.data?.hasMore);

  const loadMore = useCallback(async () => {
    if (!canQuery || authError || !hasMore || !nextCursor || activeExtra.loadingMore) return;
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    const reqScopeKey = scopeKey;
    const reqUserId = userId;
    const startedAtSeq = getNotificationMutationSeq();
    const baselineEntries = rawEntries;

    setExtra((prev) => {
      const base = prev.scopeKey === reqScopeKey ? prev : emptyExtraPages(reqScopeKey);
      return { ...base, loadingMore: true, loadMoreError: '' };
    });

    try {
      const page = await api.getIncidentGroupNotifications(
        projectId as number,
        incidentId as number,
        {
          cursor: nextCursor,
          limit,
          unreadOnly,
          tool: normalizedTool,
          search: normalizedSearch,
        },
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        reqScopeKey !== scopeKeyRef.current ||
        reqUserId !== getActiveNotificationUser()
      ) {
        return;
      }
      if (isProjectRevokedSince(projectId, startedAtSeq, reqUserId)) {
        throw getRevokedProjectError(projectId, reqUserId) ?? new Error('Access denied');
      }
      const fetchedEntries: StoredFeedEntry[] = page.items.map((item) => ({
        item,
        fetchedAtSeq: startedAtSeq,
      }));
      setExtra((prev) => {
        const base = prev.scopeKey === reqScopeKey ? prev : emptyExtraPages(reqScopeKey);
        return {
          ...base,
          scopeKey: reqScopeKey,
          entries: mergeEntriesSorted(fetchedEntries, [...base.entries, ...baselineEntries], false),
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
          initialized: true,
          loadingMore: false,
          loadMoreError: '',
        };
      });
    } catch (err) {
      if (controller.signal.aborted || reqScopeKey !== scopeKeyRef.current) {
        return;
      }
      if (reqUserId === getActiveNotificationUser() && isAuthorizationError(err)) {
        revokeProjectAccess(queryClient, reqUserId, projectId, err);
        return;
      }
      setExtra((prev) => {
        const base = prev.scopeKey === reqScopeKey ? prev : emptyExtraPages(reqScopeKey);
        return {
          ...base,
          loadingMore: false,
          loadMoreError: errorMessage(err, 'Failed to load remaining incident alerts.'),
        };
      });
    } finally {
      if (loadMoreAbortRef.current === controller) {
        loadMoreAbortRef.current = null;
      }
    }
  }, [
    canQuery,
    authError,
    hasMore,
    nextCursor,
    activeExtra.loadingMore,
    scopeKey,
    userId,
    projectId,
    incidentId,
    limit,
    unreadOnly,
    normalizedTool,
    normalizedSearch,
    rawEntries,
    queryClient,
  ]);

  return {
    items,
    hasMore,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isError: query.isError || Boolean(authError),
    error: authError ?? query.error,
    isLoadingMore: activeExtra.loadingMore,
    loadMoreError: activeExtra.loadMoreError,
    loadMore,
    refetch: query.refetch,
  };
}

function patchFeedCache(
  queryClient: QueryClient,
  queryKey: QueryKey,
  updater: (items: NotificationItemDto[]) => NotificationItemDto[],
): void {
  queryClient.setQueriesData<NotificationFeedResponse>({ queryKey }, (prev) => {
    if (!prev) return prev;
    return { ...prev, items: updater(prev.items) };
  });
}

function restoreNonRevokedCaches<T>(
  queryClient: QueryClient,
  entries: Array<[QueryKey, T | undefined]>,
  reqUserId: number | null,
  startedAtSeq: number,
  revokedProjectId: number | null | undefined,
): void {
  for (const [key, data] of entries) {
    const scope = key[3];
    const entryProjectId = typeof scope === 'number' ? scope : null;
    if (
      revokedProjectId !== undefined &&
      ((revokedProjectId == null && entryProjectId == null) ||
        (revokedProjectId != null && entryProjectId === revokedProjectId))
    ) {
      continue;
    }
    if (isProjectRevokedSince(entryProjectId, startedAtSeq, reqUserId)) {
      continue;
    }
    queryClient.setQueryData(key, data);
  }
}

function findCachedItem(
  queryClient: QueryClient,
  userId: number | null,
  notificationId: number,
): NotificationItemDto | undefined {
  const summaries = queryClient.getQueriesData<NotificationSummaryResponse>({
    queryKey: notificationKeys.summaries(userId),
  });
  for (const [, data] of summaries) {
    if (data?.latestUnreadAiAlert?.notificationId === notificationId) {
      return data.latestUnreadAiAlert;
    }
  }
  const feedPrefixes = [notificationKeys.feeds(userId), notificationKeys.recents(userId), notificationKeys.groups(userId)];
  for (const prefix of feedPrefixes) {
    const entries = queryClient.getQueriesData<NotificationFeedResponse>({ queryKey: prefix });
    for (const [, data] of entries) {
      const hit = data?.items.find((n) => n.notificationId === notificationId);
      if (hit) return hit;
    }
  }
  return undefined;
}

export interface MarkReadVariables {
  notificationId: number;
  projectId: number | null;
  knownItem?: NotificationItem | null;
}

export function useMarkNotificationReadMutation() {
  const queryClient = useQueryClient();
  const userId = useOptionalNotificationUserId();

  return useMutation({
    mutationFn: ({ notificationId }: MarkReadVariables) =>
      api.markNotificationRead(notificationId),
    onMutate: async (vars) => {
      const reqUserId = userId;
      const startedAtSeq = getNotificationMutationSeq();
      await queryClient.cancelQueries({ queryKey: notificationKeys.user(reqUserId) });
      const prevSummaries = queryClient.getQueriesData<NotificationSummaryResponse>({
        queryKey: notificationKeys.summaries(reqUserId),
      });
      const prevRecents = queryClient.getQueriesData<NotificationFeedResponse>({
        queryKey: notificationKeys.recents(reqUserId),
      });

      const target = vars.knownItem ?? findCachedItem(queryClient, reqUserId, vars.notificationId);
      const wasUnread = target ? !target.read : true;
      const wasAi = target ? isAiAlertNotification(target) : false;
      const itemProjectId = target ? (target.projectId ?? null) : vars.projectId;
      const incidentId = target?.incidentId ?? null;

      const { mutationId } = beginOptimisticRead(reqUserId, {
        projectId: vars.projectId,
        itemProjectId,
        incidentId,
        notificationId: vars.notificationId,
        wasUnread,
      });

      if (wasUnread) {
        const isGlobalTarget = target ? target.projectId == null : vars.projectId == null;
        for (const [key, prev] of prevSummaries) {
          if (!prev) continue;
          const summaryScope = key[3]; // 'all' | number
          const inScope =
            summaryScope === 'all' ||
            isGlobalTarget ||
            summaryScope === itemProjectId;
          if (!inScope) continue;
          const matchesLatest = prev.latestUnreadAiAlert?.notificationId === vars.notificationId;
          queryClient.setQueryData<NotificationSummaryResponse>(key, {
            ...prev,
            unreadCount: Math.max(0, prev.unreadCount - 1),
            unreadAiCount:
              wasAi || matchesLatest ? Math.max(0, prev.unreadAiCount - 1) : prev.unreadAiCount,
            latestUnreadAiAlert: matchesLatest ? null : prev.latestUnreadAiAlert,
          });
        }
      }

      patchFeedCache(queryClient, notificationKeys.recents(reqUserId), (items) =>
        items.map((item) =>
          item.notificationId === vars.notificationId ? { ...item, read: true } : item,
        ),
      );

      return {
        reqUserId,
        startedAtSeq,
        mutationId,
        itemProjectId,
        incidentId,
        wasUnread,
        prevSummaries,
        prevRecents,
      };
    },
    onError: (err, vars, ctx) => {
      if (!ctx || ctx.reqUserId !== getActiveNotificationUser()) return;
      rollbackOptimisticMutation(ctx.reqUserId, ctx.mutationId);
      const revokedProjectId = isAuthorizationError(err) ? vars.projectId : undefined;
      if (isAuthorizationError(err)) {
        revokeProjectAccess(queryClient, ctx.reqUserId, vars.projectId, err);
      }
      restoreNonRevokedCaches(queryClient, ctx.prevSummaries, ctx.reqUserId, ctx.startedAtSeq, revokedProjectId);
      restoreNonRevokedCaches(queryClient, ctx.prevRecents, ctx.reqUserId, ctx.startedAtSeq, revokedProjectId);
    },
    onSuccess: (_updated, vars, ctx) => {
      const reqUserId = ctx?.reqUserId ?? userId;
      if (reqUserId !== getActiveNotificationUser()) return;
      commitOptimisticRead(reqUserId, ctx?.mutationId ?? 0, {
        projectId: vars.projectId,
        itemProjectId: ctx?.itemProjectId ?? vars.projectId,
        incidentId: ctx?.incidentId ?? null,
        notificationId: vars.notificationId,
        wasUnread: ctx?.wasUnread ?? true,
      });
      void queryClient.invalidateQueries({ queryKey: notificationKeys.summaries(reqUserId) });

      // Remove inactive unread-only caches so returning later shows exact server state,
      // and refresh active unread-only or incident-grouped feeds so group counts, newest
      // representative, and refilled items stay authoritative.
      queryClient.removeQueries({
        queryKey: notificationKeys.feeds(reqUserId),
        predicate: (q) => q.getObserversCount() === 0 && q.queryKey[5] === 'unread',
      });
      queryClient.removeQueries({
        queryKey: notificationKeys.groups(reqUserId),
        predicate: (q) => q.getObserversCount() === 0 && q.queryKey[6] === 'unread',
      });
      void queryClient.invalidateQueries({
        queryKey: notificationKeys.feeds(reqUserId),
        refetchType: 'active',
        predicate: (q) =>
          q.queryKey[5] === 'unread' || (ctx?.incidentId != null && q.queryKey[7] === 'grouped'),
      });
      if (ctx?.incidentId != null) {
        void queryClient.invalidateQueries({
          queryKey: notificationKeys.groups(reqUserId),
          refetchType: 'active',
          predicate: (q) => q.queryKey[4] === ctx.incidentId && q.queryKey[6] === 'unread',
        });
      }
    },
  });
}

export interface MarkAllReadVariables {
  projectId: number | null;
}

export function useMarkAllNotificationsReadMutation() {
  const queryClient = useQueryClient();
  const userId = useOptionalNotificationUserId();

  return useMutation({
    mutationFn: ({ projectId }: MarkAllReadVariables) =>
      projectId != null
        ? api.markAllNotificationsRead(projectId)
        : api.markAllNotificationsRead(),
    onMutate: async (vars) => {
      const reqUserId = userId;
      const startedAtSeq = getNotificationMutationSeq();
      await queryClient.cancelQueries({ queryKey: notificationKeys.user(reqUserId) });
      const prevSummaries = queryClient.getQueriesData<NotificationSummaryResponse>({
        queryKey: notificationKeys.summaries(reqUserId),
      });
      const prevRecents = queryClient.getQueriesData<NotificationFeedResponse>({
        queryKey: notificationKeys.recents(reqUserId),
      });

      const { mutationId } = beginOptimisticReadAll(reqUserId, vars.projectId);

      patchFeedCache(queryClient, notificationKeys.recents(reqUserId), (items) =>
        items.map((item) =>
          vars.projectId == null || item.projectId == null || item.projectId === vars.projectId
            ? { ...item, read: true }
            : item,
        ),
      );

      if (vars.projectId == null) {
        queryClient.setQueriesData<NotificationSummaryResponse>(
          { queryKey: notificationKeys.summaries(reqUserId) },
          (prev) =>
            prev
              ? { ...prev, unreadCount: 0, unreadAiCount: 0, latestUnreadAiAlert: null }
              : prev,
        );
      } else {
        queryClient.setQueryData<NotificationSummaryResponse>(
          notificationKeys.summary(reqUserId, vars.projectId),
          (prev) =>
            prev
              ? { ...prev, unreadCount: 0, unreadAiCount: 0, latestUnreadAiAlert: null }
              : prev,
        );
      }

      return { reqUserId, startedAtSeq, mutationId, prevSummaries, prevRecents };
    },
    onError: (err, vars, ctx) => {
      if (!ctx || ctx.reqUserId !== getActiveNotificationUser()) return;
      rollbackOptimisticMutation(ctx.reqUserId, ctx.mutationId);
      const revokedProjectId = isAuthorizationError(err) ? vars.projectId : undefined;
      if (isAuthorizationError(err)) {
        revokeProjectAccess(queryClient, ctx.reqUserId, vars.projectId, err);
      }
      restoreNonRevokedCaches(queryClient, ctx.prevSummaries, ctx.reqUserId, ctx.startedAtSeq, revokedProjectId);
      restoreNonRevokedCaches(queryClient, ctx.prevRecents, ctx.reqUserId, ctx.startedAtSeq, revokedProjectId);
    },
    onSuccess: (_res, vars, ctx) => {
      const reqUserId = ctx?.reqUserId ?? userId;
      if (reqUserId !== getActiveNotificationUser()) return;
      commitOptimisticReadAll(reqUserId, ctx?.mutationId ?? 0, vars.projectId);
      void queryClient.invalidateQueries({ queryKey: notificationKeys.summaries(reqUserId) });

      queryClient.removeQueries({
        queryKey: notificationKeys.feeds(reqUserId),
        predicate: (q) => q.getObserversCount() === 0 && q.queryKey[5] === 'unread',
      });
      queryClient.removeQueries({
        queryKey: notificationKeys.groups(reqUserId),
        predicate: (q) => q.getObserversCount() === 0 && q.queryKey[6] === 'unread',
      });
      void queryClient.invalidateQueries({
        queryKey: notificationKeys.feeds(reqUserId),
        refetchType: 'active',
        predicate: (q) => q.queryKey[5] === 'unread',
      });
      void queryClient.invalidateQueries({
        queryKey: notificationKeys.groups(reqUserId),
        refetchType: 'active',
        predicate: (q) => q.queryKey[6] === 'unread',
      });
    },
  });
}

export interface AnalyzeNotificationVariables {
  notificationId: number;
  projectId: number | null;
}

export function useAnalyzeNotificationMutation() {
  const queryClient = useQueryClient();
  const userId = useOptionalNotificationUserId();

  return useMutation({
    mutationFn: ({ notificationId }: AnalyzeNotificationVariables) =>
      api.analyzeNotification(notificationId),
    onError: (err, vars) => {
      if (userId === getActiveNotificationUser() && isAuthorizationError(err)) {
        revokeProjectAccess(queryClient, userId, vars.projectId, err);
      }
    },
    onSuccess: (updated, vars) => {
      const reqUserId = userId;
      if (reqUserId !== getActiveNotificationUser()) return;
      const existing = findCachedItem(queryClient, reqUserId, vars.notificationId);
      const merged = mergeAnalyzedItem(existing, updated, reqUserId);
      emitNotificationAnalyzed(reqUserId, vars.projectId, merged);

      const applyAnalysis = (items: NotificationItemDto[]) =>
        items.map((item) =>
          item.notificationId === vars.notificationId
            ? mergeAnalyzedItem(item, merged, reqUserId)
            : item,
        );
      patchFeedCache(queryClient, notificationKeys.feeds(reqUserId), applyAnalysis);
      patchFeedCache(queryClient, notificationKeys.recents(reqUserId), applyAnalysis);
      patchFeedCache(queryClient, notificationKeys.groups(reqUserId), applyAnalysis);
      queryClient.setQueriesData<NotificationSummaryResponse>(
        { queryKey: notificationKeys.summaries(reqUserId) },
        (prev) => {
          if (!prev) return prev;
          if (prev.latestUnreadAiAlert?.notificationId === vars.notificationId) {
            return {
              ...prev,
              latestUnreadAiAlert: mergeAnalyzedItem(prev.latestUnreadAiAlert, merged, reqUserId),
            };
          }
          return prev;
        },
      );
      void queryClient.invalidateQueries({ queryKey: notificationKeys.summaries(reqUserId) });
    },
  });
}
