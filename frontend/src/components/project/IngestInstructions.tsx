import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { ingestUrl, WEBHOOK_GUIDES, webhookUrl } from '../../lib/urls';

const CopyButton: React.FC<{ text: string; label?: string }> = ({ text, label = 'Copy' }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // clipboard can be blocked; the text is still selectable
        }
      }}
      className="inline-flex items-center gap-1 rounded-md border border-op-border bg-op-surface px-2 py-1 text-[11px] font-semibold text-op-muted transition-colors hover:border-op-border-strong hover:text-op-fg"
    >
      {copied ? <Check className="h-3 w-3 text-op-sage" /> : <Copy className="h-3 w-3" />}
      {copied ? 'Copied' : label}
    </button>
  );
};

export const CodeBlock: React.FC<{ title: string; code: string }> = ({ title, code }) => (
  <div className="rounded-lg border border-op-border bg-op-raised">
    <div className="flex items-center justify-between border-b border-op-border px-3 py-1.5">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-op-muted">{title}</span>
      <CopyButton text={code} />
    </div>
    <pre className="overflow-x-auto p-3 text-xs leading-5 text-op-fg font-mono"><code>{code}</code></pre>
  </div>
);

/** Shared webhook endpoint URL and provider setup instructions for GITHUB, GITLAB, and SENTRY. */
export const WebhookInstructions: React.FC<{
  projectId: number;
  integrationId: number;
  provider: string;
  urlTitle?: string;
}> = ({ projectId, integrationId, provider, urlTitle = 'Webhook URL' }) => {
  const guide = WEBHOOK_GUIDES[provider] ?? WEBHOOK_GUIDES.GITHUB;
  return (
    <div className="space-y-3">
      <p className="text-sm text-op-muted">{guide.summary}</p>
      <CodeBlock title={urlTitle} code={webhookUrl(projectId, integrationId, provider)} />
      {guide.headerNote && <p className="text-xs text-op-subtle">{guide.headerNote}</p>}
    </div>
  );
};

/** How to ship logs to an APP_LOGS integration. `token` is only known right after creation. */
export const AppLogsInstructions: React.FC<{ projectId: number; token?: string; prefix?: string }> = ({ projectId, token, prefix }) => {
  const shown = token ?? (prefix ? `${prefix}…` : '<ingest token>');
  const url = ingestUrl(projectId);
  const curl = `curl -X POST '${url}' \\\n  -H 'Authorization: Bearer ${shown}' \\\n  -H 'Content-Type: application/json' \\\n  -d '[{"level":"ERROR","message":"payment failed","order_id":"A-1042"}]'`;
  const django = `# settings.py: ship Django logs to OpsPilot\nimport logging, requests\n\nclass OpsPilotHandler(logging.Handler):\n    def emit(self, record):\n        try:\n            requests.post(\n                "${url}",\n                headers={"Authorization": "Bearer ${shown}"},\n                json=[{"level": record.levelname, "message": self.format(record),\n                       "logger": record.name}],\n                timeout=2,\n            )\n        except Exception:\n            pass  # never let logging break the app\n\nLOGGING = {"version": 1, "handlers": {"opspilot": {"class": "myapp.logging.OpsPilotHandler"}},\n           "root": {"handlers": ["opspilot"], "level": "INFO"}}`;
  return (
    <div className="space-y-3">
      <CodeBlock title="curl" code={curl} />
      <CodeBlock title="Django (Python)" code={django} />
      <p className="text-xs text-op-muted">
        Accepts a JSON object, a JSON array, <code>{'{"logs": [...]}'}</code>, NDJSON, or plain text (one line per entry). Up to 1,000 entries per request.
        Fields: <code>message</code>, <code>level</code>, <code>timestamp</code>; any other simple field becomes searchable metadata.
      </p>
    </div>
  );
};

export { CopyButton };
