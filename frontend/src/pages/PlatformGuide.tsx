import React from 'react';
import { SidebarLayout } from '../components/SidebarLayout';
import {
  BookOpen,
  PlusCircle,
  FolderGit2,
  Terminal,
  FileCode,
  Boxes,
  GitBranch,
  Bot,
  Activity,
  CheckCircle2,
  Layers
} from 'lucide-react';

export const PlatformGuide: React.FC = () => {
  return (
    <SidebarLayout>
      <div className="p-8 max-w-7xl mx-auto space-y-8 bg-op-canvas wrap-anywhere">
        {/* Header */}
        <div className="flex flex-wrap justify-between items-center gap-4 border-b border-op-border pb-6">
          <div>
            <div className="flex items-center gap-3">
              <BookOpen className="w-6 h-6 text-op-sage" />
              <h1 className="text-2xl font-bold text-op-fg">Platform guide & project setup note</h1>
            </div>
            <p className="text-sm text-op-muted mt-1">
              Complete reference on how OpsPilot works, how to register new projects, and repository setup guidelines
            </p>
          </div>
          <span className="px-3.5 py-1.5 bg-op-sage-soft text-op-sage border border-op-border-strong rounded-lg text-xs font-semibold">
            Documentation v1.0
          </span>
        </div>

        {/* Section 1: How OpsPilot Works */}
        <div className="bg-op-surface border border-op-border rounded-xl p-6 shadow-sm space-y-6">
          <div className="flex items-center gap-3 border-b border-op-border pb-4">
            <div className="w-8 h-8 rounded-lg bg-op-sage-soft flex items-center justify-center text-op-sage">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-op-fg">1. How OpsPilot works</h2>
              <p className="text-xs text-op-muted">Unified Internal Developer Platform workflow architecture</p>
            </div>
          </div>

          <div className="grid grid-cols-1 @min-[840px]:grid-cols-3 gap-6">
            <div className="bg-op-canvas p-4 rounded-xl border border-op-border space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-op-sage uppercase tracking-wider">
                <FolderGit2 className="w-4 h-4" />
                <span>Phase 1 & 2: Core Platform</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                Registers microservice projects, enforces RBAC, and manages deployment lifecycles (`Draft` → `Building` → `Deploying` → `Running`), automatically provisioning Docker containers and Minikube Kubernetes pods.
              </p>
            </div>

            <div className="bg-op-canvas p-4 rounded-xl border border-op-border space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-sky-700 uppercase tracking-wider">
                <Activity className="w-4 h-4" />
                <span>Phase 3 & 4: Observability & CI/CD</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                Aggregates Actuator system metrics (CPU, Memory, Requests), ingests structured JSON logs, delivers real-time Kafka notifications, and processes GitHub Actions webhook events.
              </p>
            </div>

            <div className="bg-op-canvas p-4 rounded-xl border border-op-border space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-violet-700 uppercase tracking-wider">
                <Bot className="w-4 h-4" />
                <span>Phase 5: AI Diagnostic Engine</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                Uses a timestamp proximity correlation algorithm to match deployment timestamps against container error logs, producing high-confidence root-cause diagnoses and remediation steps.
              </p>
            </div>
          </div>
        </div>

        {/* Section 2: How to Add a New Project */}
        <div className="bg-op-surface border border-op-border rounded-xl p-6 shadow-sm space-y-6">
          <div className="flex items-center gap-3 border-b border-op-border pb-4">
            <div className="w-8 h-8 rounded-lg bg-op-sage-soft flex items-center justify-center text-op-sage">
              <PlusCircle className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-op-fg">2. How to add a new project</h2>
              <p className="text-xs text-op-muted">Step-by-step instructions for registering microservices in the platform</p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-start gap-3 p-3 sm:p-4 rounded-lg bg-op-canvas border border-op-border">
              <span className="w-6 h-6 rounded-full bg-op-sage text-op-surface text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <div>
                <h3 className="text-xs font-bold text-op-fg">Navigate to Projects page</h3>
                <p className="text-xs text-op-muted mt-0.5">
                  Click on **Projects** in the left sidebar menu (or go to URL `/projects`).
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 p-3 sm:p-4 rounded-lg bg-op-canvas border border-op-border">
              <span className="w-6 h-6 rounded-full bg-op-sage text-op-surface text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <div>
                <h3 className="text-xs font-bold text-op-fg">Click "+ New project"</h3>
                <p className="text-xs text-op-muted mt-0.5">
                  Click the **`+ New project`** button at the top right of the Projects header.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 p-3 sm:p-4 rounded-lg bg-op-canvas border border-op-border">
              <span className="w-6 h-6 rounded-full bg-op-sage text-op-surface text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <div>
                <h3 className="text-xs font-bold text-op-fg">Fill in project metadata</h3>
                <div className="mt-2 space-y-1.5 text-xs text-op-fg font-mono bg-op-surface p-3 rounded border border-op-border-strong">
                  <div>• <strong>Project Name</strong>: e.g. <span className="text-op-sage">Order Gateway</span> or <span className="text-op-sage">Payment Engine</span></div>
                  <div>• <strong>Repository URL</strong>: e.g. <span className="text-sky-700">https://github.com/opspilot/order-gateway</span></div>
                  <div>• <strong>Description</strong>: Short summary of application functionality</div>
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3 p-3 sm:p-4 rounded-lg bg-op-canvas border border-op-border">
              <span className="w-6 h-6 rounded-full bg-op-sage text-op-surface text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                4
              </span>
              <div>
                <h3 className="text-xs font-bold text-op-fg">Trigger deployment pipeline</h3>
                <p className="text-xs text-op-muted mt-0.5">
                  Once created, click **`Trigger deployment`** on your project card, choose environment (`Production` or `Staging`), enter version tag (`v1.0.0`), and launch!
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Section 3: What Should Be Included in That Project */}
        <div className="bg-op-surface border border-op-border rounded-xl p-6 shadow-sm space-y-6">
          <div className="flex items-center gap-3 border-b border-op-border pb-4">
            <div className="w-8 h-8 rounded-lg bg-op-sage-soft flex items-center justify-center text-op-sage">
              <FileCode className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-op-fg">3. What should be included in the project repository</h2>
              <p className="text-xs text-op-muted">Required repository structure and configuration manifests</p>
            </div>
          </div>

          <div className="grid grid-cols-1 @min-[670px]:grid-cols-2 gap-6">
            <div className="p-4 rounded-xl border border-op-border bg-op-canvas space-y-3">
              <div className="flex items-center gap-2 font-bold text-xs text-op-fg">
                <FileCode className="w-4 h-4 text-op-sage" />
                <span>1. Application Source Code</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                Standard microservice application (Java/Spring Boot, Node.js, Python, Go, etc.) implementing core business APIs.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-op-border bg-op-canvas space-y-3">
              <div className="flex items-center gap-2 font-bold text-xs text-op-fg">
                <Terminal className="w-4 h-4 text-sky-700" />
                <span>2. Dockerfile</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                Container build specification. OpsPilot automatically tags and tracks built images following the naming convention:<br />
                <code className="text-[11px] font-mono text-sky-700 bg-op-surface px-2 py-0.5 rounded border border-op-border block mt-1">
                  opspilot/&lt;project-name-slug&gt;:&lt;version&gt;
                </code>
              </p>
            </div>

            <div className="p-4 rounded-xl border border-op-border bg-op-canvas space-y-3">
              <div className="flex items-center gap-2 font-bold text-xs text-op-fg">
                <Boxes className="w-4 h-4 text-op-sage" />
                <span>3. Kubernetes Manifests (`k8s.yaml`)</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                Pod resource requests & limits specs for Minikube cluster scheduling:<br />
                • <strong>CPU</strong>: Request `125m`, Limit `250m`<br />
                • <strong>Memory</strong>: Request `256Mi`, Limit `512Mi`
              </p>
            </div>

            <div className="p-4 rounded-xl border border-op-border bg-op-canvas space-y-3">
              <div className="flex items-center gap-2 font-bold text-xs text-op-fg">
                <GitBranch className="w-4 h-4 text-violet-700" />
                <span>4. GitHub Actions Webhook</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                Webhook URL in GitHub Repo Settings → Webhooks:<br />
                <code className="text-[11px] font-mono text-violet-700 bg-op-surface px-2 py-0.5 rounded border border-op-border block mt-1">
                  http://&lt;opspilot-host&gt;:8080/api/webhooks/github
                </code>
              </p>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-op-sage-soft border border-op-border-strong flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-op-sage shrink-0 mt-0.5" />
            <div className="text-xs text-op-sage leading-relaxed">
              <strong>Structured JSON Logging Rule:</strong> Ensure your application logs severity levels (`INFO`, `WARN`, `ERROR`). When an error occurs, the <strong>OpsPilot AI Assistant</strong> correlates error timestamps with deployment execution times to generate automated root-cause diagnoses.
            </div>
          </div>
        </div>

        {/* Section 4: Whitebox Monitoring */}
        <div className="bg-op-surface border border-op-border rounded-xl p-6 shadow-sm space-y-6">
          <div className="flex items-center gap-3 border-b border-op-border pb-4">
            <div className="w-8 h-8 rounded-lg bg-op-sage-soft flex items-center justify-center text-op-sage">
              <Activity className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-op-fg">4. Whitebox Monitoring</h2>
              <p className="text-xs text-op-muted">Internal system metrics, application performance, and diagnostic tracing</p>
            </div>
          </div>

          <div className="grid grid-cols-1 @min-[670px]:grid-cols-2 gap-6">
            <div className="p-4 rounded-xl border border-op-border bg-op-canvas space-y-3">
              <div className="flex items-center gap-2 font-bold text-xs text-op-fg">
                <Activity className="w-4 h-4 text-op-sage" />
                <span>1. Spring Boot Actuator Metrics</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                Applications expose internal state via `/actuator/metrics`. OpsPilot continuously polls this to track memory usage, CPU load, and thread pools to detect resource exhaustion before it causes a crash.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-op-border bg-op-canvas space-y-3">
              <div className="flex items-center gap-2 font-bold text-xs text-op-fg">
                <Layers className="w-4 h-4 text-sky-700" />
                <span>2. Distributed Tracing</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                By integrating Micrometer and Zipkin, trace IDs are propagated across microservice boundaries. This allows you to track a single request from the API Gateway all the way down to database queries.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-op-border bg-op-canvas space-y-3">
              <div className="flex items-center gap-2 font-bold text-xs text-op-fg">
                <Terminal className="w-4 h-4 text-op-sage" />
                <span>3. Log Aggregation</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                Application logs are ingested centrally. OpsPilot correlates log severity spikes with deployment events and utilizes AI to determine root causes for unhandled exceptions.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-op-border bg-op-canvas space-y-3">
              <div className="flex items-center gap-2 font-bold text-xs text-op-fg">
                <CheckCircle2 className="w-4 h-4 text-violet-700" />
                <span>4. Health Endpoints</span>
              </div>
              <p className="text-xs text-op-muted leading-relaxed">
                The `/actuator/health` endpoint provides readiness and liveness probes for Kubernetes. OpsPilot leverages this to understand if dependencies (like Databases or Kafka) are down.
              </p>
            </div>
          </div>
        </div>
      </div>
    </SidebarLayout>
  );
};
