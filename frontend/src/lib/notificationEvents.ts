import type {
  NotificationItem,
  NotificationItemDto,
  NotificationSummaryResponse,
} from '../services/api';

/**
 * Lightweight client-side synchronization bus and monotonic mutation-sequence guard
 * for notification read state, optimistic mutation rollback, project revocation,
 * AI reanalysis, and summary/feed reconciliation across NotificationCenter,
 * SidebarLayout, GithubActivity, and LiveOperations.
 *
 * Partial paginated feeds must never be broadcast as complete inbox snapshots.
 */
export type NotificationSyncEvent =
  | {
      type: 'snapshot';
      userId: number | null;
      projectId: number | null;
      items: NotificationItem[];
    }
  | {
      type: 'read';
      userId: number | null;
      projectId: number | null;
      itemProjectId: number | null;
      incidentId: number | null;
      notificationId: number;
      wasUnread: boolean;
      seq: number;
    }
  | {
      type: 'read-all';
      userId: number | null;
      projectId: number | null;
      seq: number;
    }
  | {
      type: 'optimistic-changed';
      userId: number | null;
      mutationId: number;
    }
  | {
      type: 'optimistic-rollback';
      userId: number | null;
      mutationId: number;
    }
  | {
      type: 'analyzed';
      userId: number | null;
      projectId: number | null;
      item: NotificationItem;
      seq: number;
    }
  | {
      type: 'access-revoked';
      userId: number | null;
      projectId: number | null;
      seq: number;
      error: unknown;
    }
  | {
      type: 'user-changed';
      userId: number | null;
    };

type Listener = (event: NotificationSyncEvent) => void;

interface ReadMeta {
  seq: number;
  itemProjectId: number | null;
  incidentId: number | null;
  wasUnread: boolean;
}

interface PendingReadMutation {
  id: number;
  type: 'read';
  projectId: number | null;
  itemProjectId: number | null;
  incidentId: number | null;
  notificationId: number;
  wasUnread: boolean;
  seq: number;
}

interface PendingReadAllMutation {
  id: number;
  type: 'read-all';
  projectId: number | null;
  seq: number;
}

type PendingMutation = PendingReadMutation | PendingReadAllMutation;

interface UserMutationState {
  readSeqById: Map<number, number>;
  readMetaById: Map<number, ReadMeta>;
  markAllSeqByScope: Map<number | 'ALL', number>;
  globalReadAllSeq: number;
  analyzedById: Map<number, { seq: number; item: NotificationItem }>;
  pendingMutations: Map<number, PendingMutation>;
  revokedSeqByProject: Map<number | 'ALL', number>;
  revokedErrorByProject: Map<number | 'ALL', unknown>;
}

const listeners = new Set<Listener>();
let activeUserId: number | null = null;
let mutationSeq = 0;
let optimisticIdCounter = 0;
let userState: UserMutationState = createEmptyState();

function createEmptyState(): UserMutationState {
  return {
    readSeqById: new Map(),
    readMetaById: new Map(),
    markAllSeqByScope: new Map(),
    globalReadAllSeq: 0,
    analyzedById: new Map(),
    pendingMutations: new Map(),
    revokedSeqByProject: new Map(),
    revokedErrorByProject: new Map(),
  };
}

function emit(event: NotificationSyncEvent): void {
  listeners.forEach((listener) => listener(event));
}

function scopeMapKey(projectId: number | null): number | 'ALL' {
  return projectId == null ? 'ALL' : projectId;
}

function parseFractionNanos(iso: string): string {
  const dot = iso.indexOf('.');
  if (dot === -1) return '000000000';
  let end = dot + 1;
  while (end < iso.length && iso[end] >= '0' && iso[end] <= '9') end += 1;
  return iso.slice(dot + 1, end).padEnd(9, '0').slice(0, 9);
}

/**
 * Deterministic keyset comparator matching PostgreSQL (created_at DESC, notification_id DESC),
 * including sub-millisecond microsecond fractional precision when timestamps share the same ms.
 */
