# Notification Backend Performance & Pagination Report (Task 2A)

## 1. Original Bottlenecks (V37 Baseline)

On a deterministic disposable PostgreSQL 15 dataset of **12,000 mixed notifications** (6,000 broadcasts across 5 projects + 1,200 global platform broadcasts + 6,000 private notices across 5 users including `owner`, `otherOwner`, `noProjectUser`, `ADMIN`, and `DEVOPS`, with intentional 6-way timestamp ties, 2 multi-page incidents, historical `is_read = TRUE` broadcasts, and `owner` read receipts on ~35% of visible broadcasts):

1. **Java-side project filtering after unbounded load**: `NotificationService.visibleNotifications` loaded every row matching `user_id = :id OR user_id IS NULL` (8,400 of 12,000 rows for `owner`) and discarded unauthorized project rows in Java.
2. **Oversized payloads and repeated polling**: Returning full `NotificationEntity` graphs (including serialized `User` and `Deployment` associations) produced **3.06 MiB** per workspace poll and **1.21 MiB** per Alpha-scoped poll. `LiveOperations` only renders 10 items every 5 seconds.
3. **Full-table scans + quicksort for newest-first order**: `EXPLAIN (ANALYZE, BUFFERS)` showed `Parallel Seq Scan on notifications` (1,210 shared buffers) plus `Sort` on `created_at DESC` (2,956 kB memory) because V36 indexes lacked the `notification_id DESC` tie-breaker and no index covered global `created_at DESC, notification_id DESC`.
4. **Java-side `markAllAsRead` materialization**: `markAllAsRead` loaded the entire visible history into Java heap, partitioned IDs into batches of 1,000, and executed multiple `UPDATE` / `INSERT` round trips.

## 2. New & Preserved Endpoint Contracts

All endpoints live under both `/api/v1/notifications` and `/api/notifications` and require authentication. Invalid `projectId`, `incidentId`, `limit`, `cursor`, or `tool` values return HTTP `400 Bad Request` without falling back to all projects. Unauthorized or missing projects return HTTP `403` / `404` before querying `notifications`.

### `GET /api/v1/notifications/feed`
Keyset-paginated feed ordered deterministically by `(created_at DESC, notification_id DESC)`.

