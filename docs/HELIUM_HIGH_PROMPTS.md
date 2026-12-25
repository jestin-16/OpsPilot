# OpsPilot Notification Center prompts for Gemini Helium on High

Open the OpsPilot root in Antigravity. Paste one numbered block at a time. Each block points back to the shared instructions here, so you can start a fresh chat between tasks. Check the test results before moving on. If a check fails, use the retry block at the end.

The goal from [Workstream 2](../phase.md#workstream-2--complete-notification-center-coverage) is one inbox for actionable errors. Keep the original logs, metrics and pipeline history available in their tool pages. From an inbox item, a user should be able to see the evidence, request an explanation, open the incident and review a proposed fix.

## Resume at 3A

At this review, prompts 1 and 2 had implementation and passing focused tests in the working tree. The remaining sequence is **3A → 3B → 4A → 4B → 5 → 6 → 7 → 8 → 9**. Use the first unfinished block if the checkout has advanced.

| Verified in focused tests | Remaining gap |
| --- | --- |
| Structured alert types select the inbox tab, including when the message mentions another tool. | New producers still need to generate those alerts. |
| Project webhook logs use batch ingestion, masking, capped classification and live delivery. | The scheduled evaluator only iterates Docker sources and exits early when there are none. |

To start in Antigravity, paste the block under 3A or use this shortcut and change the task ID on each subsequent turn.

```text
Read docs/HELIUM_HIGH_PROMPTS.md in the OpsPilot checkout. Follow Shared instructions and complete only task 3A. Implement and run the tests now. Report evidence against each acceptance case and stop before the next task.
```

## Shared instructions

- Work in the current OpsPilot checkout. Inspect `git status --short` and relevant diffs first. Preserve existing edits and untracked files, especially the AI, log ingestion and UI work. Do not reset, stash, stage, commit, push or deploy. Leave secrets, datasets and model artifacts alone.
- Read the named Workstream 2 row in `phase.md` and trace the code that actually runs. Implement only the requested block. If a requirement already works, prove it with a test and fill only the remaining gaps. Continue through implementation and verification in this turn.
- Start with a regression case. Use local fixtures, mock providers and a controllable clock where needed. No real webhook deliveries, cloud calls, cluster changes, external notifications or remediation execution. Preserve authorization and redact sensitive evidence before storage, AI requests and display.
- Run affected tests. From the root, use `(cd backend && ./mvnw -B -pl core-service -am test)` or substitute `observability-service`. Include both consumers for shared changes. For a focused run, add `-Dtest=TestName,OtherTestName -Dsurefire.failIfNoSpecifiedTests=false` using actual test class names and verify that the intended tests ran. For UI changes use `(cd frontend && npm test -- NotificationCenter)` with the relevant test names, then `(cd frontend && npm run lint && npm run build)`.
- Review your diff. End with the behavior changed, files you edited, commands and actual pass/fail/skip counts, and any unverified acceptance criteria. Separate existing failures from regressions. Stop after this block.

## 1. Route alerts to the correct tab · W2.1

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Implement W2.1 across InAppNotificationChannel.deliver, ErrorNotificationAiService and NotificationCenter.tsx classifyTool.

Reproduce a DOCKER notification with the message "GitHub pipeline restarted a pod" landing in the wrong tab. Make the structured event decide the saved source and a recognized sourceType decide the tab and destination. Use the exact W2.1 mapping in phase.md. Preserve legacy inference when a source is missing or unknown. Keep project, incident, run links and cooldown behavior intact.

Check canonicalToolName carefully. The substring CI occurs inside INCIDENT. Ensure canonical values survive enrichment and re-analysis unchanged while supported CI aliases still work.

Add parameterized Java coverage for every W2.1 event, including neutral messages and the no-enrichment path. Extend NotificationCenter.test.tsx for each tab, contradictory text, a legacy item, grouping and correct links. Run the affected tests and return the event → saved source → tab table.
```

## 2. Get webhook logs into storage and live streams · W2.2, part 1

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Implement the ingestion half of W2.2 only.

Trace GenericWebhookIngestController, FieldMappingService, LogMapper, LogIngestService and LogHub. Replace direct saves for project-owned sources with the existing batch ingest path. Keep authentication, public and legacy source IDs, field mappings, timestamps, levels and the response contract. Resolve ownership from the configured source. Do not assume a log source ID is an integration ID. Preserve safe handling for sources without a project.

Test a single JSON object, a JSON array, pretty-printed JSON and ordinary NDJSON beginning with "{". Cover malformed lines, inactive sources, auth failure and unavailable classification. Preserve the existing severe-entry cap. Prove each accepted entry produces one masked stored row and one matching live event with the same ID and AI metadata when available. Make asynchronous tests deterministic and avoid logging raw payloads. Leave alert generation for the next task.
```

## 3A. Count errors across webhook requests and queue one alert · W2.2

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Implement W2.2 burst detection only, ending at the persistent alert queue. Preserve the existing GenericWebhookIngestController ingestion path.

Start with a failing test. With no Docker sources and Loki disabled, an active project webhook receives four ERROR logs, then a FATAL log on a second request within five minutes. With the V10 default rule, the first scan must queue nothing and the second must persist one ACTIVE REPEATED_ERROR_LOGS alert with correlationPending=true. A repeat scan must leave one alert.

Inspect LogMetricAlertEvaluator.evaluateRules and its early return, LogSourceRepository, LogMapper, LogEntity, LogRepository and AlertEvaluator.queueAlert. Evaluate active project-owned WEBHOOK sources independently of Docker. Use a bounded database count over committed rows by project, source_type=WEBHOOK, exact metadata.logSourceId and configured time window. Metadata is serialized TEXT. integrationId is null and providerSource on LogEntity is transient. Never group by service name alone. Use a resource key such as webhook:42 to avoid collisions with numeric Docker IDs.

Count ERROR, FATAL and CRITICAL regardless of AI availability or the five-entry enrichment cap. Honor enabled rule scope, threshold, time window, active alerts and cooldown. Do not send notifications directly. Test source IDs 7 and 70, another project, Docker ID 7, WARN, expired and future events, a disabled source/rule, custom thresholds and repeated scans. Exercise the actual count query against a local test database where available. Report any database behavior left untested.
```

## 3B. Verify delivery from the pending alert to the inbox · W2.2

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Finish W2.2 using the alert produced by 3A. Trace the scheduled consumer, AlertCorrelationQueue.consume, IncidentCorrelationService, NotificationDispatcher.processInboxAlert, InAppNotificationChannel and NotificationService. Start with QueuedAlertNotificationTest and related tests. Reuse the existing delivery path. Fix only gaps demonstrated by your tests.

Using local fixtures and an enabled IN_APP policy, prove one pending webhook burst creates or joins the correct incident and yields exactly one SYSTEM_ALERT with sourceType SYSTEM_LOGS, the correct projectId and incidentId, and useful redacted evidence. Include source, observed count and window where available. Never invent a root cause. Verify the no-AI fallback and ensure users outside the project cannot list or re-analyze the notice.

Test replay, disabled policies, two separate projects, and a failed delivery followed by retry. Preserve transaction rollback and inbox-only dispatch. No external sends. Use the real queue and database transaction where possible. Clearly label any mocked boundaries. Return a trace of fixture IDs from source through alert, incident and notice.
```

## 4A. Resolve CI webhook ownership and outcomes · W2.3

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Implement the project resolution and status handling half of W2.3 in WebhookController. Preserve GitHub signature and GitLab token checks.

Trace both findByRepositoryName(...).stream().findFirst() calls and the unscoped findByExternalRunId lookup. Match the full provider repository identity against configured projects when available. Handle ambiguous or missing matches safely. Never update another project's run or create an unscoped project notice. Keep authenticated activity history for valid matches.

GitHub currently treats every completed non-success conclusion as FAILED. GitLab stores RECEIVED even for pipeline events. Reuse existing status conventions and distinguish actual failures and timeouts from skipped, neutral, canceled, pending, unknown and successful outcomes. Use provider, project, repository and run identity to handle retries without merging unrelated runs. Avoid duplicate failure analysis.

Extend GitHubWebhookAuthTest and add GitLab fixtures. Include identical repository names under different owners, matching external IDs across projects, invalid credentials, redelivery, push, PR and terminal outcomes. Confirm that only observed failures qualify for diagnosis. Leave inbox presentation for 4B.
```

## 4B. Deliver a single actionable CI diagnosis · W2.3

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Finish W2.3 using the project-scoped runs from 4A. Trace WebhookController, PipelineAiAnalysisService.analyzeAndNotify and ensureNotification, ErrorNotificationAiService, NotificationCenter.tsx and PipelineDetail.tsx.

Reuse the existing run diagnosis path for actual failures. Remove generic SYSTEM_ALERT noise for ordinary pushes while retaining activity history. Do not duplicate an existing diagnosis on retries. Persist the project, recipient, provider, internal run ID and redacted diagnosis or clearly labeled fallback. Keep GitHub and GitLab on the CI/CD tab. The drawer currently links both providers to GitHub. Verify GitHub links and route GitLab to the supported internal run view, such as /pipelines/{runId}, using the internal ID.

Test a failed run delivered twice, AI timeout, normal push, PR, successful and canceled runs, and an inaccessible project. Prove that a failed run produces one actionable notification, that its link opens the right run, and that routine activity creates no failure alert. Run backend and frontend tests.
```

## 5. Notify on failed Blackbox probes · W2.4, part 1

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Implement only the Blackbox probe half of W2.4.

Trace BlackboxMonitoring.tsx → api.probeUrl → BlackboxController → BlackboxService. Pass the selected project as an optional parameter while preserving AbortSignal and existing callers. Authorize the project before probing. Keep public-target validation. Unscoped probes may return results but must not create shared alerts. Cancel or ignore stale responses after a project change.

Use the final probe result to emit an enriched BLACKBOX notice for an unreachable target or HTTP 5xx. Inspect the difference between success, probeSuccess and the HTTP status. Keep rejected targets and missing measurements distinct from observed outages. Deduplicate by project and safe target identity during the cooldown. Keep credentials and sensitive query parameters out of evidence and links.

Mock the probe provider. Test healthy, 404, 503, unreachable, rejected target, denied access, absent project, repeats, cooldown expiry and identical targets in different projects. Verify the Blackbox tab and destination. Leave SLO breach delivery for the next task.
```

## 6. Link SLO breaches to incidents · W2.4, part 2

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Implement the SLO half of W2.4 in SloService.recordAttributedBreach and its notification path.

Trace both metric and probe evaluations. Emit one SLO_BREACH notification only when a new attribution row is inserted. Preserve the existing 15-minute suppression per objective and breach type. Carry projectId, attributedIncidentId when available, observed value, target, units and time. Use BLACKBOX for probe objectives and PROMETHEUS otherwise. Confirm the inbox opens the right Blackbox or Operations view.

Keep the breach record durable when AI enrichment is unavailable. Never manufacture an incident ID or turn missing observations into zero. Extend SloServiceTest and relevant inbox tests for both sources, repeat evaluations, a new breach after the window, separate projects, no matching incident, unavailable AI and healthy samples. Show the saved fields for one synthetic example.
```

## 7. Detect failing Kubernetes pods automatically · W2.5

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Implement W2.5 with a bounded, read-only scheduled check in core-service.

Inspect KubernetesIntegrationAdapter, KubernetesService, KubernetesConnector, KubernetesPodWatcher, enabled alert rules and the existing queue. Reuse project-scoped observations where possible. Avoid a second notification path for the same event. Run only for enabled Kubernetes configurations with unambiguous project and namespace ownership. One unavailable cluster must not stop other checks.

Detect current CrashLoopBackOff, OOMKilled and Failed conditions. Distinguish an old termination on a recovered pod from a new failure. Verify which rule names actually exist in migrations and support the seeded POD_CRASHED rule while retaining the specific reason. Deduplicate repeated observations using project, cluster, namespace and pod identity. Route through alert correlation to a KUBERNETES notice with incident context.

Use mocked pod snapshots and a controlled clock. Test disabled mode, healthy and recovered pods, all three failure types, repeated scans, a genuinely new failure, cross-project isolation and provider timeout. Prove the check works without opening a UI. Document the enablement settings and polling interval.
```

## 8. Open Guided Remediation directly from an alert · W2.6

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Implement W2.6 in NotificationCenter.tsx and IncidentManagement.tsx using the existing GuidedRemediation component.

Show “Open Guided Remediation” only for a selected notice with projectId and incidentId. Keep Investigate incident and Fix with AI Copilot. Extend the existing /incidents?incident=9&project=42 route with a section=remediation parameter. Once the matching authorized incident loads, open the existing drawer and bring the remediation heading into keyboard focus and view. Respect reduced motion. Clear the section when closing or selecting another incident.

Do not create a second drawer, submit a proposal, approve or execute anything on navigation. Preserve the existing permission and approval flow. Test direct URL loading, delayed data, missing IDs, denied or mismatched projects, project switching, ordinary investigation links and browser back navigation. Assert zero execution requests. Run NotificationCenter and IncidentManagement tests plus frontend lint and build.
```

## 9. Verify the entire inbox workflow · Workstream 2 exit check

```text
Read Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Verify W2.1 through W2.6 against the current code. Start from the existing tests and add only missing regression coverage. Use isolated fixtures. Keep live integrations and infrastructure actions disabled.

Trace one webhook burst from submitted logs through stored masked entries, queued alert, correlated incident, notification API, inbox filter and Guided Remediation focus. Exercise re-analysis with the AI service mocked available and unavailable. Repeat with a user denied access to the project. Verify that duplicate deliveries do not create extra failure notices and that no remediation runs.

Run (cd backend && ./mvnw -B test) and (cd frontend && npm run lint && npm run build && npm test). Use the existing browser harness if a safe local fixture stack is available. Distinguish browser evidence from component tests and mocked service boundaries. Fix regressions introduced by these tasks and rerun affected checks.

Return a W2.1–W2.6 table with PASS, FAIL or UNVERIFIED, test names and gaps. Update only the Workstream 2 checkpoint in phase.md to reflect demonstrated results. Identify the first remaining blocker or the next Workstream 3 task. Stop before changing thresholds, starting production services or deploying.
```

## Retry a failed check in the same chat

```text
Stay on the current numbered task and follow Shared instructions in docs/HELIUM_HIGH_PROMPTS.md. Reproduce the first failed acceptance case with the smallest relevant test. Trace the actual values across the failing boundary. Fix the cause without weakening assertions, skipping tests or discarding existing work. Rerun the focused test and affected suite. Report the before/after evidence and any remaining blocker. Do not start the next task.
```