export function compareNotificationKeyDesc(
  a: Pick<NotificationItem, 'createdAt' | 'notificationId'>,
  b: Pick<NotificationItem, 'createdAt' | 'notificationId'>,
): number {
  const aMs = Date.parse(a.createdAt);
  const bMs = Date.parse(b.createdAt);
  if (!Number.isNaN(aMs) && !Number.isNaN(bMs) && aMs !== bMs) {
    return bMs - aMs;
  }
  if (!Number.isNaN(aMs) && !Number.isNaN(bMs) && a.createdAt !== b.createdAt) {
    const aFrac = parseFractionNanos(a.createdAt);
    const bFrac = parseFractionNanos(b.createdAt);
    if (aFrac !== bFrac) {
      return bFrac.localeCompare(aFrac);
    }
  }
  return b.notificationId - a.notificationId;
}

export function getNotificationErrorStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

export function isAuthorizationError(error: unknown): boolean {
  const status = getNotificationErrorStatus(error);
  return status === 401 || status === 403;
}

export function ensureNotificationSyncUser(userId: number | null): void {
  if (activeUserId !== userId) {
    activeUserId = userId;
    userState = createEmptyState();
  }
}

export function getActiveNotificationUser(): number | null {
  return activeUserId;
}

export function getNotificationMutationSeq(): number {
  return mutationSeq;
}

export function resetNotificationSyncState(): void {
  activeUserId = null;
  mutationSeq = 0;
  optimisticIdCounter = 0;
  userState = createEmptyState();
}

