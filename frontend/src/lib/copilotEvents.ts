/**
 * Event bus helper to trigger the Sovereign AI Copilot drawer
 * from anywhere in the OpsPilot frontend (Incidents, Logs, Deployments, Kubernetes).
 */
export const OPEN_COPILOT_EVENT = 'opspilot:open-copilot';
export const TOGGLE_COPILOT_EVENT = 'opspilot:toggle-copilot';

export interface OpenCopilotDetail {
  prompt?: string;
}

export function openAiCopilot(prompt?: string): void {
  if (typeof window === 'undefined') return;
  const event = new CustomEvent<OpenCopilotDetail>(OPEN_COPILOT_EVENT, {
    detail: { prompt },
  });
  window.dispatchEvent(event);
}

export function toggleAiCopilot(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(TOGGLE_COPILOT_EVENT));
}
