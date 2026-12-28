# Notification Delivery Reliability Report (Task 3)

## 1. Confirmed Defect: Retry Starvation

Previously, `NotificationDispatcher.retryFailedDeliveries()` called:

```java
deliveryRepository.findTop100ByStatusAndRetryCountLessThanOrderByLastAttemptAtAsc("FAILED", 3);
```

That query selected the oldest 100 failed rows **before** excluding `IN_APP` rows, checking backoff windows, or validating policy state. As a result, 100 permanently ineligible `IN_APP` failures (or rows belonging to disabled/deleted policies or removed channels) completely starved every newer eligible external delivery (Email, Slack, Discord, Microsoft Teams, PagerDuty, Webhook).

Additional reliability gaps resolved alongside starvation:
- External HTTP channels swallowed errors and returned `false`, losing retryable vs permanent classification (`408`/`429`/`5xx`/timeouts vs `400`/`401`/`403`/`404`/`410`/config errors).
- `WebhookNotificationChannel` logged raw `target.url()` and exception messages that could embed secret path tokens.
- `PagerDutyNotificationChannel` omitted `dedup_key`, and `WebhookNotificationChannel` omitted `Idempotency-Key` / `X-OpsPilot-Delivery-Id`.
- Overlapping scheduler executions could claim and deliver the same failed row concurrently.
- `InAppNotificationChannel.deliver(...)` did not reject `context == null`.
- `NotificationDispatcher` used `LocalDateTime.now()` directly instead of an injectable `Clock`.

## 2. Database-Level Retry Eligibility (`NotificationDeliveryClaimRepository` + `V39`)

All eligibility checks now execute in SQL **before** `LIMIT 100`:

- **Eligible statuses**:
  - `d.status = 'FAILED' AND COALESCE(d.retry_count, 0) < 3`
  - `d.status = 'RETRYING' AND COALESCE(d.retry_count, 0) < 3 AND (d.lease_expires_at IS NULL OR d.lease_expires_at <= :now)` (expired lease crash recovery)
- **Channel exclusion**: `d.channel <> 'IN_APP'`
- **Policy join & validation**: `INNER JOIN notification_policies p ON p.id = d.policy_id` with `p.enabled = TRUE` and whitespace-normalized token matching on `p.selected_channels`:
  ```sql
  CONCAT(',', UPPER(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(p.selected_channels, ''), ' ', ''), CHR(9), ''), CHR(10), ''), CHR(13), '')), ',')
      LIKE CONCAT('%,', UPPER(d.channel), ',%')
  ```
  This rejects prefix traps such as `EMAIL_BACKUP` matching `EMAIL`.
- **Backoff boundaries & attempt cap** (using controllable `Clock` in `NotificationDispatcher`):
  - `retry_count` cap: `3` total attempts (`retry_count < 3`)
  - `last_attempt_at IS NULL`: immediately eligible, ordered first
  - `COALESCE(retry_count, 0) <= 1`: eligible when `last_attempt_at <= now - 2 minutes`
  - `COALESCE(retry_count, 0) = 2`: eligible when `last_attempt_at <= now - 10 minutes`