export function subscribeNotificationSync(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isProjectRevokedSince(
  projectId: number | null,
  sinceSeq: number,
  userId: number | null,
): boolean {
  if (userId !== activeUserId) return false;
  const revokedSeq = userState.revokedSeqByProject.get(scopeMapKey(projectId)) ?? 0;
  return revokedSeq > sinceSeq;
}

export function getRevokedProjectError(
  projectId: number | null,
  userId: number | null,
): unknown {
  if (userId !== activeUserId) return undefined;
  return userState.revokedErrorByProject.get(scopeMapKey(projectId));
}

export function emitProjectAccessRevoked(
  userId: number | null,
  projectId: number | null,
  error: unknown,
): number {
  const seq = ++mutationSeq;
  if (userId === activeUserId) {
    const key = scopeMapKey(projectId);
    userState.revokedSeqByProject.set(key, seq);
    userState.revokedErrorByProject.set(key, error);
    // Drop pending optimistic mutations for the revoked scope so nothing tries to revive it.
    for (const [id, pending] of userState.pendingMutations.entries()) {
      if (
        (projectId == null && pending.projectId == null) ||
        (projectId != null && pending.projectId === projectId)
      ) {
        userState.pendingMutations.delete(id);
      }
    }
    emit({ type: 'access-revoked', userId, projectId, seq, error });
  }
  return seq;
}

function getEffectiveReadAllSeqForItem(item: NotificationItem): number {
  let maxSeq = userState.markAllSeqByScope.get('ALL') ?? 0;
  maxSeq = Math.max(
    maxSeq,
    item.projectId != null
      ? (userState.markAllSeqByScope.get(item.projectId) ?? 0)
      : userState.globalReadAllSeq,
  );
  for (const pending of userState.pendingMutations.values()) {
    if (pending.type !== 'read-all') continue;
    if (
      pending.projectId == null ||
      item.projectId == null ||
      item.projectId === pending.projectId
    ) {
      maxSeq = Math.max(maxSeq, pending.seq);
    }
  }
  return maxSeq;
}

function getEffectiveReadAllSeqForScope(projectId: number | null): number {
  let maxSeq = userState.markAllSeqByScope.get('ALL') ?? 0;
  if (projectId != null) {
    maxSeq = Math.max(maxSeq, userState.markAllSeqByScope.get(projectId) ?? 0);
  }
  for (const pending of userState.pendingMutations.values()) {
    if (pending.type !== 'read-all') continue;
    if (pending.projectId == null || (projectId != null && pending.projectId === projectId)) {
      maxSeq = Math.max(maxSeq, pending.seq);
    }
  }
  return maxSeq;
}

function getEffectiveSingleReadSeq(notificationId: number): number {
  let maxSeq = userState.readSeqById.get(notificationId) ?? 0;
  for (const pending of userState.pendingMutations.values()) {
    if (pending.type === 'read' && pending.notificationId === notificationId) {
      maxSeq = Math.max(maxSeq, pending.seq);
    }
  }
  return maxSeq;
}

function countUnreadReadsForGroupSince(
  projectId: number,
  incidentId: number,
  sinceSeq: number,
): { count: number; readIds: Set<number> } {
  const readIds = new Set<number>();
  for (const [notificationId, meta] of userState.readMetaById.entries()) {
    if (
      meta.wasUnread &&
      meta.seq > sinceSeq &&
      meta.itemProjectId === projectId &&
      meta.incidentId === incidentId
    ) {
      readIds.add(notificationId);
    }
  }
  for (const pending of userState.pendingMutations.values()) {
    if (
      pending.type === 'read' &&
      pending.wasUnread &&
      pending.seq > sinceSeq &&
      pending.itemProjectId === projectId &&
      pending.incidentId === incidentId
    ) {
      readIds.add(pending.notificationId);
    }
  }
  return { count: readIds.size, readIds };
}

export function isScopeMarkedReadAllSince(projectId: number | null, sinceSeq: number): boolean {
  return getEffectiveReadAllSeqForScope(projectId) > sinceSeq;
}

export function isItemMarkedReadSince(item: NotificationItem, sinceSeq: number): boolean {
  return (
    Math.max(
      getEffectiveSingleReadSeq(item.notificationId),
      getEffectiveReadAllSeqForItem(item),
    ) > sinceSeq
  );
}

export function isNotificationIdMarkedRead(notificationId: number, userId: number | null): boolean {
  return userId === activeUserId && getEffectiveSingleReadSeq(notificationId) > 0;
}

export function beginOptimisticRead(
  userId: number | null,
  params: {
    projectId: number | null;
    itemProjectId: number | null;
    incidentId: number | null;
    notificationId: number;
    wasUnread: boolean;
  },
): { mutationId: number; seq: number } {
  const mutationId = ++optimisticIdCounter;
  const seq = ++mutationSeq;
  if (userId === activeUserId) {
    userState.pendingMutations.set(mutationId, {
      id: mutationId,
      type: 'read',
      projectId: params.projectId,
      itemProjectId: params.itemProjectId,
      incidentId: params.incidentId,
      notificationId: params.notificationId,
      wasUnread: params.wasUnread,
      seq,
    });
    emit({ type: 'optimistic-changed', userId, mutationId });
  }
  return { mutationId, seq };
}

export function commitOptimisticRead(
  userId: number | null,
  mutationId: number,
  params: {
    projectId: number | null;
    itemProjectId: number | null;
    incidentId: number | null;
    notificationId: number;
    wasUnread: boolean;
  },
): number {
  let seq: number;
  if (userId === activeUserId) {
    const pending = userState.pendingMutations.get(mutationId);
    seq = pending?.seq ?? ++mutationSeq;
    userState.pendingMutations.delete(mutationId);
    userState.readSeqById.set(params.notificationId, seq);
    userState.readMetaById.set(params.notificationId, {
      seq,
      itemProjectId: params.itemProjectId,
      incidentId: params.incidentId,
      wasUnread: params.wasUnread,
    });
    emit({
      type: 'read',
      userId,
      projectId: params.projectId,
      itemProjectId: params.itemProjectId,
      incidentId: params.incidentId,
      notificationId: params.notificationId,
      wasUnread: params.wasUnread,
      seq,
    });
  } else {
    seq = ++mutationSeq;
  }
  return seq;
}

export function beginOptimisticReadAll(
  userId: number | null,
  projectId: number | null,
): { mutationId: number; seq: number } {
  const mutationId = ++optimisticIdCounter;
  const seq = ++mutationSeq;
  if (userId === activeUserId) {
    userState.pendingMutations.set(mutationId, {
      id: mutationId,
      type: 'read-all',
      projectId,
      seq,
    });
    emit({ type: 'optimistic-changed', userId, mutationId });
  }
  return { mutationId, seq };
}

export function commitOptimisticReadAll(
  userId: number | null,
  mutationId: number,
  projectId: number | null,
): number {
  let seq: number;
  if (userId === activeUserId) {
    const pending = userState.pendingMutations.get(mutationId);
    seq = pending?.seq ?? ++mutationSeq;
    userState.pendingMutations.delete(mutationId);
    userState.markAllSeqByScope.set(scopeMapKey(projectId), seq);
    userState.globalReadAllSeq = Math.max(userState.globalReadAllSeq, seq);
    emit({ type: 'read-all', userId, projectId, seq });
  } else {
    seq = ++mutationSeq;
  }
  return seq;
}

export function rollbackOptimisticMutation(
  userId: number | null,
  mutationId: number,
): void {
  if (userId === activeUserId && userState.pendingMutations.delete(mutationId)) {
    emit({ type: 'optimistic-rollback', userId, mutationId });
  }
}

export function reconcileNotifications<T extends NotificationItem>(
  items: T[],
  startedAtSeq: number,
  userId: number | null,
  options?: { unreadOnly?: boolean; groupByIncident?: boolean },
): T[] {
  if (userId !== activeUserId) {
    return items;
  }
  const unreadOnly = Boolean(options?.unreadOnly);
  const groupByIncident = Boolean(options?.groupByIncident);
  const result: T[] = [];

  for (const item of items) {
    let next: T & Partial<Pick<NotificationItemDto, 'groupCount' | 'groupHasUnread'>> = item;
    const analyzed = userState.analyzedById.get(item.notificationId);
    if (analyzed && analyzed.seq > startedAtSeq) {
      next = {
        ...next,
        title: analyzed.item.title,
        sourceType: analyzed.item.sourceType,
        aiExplanation: analyzed.item.aiExplanation,
        aiRemediation: analyzed.item.aiRemediation,
        read: next.read || analyzed.item.read,
      };
    }

    const scopeReadAll = getEffectiveReadAllSeqForItem(item) > startedAtSeq;
    const singleRead = getEffectiveSingleReadSeq(item.notificationId) > startedAtSeq;

    if (scopeReadAll) {
      next = {
        ...next,
        read: true,
        ...(next.groupHasUnread !== undefined ? { groupHasUnread: false } : {}),
        ...(groupByIncident && unreadOnly && next.groupCount !== undefined ? { groupCount: 0 } : {}),
      };
    } else if (groupByIncident && item.projectId != null && item.incidentId != null) {
      const { count: groupReadDelta } = countUnreadReadsForGroupSince(
        item.projectId,
        item.incidentId,
        startedAtSeq,
      );
      const baseGroupCount = next.groupCount ?? 1;
      if (unreadOnly) {
        const effectiveCount = Math.max(0, baseGroupCount - groupReadDelta);
        next = {
          ...next,
          ...(singleRead ? { read: true } : {}),
          groupCount: effectiveCount,
          groupHasUnread: effectiveCount > 0,
        };
      } else if (singleRead) {
        const allKnownRead = baseGroupCount - groupReadDelta <= 0;
        next = {
          ...next,
          read: true,
          ...(next.groupHasUnread !== undefined
            ? { groupHasUnread: allKnownRead ? false : baseGroupCount <= 1 ? false : next.groupHasUnread }
            : {}),
        };
      } else if (groupReadDelta > 0 && baseGroupCount - groupReadDelta <= 0 && next.groupHasUnread !== undefined) {
        next = {
          ...next,
          groupHasUnread: false,
        };
      }
    } else if (singleRead) {
      const groupCount = next.groupCount ?? 1;
      next = {
        ...next,
        read: true,
        ...(next.groupHasUnread !== undefined
          ? { groupHasUnread: groupCount <= 1 ? false : next.groupHasUnread }
          : {}),
      };
    }

    if (unreadOnly) {
      const stillVisible = groupByIncident
        ? next.groupHasUnread !== undefined
          ? next.groupHasUnread && (next.groupCount ?? 1) > 0
          : !next.read
        : !next.read;
      if (!stillVisible) continue;
    }

    result.push(next as T);
  }

  return result;
}

export function reconcileSummary(
  summary: NotificationSummaryResponse,
  startedAtSeq: number,
  userId: number | null,
  projectId: number | null,
): NotificationSummaryResponse {
  if (userId !== activeUserId) {
    return summary;
  }
  if (isScopeMarkedReadAllSince(projectId, startedAtSeq)) {
    return {
      ...summary,
      unreadCount: 0,
      unreadAiCount: 0,
      latestUnreadAiAlert: null,
    };
  }
  let next = summary;
  const latest = summary.latestUnreadAiAlert;
  if (latest) {
    const analyzed = userState.analyzedById.get(latest.notificationId);
    if (analyzed && analyzed.seq > startedAtSeq) {
      next = {
        ...next,
        latestUnreadAiAlert: {
          ...latest,
          title: analyzed.item.title,
          sourceType: analyzed.item.sourceType,
          aiExplanation: analyzed.item.aiExplanation,
          aiRemediation: analyzed.item.aiRemediation,
          read: latest.read || analyzed.item.read,
        },
      };
    }
    if (isItemMarkedReadSince(latest, startedAtSeq)) {
      next = {
        ...next,
        unreadCount: Math.max(0, next.unreadCount - 1),
        unreadAiCount: Math.max(0, next.unreadAiCount - 1),
        latestUnreadAiAlert: null,
      };
    }
  }
  return next;
}

export function mergeAnalyzedItem<T extends NotificationItem>(
  existing: T | undefined,
  updated: NotificationItem,
  userId: number | null,
): T {
  const knownRead =
    userId === activeUserId && getEffectiveSingleReadSeq(updated.notificationId) > 0;
  return {
    ...(existing ?? ({} as T)),
    ...updated,
    read: Boolean(updated.read || existing?.read || knownRead),
  } as T;
}

export function emitNotificationsSnapshot(
  userId: number | null,
  projectId: number | null,
  items: NotificationItem[],
): void {
  if (userId !== activeUserId) return;
  emit({ type: 'snapshot', userId, projectId, items });
}

export function emitNotificationRead(
  userId: number | null,
  projectId: number | null,
  notificationId: number,
  meta?: { itemProjectId?: number | null; incidentId?: number | null; wasUnread?: boolean },
): number {
  const seq = ++mutationSeq;
  if (userId === activeUserId) {
    const itemProjectId = meta?.itemProjectId ?? projectId;
    const incidentId = meta?.incidentId ?? null;
    const wasUnread = meta?.wasUnread ?? true;
    userState.readSeqById.set(notificationId, seq);
    userState.readMetaById.set(notificationId, { seq, itemProjectId, incidentId, wasUnread });
    emit({ type: 'read', userId, projectId, itemProjectId, incidentId, notificationId, wasUnread, seq });
  }
  return seq;
}

export function emitAllNotificationsRead(
  userId: number | null,
  projectId: number | null,
): number {
  const seq = ++mutationSeq;
  if (userId === activeUserId) {
    userState.markAllSeqByScope.set(scopeMapKey(projectId), seq);
    userState.globalReadAllSeq = Math.max(userState.globalReadAllSeq, seq);
    emit({ type: 'read-all', userId, projectId, seq });
  }
  return seq;
}

export function emitNotificationAnalyzed(
  userId: number | null,
  projectId: number | null,
  item: NotificationItem,
): number {
  const seq = ++mutationSeq;
  if (userId === activeUserId) {
    const prevRead = getEffectiveSingleReadSeq(item.notificationId) > 0;
    const merged: NotificationItem = prevRead ? { ...item, read: true } : item;
    userState.analyzedById.set(item.notificationId, { seq, item: merged });
    if (merged.read) {
      userState.readSeqById.set(item.notificationId, seq);
    }
    emit({ type: 'analyzed', userId, projectId, item: merged, seq });
  }
  return seq;
}

export function emitNotificationUserChanged(userId: number | null): void {
  ensureNotificationSyncUser(userId);
  emit({ type: 'user-changed', userId });
}

export function applyNotificationSyncEvent<T extends NotificationItem>(
  current: T[],
  event: NotificationSyncEvent,
  userId: number | null,
  projectId: number | null,
  options?: { unreadOnly?: boolean; groupByIncident?: boolean },
): T[] | null {
  if (
    event.type === 'user-changed' ||
    event.type === 'optimistic-changed' ||
    event.type === 'optimistic-rollback' ||
    event.type === 'access-revoked'
  ) {
    return null;
  }
  if (event.userId !== userId) return null;
  const unreadOnly = Boolean(options?.unreadOnly);
  const groupByIncident = Boolean(options?.groupByIncident);

  switch (event.type) {
    case 'snapshot':
      if (event.projectId !== projectId) return null;
      return event.items as T[];
    case 'read': {
      const mapped: T[] = [];
      for (const n of current) {
        const dto = n as T & Partial<Pick<NotificationItemDto, 'groupCount' | 'groupHasUnread'>>;
        const sameId = n.notificationId === event.notificationId;
        const sameGroup =
          groupByIncident &&
          event.incidentId != null &&
          event.itemProjectId != null &&
          n.incidentId === event.incidentId &&
          n.projectId === event.itemProjectId;
        if (!sameId && !sameGroup) {
          mapped.push(n);
          continue;
        }
        let next = dto;
        if (sameId) {
          next = {
            ...next,
            read: true,
            ...(next.groupHasUnread !== undefined && (next.groupCount ?? 1) <= 1
              ? { groupHasUnread: false }
              : {}),
          };
        }
        if (sameGroup && event.wasUnread) {
          if (unreadOnly) {
            const nextCount = Math.max(0, (next.groupCount ?? 1) - 1);
            next = { ...next, groupCount: nextCount, groupHasUnread: nextCount > 0 };
          } else if ((next.groupCount ?? 1) <= 1 && next.groupHasUnread !== undefined) {
            next = { ...next, groupHasUnread: false };
          }
        }
        if (unreadOnly) {
          const keep = groupByIncident
            ? next.groupHasUnread !== undefined
              ? next.groupHasUnread && (next.groupCount ?? 1) > 0
              : !next.read
            : !next.read;
          if (!keep) continue;
        }
        mapped.push(next as T);
      }
      return mapped;
    }
    case 'read-all': {
      const mapped: T[] = [];
      for (const n of current) {
        const inScope =
          event.projectId == null || n.projectId == null || n.projectId === event.projectId;
        if (!inScope) {
          mapped.push(n);
          continue;
        }
        if (unreadOnly) continue;
        const dto = n as T & Partial<Pick<NotificationItemDto, 'groupHasUnread'>>;
        mapped.push({
          ...n,
          read: true,
          ...(dto.groupHasUnread !== undefined ? { groupHasUnread: false } : {}),
        });
      }
      return mapped;
    }
    case 'analyzed':
      if (event.projectId !== null && projectId !== null && event.projectId !== projectId) {
        return null;
      }
      return current.map((n) =>
        n.notificationId === event.item.notificationId
          ? mergeAnalyzedItem(n, event.item, userId)
          : n,
      );
  }
}
