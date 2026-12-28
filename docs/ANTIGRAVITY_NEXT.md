# OpsPilot · Next Antigravity prompts

Start with **1A**. Open the OpsPilot repository in Antigravity and paste the block below. Change the task ID for each subsequent run. Each task ends with a test result you can check before continuing.

```text
Read docs/ANTIGRAVITY_NEXT.md in this checkout. Follow its shared instructions and complete only task 1A. Implement the change, run the checks and report the evidence for each acceptance case. Stop before the next task.
```

| Order | Outcome |
| --- | --- |
| [1A](#1a) → [1B](#1b) | Each person has independent unread state. A project switch changes the inbox, badge and AI alert together. |
| [2](#2) | Polling stays bounded as the notification history grows. |
| [3](#3) | Eligible external deliveries get retried even with a backlog of ineligible rows. |
| [4A](#4a) → [4B](#4b) | A fresh checkout runs the AI contract checks. Failed health checks stop a release. |
| [5A](#5a) → [5B](#5b) | Evaluation uses the actual data partitions. Retraining cannot silently overwrite a working model. |
| [6](#6) | Browser tests prove the inbox workflow and the report distinguishes local checks from live-provider evidence. |

## Review basis

Reviewed commit `4fb57f2`. The [December 27 progress record](AUTONOMOUS_PROGRESS.md) supersedes the old “Resume at 3A” note in [the W2 prompts](HELIUM_HIGH_PROMPTS.md). Keep the existing alert producers, AI Rescue, incident links and approval flow. The tasks below address gaps in those paths and in the release checks.

- The focused Java run passed 36 tests. The frontend run passed 27 tests in one file. [NotificationCenter.test.tsx](../frontend/src/pages/NotificationCenter.test.tsx) replaces the sidebar with a mock and fixes the current project to null.
- [The AI contract](../tests/test_ai_feature_contract.py) passed 2/2 locally. In a temporary export of tracked files, 1 passed and 1 failed at line 89 because `ai-service/models/classes.json` was absent.
- Replaying the seed-42 training split reproduced all 1,534 held-out rows in order. Of 1,197 distinct held-out templates, 249 appeared in training (20.80%). Including validation raised the count to 259 (21.64%), the value labeled training overlap in the [saved report](../output/ai_eval_2026_12_27_post/eval_report.md). Neither measure establishes production accuracy.

## Shared instructions

- Inspect the current worktree, relevant diffs and actual call paths. Preserve existing work. If a case already passes, prove it and close only the remaining gap. Work on one numbered task per run. Do not reset, stage, commit, push or deploy.
- Begin with a reproducible failing case where possible. Use temporary fixtures, fake channels, disposable databases and the isolated test stack. Keep existing containers, volumes, credentials, datasets, trained artifacts and historical reports intact. Do not contact real providers, send notifications, run remediation or trigger a deployment workflow.
- Preserve project authorization, redaction, existing themes and the manual approval step. Use the next unused Flyway version for any schema change. Test both fresh installation and upgrade from the previous version with representative existing rows.
- Run relevant checks from the repository root. For Java, use `(cd backend && ./mvnw -B --no-transfer-progress -pl core-service,observability-service -am test)`. For focused runs add `-Dtest=NotificationServiceTest,QueuedAlertNotificationTest,InAppNotificationChannelTest -Dsurefire.failIfNoSpecifiedTests=false` and adjust the list to include all new tests. Verify each requested class ran. For UI use `(cd frontend && npm test -- NotificationCenter SidebarLayout && npm run lint && npm run build)` with additional affected tests. For Python use `ai-service/.venv/bin/python -m pytest -q tests/test_ai_feature_contract.py` and `(cd ai-service && OLLAMA_BASE_URL='' .venv/bin/python -m pytest -q test_ai_service.py)` when local models are available.
- Review the diff. Report behavior, changed files, commands, actual pass/fail/skip counts and outstanding checks. If a dependency is missing, finish independent checks and identify exactly which result remains unverified.

## 1A

### Give each recipient independent read state

```text
Follow the shared instructions in docs/ANTIGRAVITY_NEXT.md. Complete only 1A.

Reproduce this with NotificationServiceTest and a database test. Create a project broadcast visible to its owner and an admin, a platform broadcast, and a private notice. The owner reads a broadcast. The admin must still see it as unread. Currently NotificationService.markAsRead and markAllAsRead mutate NotificationEntity.isRead on the shared row.

Implement idempotent per-user read receipts for broadcasts, unique by notification and authenticated user. Preserve private read history. Specify how historical broadcast flags are handled when the identity of the reader is unknown. Do not fabricate reader identities. Keep the API's read boolean consistent on list, single read and AI reanalysis responses. Avoid persisting a viewer-specific flag on a shared entity or querying once per notification.

Cover owner, admin, outsider, private recipient, repeated and concurrent reads, read-all and reanalysis. Verify a forbidden action writes nothing and a user's read never changes another user's counts. Test the migration with disposable PostgreSQL 15 and run affected Java tests.
```

## 1B

### Make the project inbox, badge and AI banner agree

```text
Follow the shared instructions in docs/ANTIGRAVITY_NEXT.md. Complete only 1B after 1A.

Use a user authorized for Alpha and Beta. Give each project an unread alert and add a global notice. Select Alpha and click Mark all read. Today NotificationCenter counts Alpha plus global notices, calls an unscoped read-all endpoint and marks every cached row read. Beta must remain unread after a reload.

Implement the same scope for the server query, bulk write, button count, sidebar badge and latest AI alert. With a selected project include that project plus global notices. Without a selection include all authorized notices. Preserve the existing meaning of Mark all across search and tab filters, and make the scope clear in the label. Authorize the requested project server-side. Reject an invalid or forbidden selection without falling back to all projects. Preserve existing no-parameter API callers.

Trace NotificationController, NotificationService, api.ts, NotificationCenter, SidebarLayout and GithubActivity. Reuse the provider routing from classifyTool. SidebarLayout currently sends every pipelineRunId to GitHub. GitLab and Jenkins must open /pipelines/{runId}, GitHub Actions must open the matching GitHub run. Keep the selected project consistent. Refresh the badge immediately on reads. Prevent late polls, failed dismissals and AI responses from restoring stale data or changing another project's state.

Add a test with the actual sidebar and a changeable project context. Cover Alpha → Beta during a delayed request, global notices, workspace mode, forbidden project, failed read, reanalysis, provider links and reload. Run affected backend and UI checks.
```

## 2

### Stop downloading the entire inbox on every poll

```text
Follow the shared instructions in docs/ANTIGRAVITY_NEXT.md. Complete only 2 after 1B.

Trace NotificationRepository.findByUserIdOrUserIsNullOrderByCreatedAtDesc and all getNotifications consumers. The server loads all personal and broadcast rows before filtering projects. LiveOperations polls every five seconds and renders only ten. Measure query count, returned rows and response bytes on a disposable database with at least 10,000 mixed-user, mixed-project notices.

Move visibility checks into database queries. Provide a bounded newest-first feed with a stable createdAt plus notificationId cursor, a small unread summary with the latest AI alert, and an efficient way to fetch the ten most recent alerts. Preserve the legacy list response for existing consumers while migrating polling clients. Preserve full-scope search, tab totals, unread counts and incident grouping across pages. Do not silently calculate them from the first page. Keep project and user identity in cache keys and invalidate affected queries after mutations.

Test identical timestamps, new arrivals between pages, a matching result beyond page one, an incident split across pages, revoked access and no visible projects. Compare PostgreSQL query plans and payload sizes before and after with normal planner settings. Add indexes only where measurements support them. Run backend, frontend and isolated inbox checks.
```

## 3

### Prevent external retries from getting stuck

```text
Follow the shared instructions in docs/ANTIGRAVITY_NEXT.md. Complete only 3.

Inspect NotificationDispatcher.retryFailedDeliveries, NotificationDeliveryRepository, NotificationPolicy, QueuedAlertNotificationTest and the V36 indexes. The current query takes the oldest 100 failed rows before skipping IN_APP or checking backoff. Seed 100 older failed IN_APP rows followed by one due EMAIL delivery. Verify the next sweep reaches that email exactly once through a fake channel.

Apply eligibility before the batch limit. Exclude IN_APP, exhausted attempts, disabled or missing policies and channels removed from the policy. Preserve the existing two-minute and ten-minute boundaries, the three-attempt cap and the transactional AlertCorrelationQueue path. Use stable ordering and a controllable clock. Recheck policy validity immediately before dispatch. Keep work bounded even when rows are permanently ineligible.

Use a real repository test plus mocked transports. Cover boundary timestamps, null last-attempt time, ties, policy changes and more than 100 eligible deliveries over successive sweeps. Prove no IN_APP call receives null context and no real messages leave the test environment.
```

## 4A

### Make AI contract tests work on a fresh checkout

```text
Follow the shared instructions in docs/ANTIGRAVITY_NEXT.md. Complete only 4A.

Reproduce the missing classes.json failure in tests/test_ai_feature_contract.py using a temporary copy of tracked source without ai-service/models. Add a small version-controlled taxonomy contract outside the ignored model directory. Verify the 22 unique labels, class order, cat2idx mapping, all feature references, internal routes, Spring endpoints and frontend wrappers. Keep the trained artifact comparison as a separate explicit check when models are provisioned. Prove a swapped class index fails. Do not skip the source contract or generate expectations from the map being tested.

Add the model-independent checks to both .github/workflows/ci.yml and ci-cd.yml and require them before deploy-to-host. Keep the source job lightweight. Document the separate model-backed suite and its prerequisites in tests/README.md. Validate the workflow structure locally and run the source tests with and without the ignored directory in temporary copies. Include newly created source files in the clean-copy verification. Do not upload weights or trigger Actions.
```

## 4B

### Require a real health response before reporting deployment success

```text
Follow the shared instructions in docs/ANTIGRAVITY_NEXT.md. Complete only 4B.

Inspect the health step and changed-service detection in .github/workflows/ci-cd.yml. The API check accepts 404 and 500, and curl's 000 output can be concatenated with another 000 on failure. The change detector inspects only the tip commit. Extract locally testable checks used by the workflow.

Require a successful transport, frontend HTTP 200, and HTTP 200 with JSON status UP at /api/v1/auth/health as defined by AuthController. Report AI readiness separately using a permitted internal check, including degraded classifier and optional Ollama states. Preserve authentication and the supported offline fallback. Bound retries and avoid printing secrets. Compute affected services over the complete push range. If a base revision is unavailable or a manual dispatch has no reliable baseline, rebuild all application services.

Use local fixture servers and a temporary Git repository. Test 200 with correct and incorrect bodies, HTML, redirects, 401, 404, 500, 502, 503, 504, connection failure, timeout and recovery. Include a two-commit push where only the first commit changes shared-lib, a merge and manual dispatch. Validate workflow syntax locally. Do not invoke the actual deploy job or restart host services.
```

## 5A

### Correct the model evaluation split

```text
Follow the shared instructions in docs/ANTIGRAVITY_NEXT.md. Complete only 5A.

Compare train_optimal_model.py and verification/scripts/eval_ai_models.py. The evaluator currently subtracts held-out messages from master and calls the remainder training data, including validation. Extract a deterministic, side-effect-free partition helper shared by training and evaluation. Preserve normalization, deduplication, row order, class mapping, stratification and seed 42. Verify that reconstructed test rows match heldout_test_split.jsonl exactly before labeling results. If they differ, report the mismatch and stop the comparison.

For this revision expect 9,200 train, 1,533 validation and 1,534 test rows. Using the existing template normalizer verify 249/1,197 distinct test templates overlap training and 259/1,197 overlap training plus validation. Compute these values from data. Include pairwise exact and template overlap, OOD overlap, per-class support and separate performance on seen versus unseen templates. Report absent service or timestamp fields explicitly. Preserve all historical reports.

Test a validation-only template, duplicate normalization, mismatched held-out file and deterministic reruns. Write new JSON and Markdown reports to a separate directory. Do not train or change any weights. Distinguish curated benchmark results from production evidence.
```

## 5B

### Keep retraining experiments separate from the active model

```text
Follow the shared instructions in docs/ANTIGRAVITY_NEXT.md. Complete only 5B after 5A.

Review ai-service/retrain_job.py and export_onnx.py before running any code. Both replay and the no-input sample currently draw from master, which includes test rows. Missing OOD results default to 100%, missing held-out evaluation bypasses comparison, and the champion is written before export finishes. Do not run the existing retraining entry point against the working model directory.

Use the partition helper from 5A. Restrict replay to training rows and exclude reserved evaluation examples from incoming training records. Handle conflicting labels explicitly. Require valid, nonempty held-out and OOD evidence. Missing, malformed or nonfinite metrics must block promotion. Make dry-run the safe default with output confined to a separate candidate directory. Stage the complete candidate, calibration and ONNX exports and validate parity before it can be selected. Keep activation explicit, reversible and separate from evaluation.

Test only with temporary miniature artifacts and mocked training/export. Cover missing evidence, leakage, a regression, export failure, interrupted activation, successful candidate validation and rollback. Compare file hashes to show the active bundle is unchanged on dry-run and failure. Report exclusions and rejection reasons without raw telemetry. Do not activate a real model.
```

## 6

### Verify the complete inbox workflow

```text
Follow the shared instructions in docs/ANTIGRAVITY_NEXT.md. Complete only 6.

Extend tests/test_phase2_e2e.py using tests/isolated_stack.py and webdriver_client.py. Keep the existing eight scenarios. Add a two-project owner, an authorized second viewer and an outsider. Prove a webhook burst creates one correlated inbox item, AI Rescue preserves its source and read state, Guided Remediation opens the correct incident, and approval remains required. Verify independent broadcast reads, scoped Mark all, badge refresh, a project switch, an older search hit and a non-GitHub pipeline link. Avoid test-order dependencies and real actions.

Build the current frontend and backend first. Run the isolated suite and the relevant contract, Java, Python and frontend checks. Verify cleanup of only the disposable test resources. Update docs/AUTONOMOUS_PROGRESS.md and the current checkpoint in phase.md with actual evidence, including skips and blockers. Retain historical results as dated records. Separate simulated providers, local integration and live verification. Leave live Kubernetes, Docker remediation, AWS billing, Ollama and production calibration unverified unless direct evidence exists.
```

## Retry a failed check

```text
Stay on the current task in docs/ANTIGRAVITY_NEXT.md. Reproduce the first failing acceptance case in isolation. Identify whether the cause is implementation, fixture or missing infrastructure. Fix the smallest relevant issue and rerun the failing test plus affected neighbors. Preserve test assertions and scope protections. Report the exact remaining blocker if any. Stop before the next task.
```