Query parameters:
- `projectId` (optional positive integer): selected project + authorized global (`project_id IS NULL`) notices. Omit for workspace mode (all authorized notices).
- `cursor` (optional Base64URL string): opaque token from a previous `nextCursor`. Blank/malformed/wrong-mode cursors return `400`.
- `limit` (optional integer, default `25`, min `1`, max `100`): use `limit=10` for Live Operations.
- `unreadOnly` (optional boolean, default `false`).
- `tool` (optional string): `all`, `cicd`, `kubernetes`, `docker`, `blackbox`, `logs`, `deployments`, `metrics`.
- `search` (optional string, max `200` chars): case-insensitive literal substring match (`%`, `_`, `\` escaped) across `title`, `message`, `source_type`, `ai_explanation`, and `ai_remediation` over the complete authorized scope.
- `groupByIncident` (optional boolean, default `false`): when `true`, groups by `(project_id, incident_id)` over the complete authorized filtered dataset before keyset slicing so incidents spanning multiple pages never duplicate and always carry full-scope `groupCount` and `groupHasUnread`.

Example request:
```http
GET /api/v1/notifications/feed?projectId=1&limit=25&unreadOnly=false&tool=all&groupByIncident=true
```

Example response:
```json
{
  "items": [
    {
      "notificationId": 144,
      "projectId": 1,
      "incidentId": 500,
      "pipelineRunId": null,
      "title": "Alert #144 on service-0",
      "message": "Operational signal #144 exceeded threshold...",
      "sourceType": "GITHUB_ACTIONS",
      "type": "PIPELINE_AI_DIAGNOSIS",
      "tool": "cicd",
      "aiExplanation": "Automated root-cause analysis...",
      "aiRemediation": "1. Inspect recent deployment diff...",
      "read": false,
      "createdAt": "2026-12-28T11:36:00",
      "groupCount": 45,
      "groupHasUnread": true,
      "groupLatestCreatedAt": "2026-12-28T11:36:00"
    }
  ],
  "nextCursor": "djF8Z3wyMDI2LTEyLTI4VDExOjM2OjAwfDE0NA",
  "hasMore": true
}
```

### `GET /api/v1/notifications/summary`
Lightweight full-scope summary for sidebar badges, AI alert banners, and tab totals (independent of pagination).

Query parameter: `projectId` (optional positive integer).

Example response:
```json
{
  "totalCount": 6014,
  "unreadCount": 3609,
  "unreadAiCount": 401,
  "latestUnreadAiAlert": {
    "notificationId": 12000,
    "projectId": 1,
    "incidentId": null,
    "pipelineRunId": null,
    "title": "Alert #12000 on service-0",
    "message": "Operational signal #12000 exceeded threshold...",
    "sourceType": "GITHUB_ACTIONS",
    "type": "PIPELINE_AI_DIAGNOSIS",
    "tool": "cicd",
    "aiExplanation": "Automated root-cause analysis...",
    "aiRemediation": "1. Inspect recent deployment diff...",
    "read": false,
    "createdAt": "2026-12-28T12:00:00",
    "groupCount": 1,
    "groupHasUnread": true,
    "groupLatestCreatedAt": "2026-12-28T12:00:00"
  },
  "toolCounts": {
    "cicd": 1604,
    "kubernetes": 401,
    "docker": 401,
    "blackbox": 401,
    "logs": 802,
    "deployments": 401,
    "metrics": 2004
  }
}
```

### `GET /api/v1/notifications/groups/{projectId}/{incidentId}`
Authorized keyset-paginated detail endpoint for inspecting all notifications belonging to a single `(projectId, incidentId)` group (including incidents spanning multiple feed pages). Supports `cursor`, `limit` (default `25`, max `100`), `unreadOnly`, `tool`, and `search`. Returns `NotificationFeedResponse` with `groupByIncident=false` semantics.

### Preserved Legacy Endpoints
- `GET /api/v1/notifications` (optional `projectId`): returns `List<NotificationResponse>` with identical JSON shape (`"read"`, no `"isRead"`, same `@JsonIgnoreProperties`). Internally moved to database-level visibility filtering with `LEFT JOIN FETCH n.user LEFT JOIN FETCH n.deployment` to avoid loading unauthorized rows or lazy proxy N+1s.
- `PUT /api/v1/notifications/{id}/read`: unchanged (Task 1A per-user read receipts).
- `POST /api/v1/notifications/{id}/analyze`: unchanged (updates only AI columns, preserves concurrent read state).
- `PUT /api/v1/notifications/read-all` (optional `projectId`): unchanged contract, now executed via a single atomic PostgreSQL data-modifying CTE (`WITH updated_private AS (...), inserted_broadcasts AS (...) SELECT ...`) with H2 two-statement fallback. Both private updates and broadcast receipt inserts share one exact PostgreSQL MVCC snapshot under `READ COMMITTED`, eliminating both `MAX(notification_id)` sequence-gap races and `40001` serialization failures.

## 3. Database Query Strategy

- **SQL-level authorization**: Every query restricts recipients to `(n.user_id = :userId OR n.user_id IS NULL)`. Project scope enforces:
  - Explicit `projectId`: authorized via `projectScope.require(projectId, user)` first, then `(n.project_id IS NULL OR n.project_id = :projectId)`.
  - Workspace mode (`ADMIN`/`DEVOPS`): no project predicate (all projects + global + own private notices).
  - Workspace mode (non-privileged): `(n.project_id IS NULL OR n.project_id IN (SELECT p.id FROM projects p WHERE p.owner_id = :userId))`. Users with zero projects receive only global broadcasts and their own private notices.
- **Per-user read state**: `LEFT JOIN notification_read_receipts r ON r.notification_id = n.notification_id AND r.user_id = :userId`. Private notices read `n.is_read`; broadcasts read `r.notification_id IS NOT NULL` (historical `user_id IS NULL AND is_read = TRUE` rows remain untouched and appear unread until the viewer creates a receipt).
- **Exact frontend parity**: `NotificationQueryRepository.TOOL_CLASSIFICATION_SQL` and `IS_AI_ALERT_SQL` mirror `frontend/src/lib/notificationRouting.ts` (`classifyTool` and `isAiAlertNotification`) exactly, including recognized `sourceType` precedence and legacy keyword inference.
- **Lightweight projections**: `NotificationQueryRepository` uses `NamedParameterJdbcTemplate` directly into `NotificationItemDto`, skipping Hibernate entity tracking, `User`/`Deployment` joins, and L1 cache overhead.
- **Opaque keyset cursor**: Base64URL (no padding) of `v1|{i|g}|{ISO_LOCAL_DATE_TIME}|{notificationId}`. Mode flag (`i` vs `g`) rejects cross-mode cursor reuse. Microsecond precision matches PostgreSQL `TIMESTAMP WITHOUT TIME ZONE`. Fetches `limit + 1` rows to determine `hasMore` without a separate `COUNT(*)`.
- **Atomic MVCC `markAllAsRead`**: On PostgreSQL, `NotificationQueryRepository.markAllAsRead` executes one data-modifying CTE combining the private unread `UPDATE` and broadcast `INSERT ... SELECT ... WHERE NOT EXISTS ... ON CONFLICT DO NOTHING` under a single `READ COMMITTED` MVCC snapshot. Late-committing lower-ID transactions remain unread, existing `read_at` timestamps remain unchanged, and zero rows are materialized in Java heap. `NotificationService.markAllAsRead` flushes/clears the JPA `EntityManager` around the native operation so Hibernate's L1 cache stays consistent. (Non-PostgreSQL test databases such as H2 fall back to the equivalent two-statement sequence.)

## 4. Index Justification (`V38__notification_feed_indexes.sql`)

No historical migrations were edited, and sequential scans were never disabled. Measurements used PostgreSQL 15 default planner settings on 12,000 rows after `ANALYZE`.

Existing indexes:
- `V25`: `idx_notifications_incident (incident_id)` — lacks `project_id` and sort order.
- `V36`: `idx_notifications_user_created (user_id, created_at DESC)` and `idx_notifications_project_created (project_id, created_at DESC)` — lack `notification_id DESC` tie-breaker.
- `V37`: `notification_read_receipts` PK `(notification_id, user_id)` and `idx_notification_read_receipts_user (user_id, notification_id)`.

Added in [V38__notification_feed_indexes.sql](file:///home/jestin/Projects/OpsPilot/backend/shared-lib/src/main/resources/db/migration/V38__notification_feed_indexes.sql) (migration executed in **23 ms** on 12,000 rows):
1. `idx_notifications_created_id ON notifications (created_at DESC, notification_id DESC)` — enables ordered backward index scans with early `LIMIT` exit and `Nested Loop` PK probes into `notification_read_receipts`.
2. `idx_notifications_project_incident_created_id ON notifications (project_id, incident_id, created_at DESC, notification_id DESC) WHERE project_id IS NOT NULL AND incident_id IS NOT NULL` — partial index covering only incident-linked rows so group detail fetches avoid `BitmapAnd` across two indexes.

### `EXPLAIN (ANALYZE, BUFFERS)` Impact (12,000 rows, default planner)

| Query | V37 (No V38 Indexes) | V38 (Clean Vacuumed) | Reduction |
| --- | --- | --- | --- |
| `feed_10_workspace_owner` | `10.536 ms` · `1,348` buffers (Seq Scan + Sort) | **`0.261 ms` · `76` buffers** (Index Scan + Nested Loop PK) | **40.4× faster · 17.7× fewer buffers** |
| `feed_25_project_alpha_owner` | `4.595 ms` · `894` buffers (BitmapOr + Sort) | **`0.569 ms` · `282` buffers** (Index Scan + Nested Loop PK) | **8.1× faster · 3.2× fewer buffers** |
| `summary_latest_ai_workspace_owner` | `5.193 ms` · `1,348` buffers (Seq Scan + Sort) | **`0.214 ms` · `6` buffers** (Index Scan + `LIMIT 1`) | **24.3× faster · 224.7× fewer buffers** |
| `group_detail_alpha_500` | `0.588 ms` · `133` buffers (`BitmapAnd` of 2 indexes) | **`0.402 ms` · `137` buffers** (1 partial index scan) | **1.5× faster DB** |
| `feed_25_search_deep_owner` | `17.249 ms` · `1,214` buffers (Seq Scan `LIKE '%needle%'`) | `17.942 ms` · `1,294` buffers (BitmapOr + Filter) | Unchanged (substring scan) |
| `summary_aggregate_workspace_owner` | `15.460 ms` · `1,348` buffers (full-scope `GROUP BY`) | `18.469 ms` · `3,068` buffers* (Parallel Seq Scan) | Full-scope scan (expected) |

*\*Note: `summary_aggregate_workspace_owner` and `feed_25_grouped_workspace_owner` reflected residual dead-tuple/index pages from earlier rolled-back `markAllAsRead` benchmark loops inside the same disposable container.*

## 5. End-to-End Before/After Measurements (12,000 rows, PostgreSQL 15)

Each measurement performed 5 warm-up calls followed by 20 timed iterations including JSON serialization with Jackson `ObjectMapper`. Query counts report total Hibernate + `NamedParameterJdbcTemplate` SQL statements executed per call.

| Operation | Baseline (V37 Legacy) | V37 (New Queries, No V38) | V38 (Clean Vacuumed) | Payload Change vs Baseline |
| --- | --- | --- | --- | --- |
| `legacy_getUserNotifications_workspace_owner` | `6–7` q · `6,014` rows · `3,205,742 B` · p50 `244.13 ms` / p95 `268.95 ms` | `6` q · `6,014` rows · `3,205,742 B` · p50 `211.02 ms` / p95 `228.39 ms` | `6` q · `6,014` rows · `3,205,742 B` · p50 `204.34 ms` / p95 `227.37 ms` | Preserved legacy contract |
| `legacy_getUserNotifications_project_alpha_owner` | `4` q · `2,018` rows · `1,265,772 B` · p50 `167.15 ms` / p95 `178.03 ms` | `4` q · `2,018` rows · `1,265,772 B` · p50 `65.93 ms` / p95 `76.48 ms` | `4` q · `2,018` rows · `1,265,772 B` · p50 `64.24 ms` / p95 `88.03 ms` | **2.6× faster** (DB-filtered) |
| `legacy_getUserNotifications_workspace_admin` | `8` q · `6,600` rows · `3,254,282 B` · p50 `233.05 ms` / p95 `248.72 ms` | `8` q · `6,600` rows · `3,254,282 B` · p50 `253.40 ms` / p95 `279.72 ms` | `8` q · `6,600` rows · `3,254,282 B` · p50 `267.57 ms` / p95 `296.82 ms` | Preserved legacy contract |
| `feed_25_workspace_owner` | — | `1` q · `25` rows · `13,205 B` · p50 `8.40 ms` / p95 `10.75 ms` | **`1` q · `25` rows · `13,205 B` · p50 `1.92 ms` / p95 `2.62 ms`** | **−99.59% bytes · 127× faster p50** |
| `feed_10_live_ops_workspace_owner` | — | `1` q · `10` rows · `5,042 B` · p50 `7.51 ms` / p95 `8.03 ms` | **`1` q · `10` rows · `5,042 B` · p50 `1.32 ms` / p95 `1.63 ms`** | **−99.84% bytes · 185× faster p50** |
| `feed_25_project_alpha_owner` | — | `2` q · `25` rows · `14,971 B` · p50 `6.09 ms` / p95 `7.32 ms` | **`2` q · `25` rows · `14,971 B` · p50 `2.27 ms` / p95 `3.13 ms`** | **−98.82% bytes · 73.6× faster p50** |
| `feed_25_grouped_workspace_owner` | — | `1` q · `25` rows · `13,207 B` · p50 `32.00 ms` / p95 `40.66 ms` | **`1` q · `25` rows · `13,207 B` · p50 `29.77 ms` / p95 `31.45 ms`** | **−99.59% bytes · 8.2× faster p50** |
| `feed_25_search_deep_owner` | — | `1` q · `1` row · `723 B` · p50 `19.56 ms` / p95 `30.95 ms` | `1` q · `1` row · `723 B` · p50 `19.37 ms` / p95 `23.03 ms` | **−99.98% bytes · 12.6× faster p50** |
| `group_detail_alpha_500_limit_25` | — | `2` q · `25` rows · `13,274 B` · p50 `2.80 ms` / p95 `3.88 ms` | **`2` q · `25` rows · `13,274 B` · p50 `1.69 ms` / p95 `3.53 ms`** | Bounded group page |
| `summary_workspace_owner` | — | `2` q · `963 B` · p50 `17.91 ms` / p95 `22.38 ms` | **`2` q · `963 B` · p50 `13.72 ms` / p95 `14.80 ms`** | **−99.97% bytes · 17.8× faster p50** |
| `summary_project_alpha_owner` | — | `3` q · `957 B` · p50 `10.97 ms` / p95 `12.74 ms` | **`3` q · `957 B` · p50 `9.13 ms` / p95 `10.29 ms`** | **−99.92% bytes · 18.3× faster p50** |
| `markAllAsRead_project_alpha_owner` | `5` q · p50 `188.46 ms` / p95 `197.32 ms` | `4` q · p50 `48.88 ms` / p95 `56.93 ms` | **`2` q** · p50 `92.94 ms` / p95 `136.44 ms`* | **1 atomic CTE + auth check · 0 rows loaded** |
| `markAllAsRead_workspace_owner` | — | — | **`1` q** · p50 `170.87 ms` / p95 `194.04 ms`* | **1 atomic CTE · 0 rows loaded** |

*(Query count for project-scoped calls includes the `projectScope.require` authorization lookup. Full pagination walk on the 12,000-row dataset confirmed `total=6014`, `unread=3609`, `unreadAi=401`, `duplicates=0`. \*Atomic CTE `markAllAsRead` re-measurement ran after fixing `NotificationBenchmarkPostgresTest`'s `countingDataSource` to bind properly via `DataSourceUtils.getConnection` so rollbacks take effect cleanly; latency included concurrent Vitest CPU load.)*

## 6. Frontend Real-Browser Performance (Task 2B, 1,200 Notifications)

Measured with the same script against identical disposable 9-service isolated Compose stacks (PostgreSQL 15, Spring Boot jars, nginx, headless Chromium) seeded with **1,200 mixed notifications** (500 Alpha, 500 Beta, 200 global broadcasts, multi-page incidents `#500` and `#600`, AI diagnoses, tied timestamps). Bytes were captured via ChromeDriver CDP `Network.loadingFinished` (`encodedDataLength`, gzipped wire) and `PerformanceResourceTiming` (`decodedBodySize`, JSON).

| Scenario | Before (Task 1B) | After (Task 2B) | Change |
| --- | --- | --- | --- |
| Initial `/notifications` load time | `970.78 ms` (`656` DOM rows) | **`580.97 ms`** (`25` DOM rows) | **−40.2% (1.67× faster)** |
| Initial `/notifications` requests | `1` (`GET /notifications?projectId=1`) | `3` (`summary` + `feed?limit=25` + auto-selected `groups/1/500`) | Bounded & deduplicated |
| Initial `/notifications` payload | `417,514 B` decoded (`25,084 B` wire) | **`29,354 B`** decoded (`4,865 B` wire) | **−92.97% decoded · −80.61% wire** |
| 60s visible `/notifications` requests | `4` (full history × 4) | `8` (`4` `summary` + `4` page-1 `feed`) | 0 older-page/group refetches |
| 60s visible `/notifications` payload | `1,673,164 B` decoded (`101,745 B` wire) | **`61,263 B`** decoded (`11,751 B` wire) | **−96.34% decoded · −88.45% wire** |
| Project switch (`Alpha→Beta→All`) payload | `1,133,764 B` decoded (`67,970 B` wire) | **`58,906 B`** decoded (`9,701 B` wire) | **−94.80% decoded · −85.73% wire** |
| Project switch (`Alpha→Beta`) latency | `545.15 ms` (`2` req across switch sequence) | **`383.68 ms`** (`6` bounded req across switch sequence) | **−29.6% faster** |
| 60s visible `/dashboard` requests / payload | `3` req · `1,255,650 B` decoded (`76,653 B` wire) | **`3` req** (`summary` × 3) · **`2,910 B`** decoded (`2,916 B` wire) | **−99.77% decoded · −96.20% wire** |
| 60s visible `/operations` requests / duplicates | `15` req · **`3` duplicate bursts** | `15` req (`12` `feed?limit=10` + `3` `summary`) · **`0` duplicates** | **−100% duplicates** |
| 60s visible `/operations` payload | `6,278,250 B` decoded (`383,339 B` wire) | **`71,778 B`** decoded (`20,148 B` wire) | **−98.86% decoded · −94.74% wire** |
| 60s hidden tab `/notifications` | `0` req · `0 B` | **`0` req · `0 B`** | Paused cleanly |
| Severe browser console errors | `0` | **`0`** | Clean |

## 7. Remaining Limitations

1. **Substring search (`LIKE '%term%'`)** scans matching visible rows across 5 columns (~18–25 ms at 12k rows). For 100k+ rows in PostgreSQL, consider adding an optional `pg_trgm` GIN index in a future migration once extension permissions are confirmed.
2. **Grouped feed (`groupByIncident=true`) and `summary` aggregate** scan all authorized rows to compute exact cross-page `groupCount`, `groupHasUnread`, `totalCount`, `unreadCount`, `unreadAiCount`, and `toolCounts` (~13–49 ms at 12k rows depending on CPU load).
3. **`/notifications` polling cadence**: Background polling issues `1` `summary` + `1` page-1 `feed` request every 15s (never refetching older loaded pages or group drawers). A future optimization could combine summary + page 1 or lengthen polling when SSE/WebSocket push is introduced.
4. **Local synthetic benchmark**: Measurements ran against disposable PostgreSQL 15 and isolated Compose stacks on loopback with warm OS/shared-buffer cache, not against production network latency or real customer cardinality.
5. **Opt-in PG15 test classes**: `NotificationReadStatePostgresTest`, `NotificationRetryReliabilityPostgresTest`, and `NotificationBenchmarkPostgresTest` require `OPSPILOT_TEST_PG_URL` / `OPSPILOT_BENCH_PG_URL` and skip automatically in default `./mvnw test` runs.
6. **Frontend regression hardening complete (zero notification `act(...)` warnings)**: All three Task 2B frontend regressions (same-project HTTP 403 revocation clearing cached data/selection/group drawer/badge/AI banner, Unread filter reconciliation across loaded pages and grouped incidents with lossless optimistic rollback, and multi-poll keyset reconciliation with bounded gap bridging up to 4 cursor pages + explicit `Load missing alerts` / `Show latest` recovery) are fixed and covered in [NotificationInboxSync.test.tsx](file:///home/jestin/Projects/OpsPilot/frontend/src/pages/NotificationInboxSync.test.tsx) (`24/24` passed, `0` React `act(...)` warnings; full frontend suite `42/42` files, `333/333` passed).

## 8. Task 2B Regression Corrections & Re-verified 12k PG15 Benchmark

### Part A Root Causes Fixed
1. **Same-project HTTP 403 revocation (`useNotifications.ts`, `notificationEvents.ts`, `NotificationCenter.tsx`, `SidebarLayout.tsx`)**: Previously React Query retained stale `data` and `useNotificationFeed` retained `activeExtra` rows when `refetch()` returned 403 on the active project, leaving `"Alpha incident"` visible. Now `revokeProjectAccess` records a monotonic revocation sequence, wipes matching query state (`data: undefined`, `status: 'error'`), removes inactive revoked entries, strips revoked project items from cached workspace `'all'` entries without issuing unscoped fallback fetches, preserves unrelated authorized projects, blocks delayed pre-revocation responses and optimistic rollbacks, clears selection/group drawer/badge/AI banner, and renders a distinct `"Access denied"` UI state (while keeping authorized rows visible with a connection-error banner on temporary network failures).
2. **Unread filter retaining read rows (`notificationEvents.ts`, `useNotifications.ts`)**: Previously `applyNotificationSyncEvent` mutated `read: true` in place inside `activeExtra` without filtering out read rows under `unreadOnly = true`, and optimistic mutations did not drive a lossless overlay on extra pages. Now `useNotificationFeed` and `useIncidentGroupNotifications` store raw fetched entries with `fetchedAtSeq`, project visible items through `reconcileNotifications(..., { unreadOnly, groupByIncident })` backed by a non-destructive pending-mutation overlay (`beginOptimisticRead`/`commit`/`rollback`), recalculate `groupCount` and `groupHasUnread` on individual/group-member/sidebar reads, prune completed `read-all` scopes while preserving newly arriving unread rows fetched at `>= markAllSeq`, keep `All Notifications` intact, and bound automatic refill to at most `2` cursor requests when reads drop multi-page unread results below one page.
3. **Multi-poll loss of notification #31 (`useNotifications.ts`, `notificationEvents.ts`)**: Previously `page1` refreshes replaced `query.data.items` without persisting pushed-off rows into `extra` or detecting gaps when `>= 1` page arrived, AND TanStack Query v5 `structuralSharing` broke `WeakMap` identity tracking for server `page1` metadata. Now `structuralSharing: false` keeps server metadata exact, `compareNotificationKeyDesc` preserves microsecond + `notificationId` ordering, overlapping page-1 refreshes merge authoritatively (replacing stale rows/deleted rows/changed incident group representatives while preserving older rows), non-overlapping refreshes run bounded cursor gap bridging (`NOTIFICATION_MAX_GAP_BRIDGE_PAGES = 4`, capped by `NOTIFICATION_MAX_CACHED_ITEMS = 500`, tracking `gapHeadAnchor` for multi-step `loadGap()`), and concurrent `loadMore` + refresh merge via `latestPage1Ref`.
4. **React `act(...)` warnings**: Traced all 25 warnings in `NotificationInboxSync.test.tsx` to `beforeEach`/`afterEach` dispatching `visibilitychange` outside `act(...)` while the prior tree was still mounted. Fixed test cleanup (`cleanup()` + guarded `setDocumentHidden` inside `act(...)`) and added explicit `waitForQueriesSettled` synchronization.

### Re-verified 12,000-Row PostgreSQL 15 Benchmark (after V39)

| Operation | Queries | Rows | Bytes | p50 | p95 |
| --- | --- | --- | --- | --- | --- |
| `legacy_getUserNotifications_workspace_owner` | `6` | `6,014` | `3,197,761 B` | `237.47 ms` | `290.62 ms` |
| `legacy_getUserNotifications_project_alpha_owner` | `4` | `2,018` | `1,263,083 B` | `61.91 ms` | `90.16 ms` |
| `legacy_getUserNotifications_workspace_admin` | `8` | `6,600` | `3,248,176 B` | `253.64 ms` | `267.38 ms` |
| `feed_25_workspace_owner` | `1` | `25` | `13,120 B` | **`2.21 ms`** | `2.51 ms` |
| `feed_10_live_ops_workspace_owner` | `1` | `10` | `5,002 B` | **`1.45 ms`** | `1.53 ms` |
| `feed_25_project_alpha_owner` | `2` | `25` | `14,902 B` | **`2.57 ms`** | `3.12 ms` |
| `feed_25_grouped_workspace_owner` | `1` | `25` | `13,122 B` | `28.13 ms` | `40.52 ms` |
| `feed_25_search_deep_owner` | `1` | `1` | `722 B` | `19.05 ms` | `19.68 ms` |
| `group_detail_alpha_500_limit_25` | `2` | `25` | `13,222 B` | **`1.61 ms`** | `2.84 ms` |
| `summary_workspace_owner` | `2` | `1` | `959 B` | `12.80 ms` | `22.72 ms` |
| `summary_project_alpha_owner` | `3` | `1` | `953 B` | `7.00 ms` | `8.57 ms` |
| `markAllAsRead_project_alpha_owner_rollback` | `2` | `0` | `0 B` | `49.74 ms` | `53.44 ms` |
| `markAllAsRead_workspace_owner_rollback` | `1` | `0` | `0 B` | `119.71 ms` | `143.78 ms` |

Full pagination walk verified: `total=6014`, `unread=3609`, `unreadAi=401`, `duplicates=0`.

## 9. Task 2B Integration Status (Completed)

All frontend callers of legacy `GET /notifications` have been migrated to the bounded endpoints via [useNotifications.ts](file:///home/jestin/Projects/OpsPilot/frontend/src/hooks/useNotifications.ts):
- [api.ts](file:///home/jestin/Projects/OpsPilot/frontend/src/services/api.ts): added `NotificationItemDto`, `NotificationFeedResponse`, `NotificationSummaryResponse`, `getNotificationFeed`, `getNotificationSummary`, `getIncidentGroupNotifications` (preserving legacy methods).
- [NotificationCenter.tsx](file:///home/jestin/Projects/OpsPilot/frontend/src/pages/NotificationCenter.tsx): server-side keyset pagination (default `25`, accessible **Load more**, scroll preservation), debounced `300ms` search, full-scope summary counts, on-demand incident group drawer pagination, distinct loading/empty/error/retry states.
- [SidebarLayout.tsx](file:///home/jestin/Projects/OpsPilot/frontend/src/components/SidebarLayout.tsx): lightweight `summary` query (badge + AI banner, optimistic dismiss with rollback, deduplicated with inbox on `/notifications`).
- [LiveOperations.tsx](file:///home/jestin/Projects/OpsPilot/frontend/src/pages/LiveOperations.tsx): `feed?limit=10` with pause & hidden-tab awareness.
- [GithubActivity.tsx](file:///home/jestin/Projects/OpsPilot/frontend/src/pages/GithubActivity.tsx): `summary.unreadAiCount` scoped to selected project.