- **Excluded rows**: `IN_APP`, exhausted attempts (`>= 3`), `FAILED_PERMANENT`, `CANCELLED`, `DELIVERED`, disabled policies, deleted/missing policies, channels removed from policies, and unexpired backoff rows.
- **Deterministic ordering**: `ORDER BY d.last_attempt_at ASC NULLS FIRST, d.id ASC LIMIT :limit` (batch cap `100`).
- **Claiming strategy**: `NotificationDispatcher.retryFailedDeliveries()` claims **1 row just-in-time** (`DEFAULT_CLAIM_CHUNK_SIZE = 1`, total sweep still bounded at `RETRY_BATCH_SIZE = 100`) instead of claiming 100 rows upfront with a 2-minute lease. If a worker stalls or crashes on row #1, unsent queued rows remain `status = 'FAILED'` with their original `retry_count` untouched and do not exhaust their retry budget.
- **Atomic pre-dispatch ownership & policy revalidation**: Immediately before every external channel invocation, `NotificationDeliveryClaimRepository.prepareForExternalDispatch(...)` executes a single atomic PostgreSQL `UPDATE ... FROM notification_policies ... RETURNING` (zero N+1 entity loading) that verifies:
  - `d.status = 'RETRYING'`
  - `d.claim_token = :claimToken`
  - `d.lease_expires_at > :now`
  - `d.channel <> 'IN_APP'` and matches the expected channel
  - `p.enabled = TRUE` and whitespace-normalized exact token match on `p.selected_channels`
  - `p.project_id` has not changed since the delivery was claimed (`IS NOT DISTINCT FROM`)
  When valid, it renews `lease_expires_at = GREATEST(d.lease_expires_at, :now + 2m)` and returns the freshly loaded `NotificationPolicy` configuration so updated policy settings reach the channel. When zero rows match, `cancelIfStillOwned(...)` runs strictly fenced by `status = 'RETRYING' AND claim_token = :claimToken AND lease_expires_at > :now`, finalizing as `CANCELLED` only if this worker still owns a valid unexpired claim (otherwise returning `CLAIM_LOST` without overwriting another worker's state).

## 3. Concurrent Delivery Safety & Lease Fencing

`retryFailedDeliveries()` is intentionally **not** `@Transactional`. External network calls never hold a database lock or JDBC connection open.

1. **Short TX #1 — Exhausted expired-lease cleanup**: `finalizeExpiredExhaustedRetries(now, 100)` marks crashed final-attempt rows (`status = 'RETRYING' AND COALESCE(retry_count, 0) >= 3 AND (lease_expires_at IS NULL OR lease_expires_at <= now)`) back to `FAILED` with `claim_token = NULL`, `lease_expires_at = NULL`, and `'Delivery attempt interrupted (lease expired)'`.
2. **Short TX #2 — Just-in-time transactional claim**:
   - On PostgreSQL 15: single CTE with `FOR UPDATE OF d SKIP LOCKED` + `UPDATE ... FROM candidates ... RETURNING` atomically sets `status = 'RETRYING'`, increments `retry_count = COALESCE(retry_count, 0) + 1`, records `last_attempt_at = now`, `claimed_at = now`, a unique UUID `claim_token`, a bounded 2-minute `lease_expires_at` (`RETRY_LEASE_DURATION = Duration.ofMinutes(2)`), and captures `policy_project_id`, preserving original `(orig_last_attempt_at ASC NULLS FIRST, id ASC)` order. Default dispatcher sweeps pass `chunkSize = 1` per iteration (up to `100` iterations per sweep) so unsent queued rows never lose retry attempts on worker stall/crash.
   - On non-PostgreSQL databases (H2 test mode): transactional `SELECT ... FOR UPDATE` followed by row updates in exact `(orig_last_attempt_at ASC NULLS FIRST, id ASC)` order.
3. **Short TX #3 — Atomic pre-dispatch revalidation & lease renewal**: `prepareForExternalDispatch(...)` re-checks `status = 'RETRYING'`, `claim_token`, unexpired `lease_expires_at > now`, policy existence, `enabled = TRUE`, channel membership, and unchanged `project_id`, renewing the bounded 2-minute lease and returning fresh policy columns. A stale worker whose row was reclaimed, finalized, or expired skips external dispatch completely; a row whose policy was disabled, deleted, reassigned, or had its channel removed is cancelled safely without calling the external channel.
4. **Outside any transaction — External dispatch**: Confirmed directly in PostgreSQL 15 tests (`TransactionSynchronizationManager.isActualTransactionActive() == false` inside every channel call).
5. **Short TX #4 — Fenced finalization**:
   ```sql
   UPDATE notification_deliveries
   SET status = :status, error_message = :errorMessage, claim_token = NULL, lease_expires_at = NULL
   WHERE id = :id AND status = 'RETRYING' AND claim_token = :claimToken
   ```
   If Worker A stalled past its 2-minute lease and Worker B reclaimed the row with a new `claim_token` (or the row was already finalized), Worker A updates `0` rows and cannot overwrite the newer state.

### Unavoidable Delivery Ambiguity (At-Least-Once Semantics — Not Universal Exactly-Once)

Pre-dispatch fencing prevents stale workers from sending **queued or not-yet-started** deliveries after lease loss, expiry, or policy revocation. However, **universal exactly-once delivery is impossible across non-transactional external transports**: if a worker stalls past its 2-minute lease *mid-request*, crashes (`SIGKILL`), or hits a network read timeout *after* a remote provider accepted a message but *before* the HTTP response or DB finalization commits, OpsPilot cannot prove whether the provider accepted the message. After the 2-minute lease expires (when `retry_count < 3`), another worker may retry the delivery:
- **PagerDuty**: deduplicated provider-side via deterministic `dedup_key` (`opspilot-delivery-{id}`).
- **Generic Webhooks**: receivers can deduplicate via `Idempotency-Key` and `X-OpsPilot-Delivery-Id` (`opspilot-delivery-{id}`).
- **Email, Slack, Discord, Microsoft Teams**: do not expose standard idempotency keys on SMTP / incoming webhook transports, so a mid-request stall, hard crash, or post-accept timeout can still produce a duplicate message in those failure windows.

## 4. Channel Reliability Matrix

All HTTP channels preserve `HttpClients.boundedRestTemplate()` (`5s` connect timeout, `10s` read timeout). Stored `error_message` values are masked through `CredentialMasker.mask(...)` and truncated to 500 characters; webhook URLs, tokens, routing keys, and raw response bodies are never written to `error_message` or logs.

| Channel | Retryable (`FAILED`) | Permanent (`FAILED_PERMANENT`) | Idempotency | Timeouts |
| --- | --- | --- | --- | --- |
| `EMAIL` | `MailSendException` / transient `MailException` | Missing `JavaMailSender`, `MailAuthenticationException`, `MailParseException`, `MailPreparationException` | None (SMTP) | Spring mail sender config |
| `SLACK` | HTTP `408`, `429`, `5xx`, `ResourceAccessException` | Other `4xx`, invalid endpoint config | None (incoming webhook) | `5s` connect / `10s` read |
| `DISCORD` | HTTP `408`, `429`, `5xx`, `ResourceAccessException` | Other `4xx`, invalid endpoint config | None (incoming webhook) | `5s` connect / `10s` read |
| `MICROSOFT_TEAMS` | HTTP `408`, `429`, `5xx`, `ResourceAccessException` | Other `4xx`, invalid endpoint config | None (incoming webhook) | `5s` connect / `10s` read |
| `PAGERDUTY` | HTTP `408`, `429`, `5xx`, `ResourceAccessException` | Other `4xx`, invalid endpoint config | `dedup_key` = `opspilot-delivery-{id}` | `5s` connect / `10s` read |
| `WEBHOOK` | HTTP `408`, `429`, `5xx`, `ResourceAccessException` | Other `4xx`, invalid endpoint config | `Idempotency-Key` & `X-OpsPilot-Delivery-Id` = `opspilot-delivery-{id}` + HMAC `X-OpsPilot-Signature` | `5s` connect / `10s` read |
| `IN_APP` | Never retried by scheduler | Rejected if `context == null` (`IllegalArgumentException`) | Transactional `AlertCorrelationQueue` + delivery/notice deduplication | Local DB TX |

## 5. Schema Migration & PostgreSQL 15 Performance (`V39`)

Added [V39__notification_delivery_reliability.sql](file:///home/jestin/Projects/OpsPilot/backend/shared-lib/src/main/resources/db/migration/V39__notification_delivery_reliability.sql) (no historical migrations modified):
- Columns: `claimed_at TIMESTAMP`, `claim_token VARCHAR(64)`, `lease_expires_at TIMESTAMP` (all nullable for safe V38→V39 upgrade).
- Partial index:
  ```sql
  CREATE INDEX IF NOT EXISTS idx_notification_deliveries_retry_eligible
      ON notification_deliveries (last_attempt_at ASC NULLS FIRST, id ASC)
      WHERE status IN ('FAILED', 'RETRYING')
        AND COALESCE(retry_count, 0) < 3
        AND channel <> 'IN_APP';
  ```

### `EXPLAIN (ANALYZE, BUFFERS)` — Disposable PostgreSQL 15, Isolated Schema, Normal Planner Settings

Dataset: **50,000 ineligible rows** (`35,000` failed `IN_APP`, `5,000` exhausted `retry_count = 3`, `4,000` disabled policy, `3,000` removed channel, `1,500` deleted policy, `1,500` unexpired backoff) + **250 eligible `EMAIL` rows** across 3 policies, after `ANALYZE`, executed inside a uniquely generated disposable schema alongside an untouched sentinel schema verifying zero cross-schema impact (all schemas dropped in `finally`, including on assertion failure).

| Plan | Scan Strategy | Shared Buffers | Cost | Execution Time (low-load / loaded run) |
| --- | --- | --- | --- | --- |
| **V38 (no partial index)** | `Seq Scan on notification_deliveries` (`41,500` rows removed) | `728` hits | `2259.72..2259.80` | `10.315 ms` / `18.965 ms` |
| **V39 (`idx_notification_deliveries_retry_eligible`)** | `Bitmap Index Scan` + `Bitmap Heap Scan` (`128` exact blocks, `1,500` rows removed) | **`291` hits (−60.0%)** | **`934.51..934.58`** | **`5.873 ms` (1.76× faster)** / `20.870 ms` |

Draining all 250 eligible rows across 3 successive bounded sweeps (`100`, `100`, `50`): **`27 ms`, `26 ms`, `25 ms`** (loaded run: **`30 ms`, `25 ms`, `31 ms`**).

## 6. Verification Results

All external channels ran strictly against Mockito mocks or Spring `MockRestServiceServer`; zero real emails, webhooks, or provider alerts were sent.

| Suite | Passed | Failed | Skipped | Notes |
| --- | --- | --- | --- | --- |
| Frontend `npm run lint` (`oxlint`) | `0` errors / `0` warnings | — | — | 189 files, 103 rules |
| Frontend Vitest (full, 42 files) | `333` | `0` | `0` | Clean run (`24.55s`); earlier concurrent-Maven run saw 2 timing flakes in `NotificationInboxSync.test.tsx` |
| Frontend `npm run build` (`tsc -b && vite build`) | Passed | — | — | Built in `980ms` |
| Maven `shared-lib` | `285` | `0` | `0` | Default reactor `package` |
| Maven `core-service` (default H2) | `236` | `0` | `4` | Includes `NotificationRetryReliabilityTest` (`5/5`), `NotificationChannelsTest` (`7/7`), `InAppNotificationChannelTest` (`31/31`), `QueuedAlertNotificationTest` (`4/4`), `WebhookAlertDeliveryIntegrationTest` (`5/5`); 4 PG15 tests skipped without `OPSPILOT_TEST_PG_URL` |
| Maven `core-service` PG15 (`NotificationRetryReliabilityPostgresTest`) | `4` | `0` | `0` | Isolated schemas + sentinel verification + Issue 1 & Issue 2 permanent regressions + V38→V39 + 4-worker race + 50k benchmark |
| Maven `observability-service` (default H2) | `222` | `0` | `5` | 5 PG15/benchmark tests skipped without env vars |
| Maven `observability-service` PG15 (`NotificationReadStatePostgresTest`) | `4` | `0` | `0` | Run against disposable PG15 |
| Maven `log-watcher-service` | `22` | `0` | `0` | Default reactor `package` |
| Isolated Phase 2 Browser E2E (`tests/test_phase2_e2e.py`) | `8` | `0` | `0` | Rebuilt backend jars + `frontend/dist` on disposable 9-service stack (`100.13s`) |

## 7. Remaining Limitations

1. **Simulated channels only**: All external providers were verified through mocks and `MockRestServiceServer`, not live SMTP, Slack, Discord, Microsoft Teams, PagerDuty, or customer webhook endpoints.
2. **At-least-once semantics on non-idempotent providers**: Email, Slack, Discord, and Microsoft Teams cannot deduplicate retries after a mid-request stall past lease expiry, hard worker crash, or post-accept timeout.
3. **Opt-in PG15 suites**: `NotificationRetryReliabilityPostgresTest`, `NotificationReadStatePostgresTest`, and `NotificationBenchmarkPostgresTest` require `OPSPILOT_TEST_PG_URL` / `OPSPILOT_BENCH_PG_URL` and skip automatically in default `./mvnw test` runs.
4. **In-memory `selected_channels` CSV column**: Storing channels as a comma-separated string requires string normalization inside the join filter (`3,000` rows removed by join filter in the 50k fixture). Moving channels to a normalized join table in a future migration would eliminate that join filter at very high cardinality.
5. **Pre-existing `NotificationReadStatePostgresTest` / `NotificationBenchmarkPostgresTest` isolation**: Those two suites are separate from `NotificationRetryReliabilityPostgresTest` (which now guarantees full schema isolation even on assertion failure).
