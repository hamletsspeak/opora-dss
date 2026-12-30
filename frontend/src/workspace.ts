import type { FlexibleAnalysis } from "./analysisCompat";
import type { Draft } from "./alternativeDraft";
import type { ChatMessage, SessionState } from "./contracts";

export interface Workspace {
  screen: "setup" | "chat" | "results";
  messages: ChatMessage[];
  session: SessionState;
  draft: string;
  own: Draft;
  offerDemo: boolean;
  canAnalyze: boolean;
  sessionConfirmed: boolean;
  altOpen: boolean;
  taskOpen: boolean;
  dirty: boolean;
  activeRowId?: string;
  criteriaOpen?: boolean;
  modelId?: string;
  editBase?: { session: SessionState; screen: "chat" | "results" } | null;
  analysis: FlexibleAnalysis | null;
  explanation: string;
  explanationMeta: {
    source: "llm" | "deterministic";
    provider_notice?: string;
    rejected?: { reason: string } | null;
  } | null;
  lastAudit: { id: string; failed: boolean } | null;
}

// A tab has one active workspace. Never reuse it for another account.
const key = "klar-workspace-v1";
export function clearWorkspace() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Storage unavailable. */
  }
}

export function readWorkspace(owner: string): Workspace | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    const w = saved.workspace;
    if (
      saved.owner === owner &&
      typeof w.draft === "string" &&
      Array.isArray(w.messages) &&
      Array.isArray(w.session.criteria) &&
      Array.isArray(w.own.rows) &&
      Array.isArray(w.own.criteria) &&
      Array.isArray(w.session.alternatives) &&
      Array.isArray(w.session.missing) &&
      (!w.editBase ||
        (w.altOpen &&
          Array.isArray(w.editBase.session.criteria) &&
          Array.isArray(w.editBase.session.alternatives) &&
          (w.editBase.screen === "chat" ||
            (w.editBase.screen === "results" && w.analysis)))) &&
      (!w.analysis || w.analysis.ranking?.length)
    )
      return w;
  } catch {
    /* A corrupt or inaccessible draft must not prevent startup. */
  }
  clearWorkspace();
  return null;
}

export function saveWorkspace(owner: string, workspace: Workspace) {
  if (!workspace.messages.length && !workspace.draft) {
    clearWorkspace();
    return true;
  }
  try {
    sessionStorage.setItem(key, JSON.stringify({ owner, workspace }));
    return true;
  } catch {
    clearWorkspace();
    return false;
  }
}
