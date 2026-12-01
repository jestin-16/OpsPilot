import React, { useCallback, useEffect, useState } from 'react';
import { Boxes, Loader2, RefreshCw } from 'lucide-react';
import { Modal } from '../Modal';
import { Button } from '../Button';
import { ErrorBanner } from './ProjectHeader';
import { errorMessage, projectApi, type ProjectIntegration } from '../../services/projectApi';

interface Props {
  projectId: number;
  integration: ProjectIntegration;
  onClose: () => void;
}

const META_FIELDS = ['type', 'kind', 'region', 'environment', 'shortId', 'version', 'events', 'url', 'endpoint'] as const;

function asText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function statusBadge(item: Record<string, unknown>): string | null {
  for (const key of ['status', 'health', 'state', 'level']) {
    const val = asText(item[key]);
    if (val) return val;
  }
  return null;
}

export const IntegrationResourcesModal: React.FC<Props> = ({ projectId, integration, onClose }) => {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await projectApi.discover(projectId, integration.id);
      setItems(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(errorMessage(err, 'Could not discover resources for this integration'));
    } finally {
      setLoading(false);
    }
  }, [projectId, integration.id]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`${integration.name} resources`}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button variant="secondary" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button onClick={onClose}>Close</Button>
        </div>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-op-muted">
          <Loader2 className="h-4 w-4 animate-spin text-op-accent" />
          Discovering resources…
        </div>
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void load()} />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-op-border bg-op-raised p-8 text-center">
          <Boxes className="mx-auto h-6 w-6 text-op-subtle" />
          <p className="mt-2 text-sm font-medium text-op-muted">No resources discovered yet for this integration.</p>
        </div>
      ) : (
        <ul className="max-h-[420px] divide-y divide-op-border overflow-y-auto rounded-xl border border-op-border bg-op-surface">
          {items.map((item, idx) => {
            const id = asText(item.id);
            const name = asText(item.name) ?? asText(item.title) ?? id ?? `Resource ${idx + 1}`;
            const badge = statusBadge(item);
            const details = META_FIELDS
              .map((key) => {
                const v = asText(item[key]);
                return v ? `${key}: ${v}` : null;
              })
              .filter((v): v is string => v !== null);

            return (
              <li key={id ?? `${name}-${idx}`} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-op-fg">{name}</span>
                    {id && id !== name && (
                      <span className="truncate rounded bg-op-raised px-1.5 py-0.5 font-mono text-[11px] text-op-muted">{id}</span>
                    )}
                  </div>
                  {details.length > 0 && (
                    <p className="mt-1 truncate font-mono text-[11px] text-op-muted">{details.join(' · ')}</p>
                  )}
                </div>
                {badge && (
                  <span className="shrink-0 rounded-full border border-op-border bg-op-raised px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-op-fg">
                    {badge}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
};
