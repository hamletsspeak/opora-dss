import type { Issue } from "./alternativeDraft";
export class FieldError extends Error {
  issue: Issue;
  constructor(issue: Issue) { super(issue.message); this.issue = issue; }
}
const server = (import.meta.env.VITE_API_URL ?? "").trim().replace(/\/+$/, "");
const base = server.endsWith("/api") ? server : server + "/api";

export type Quota =
  | { kind: "free" | "paid"; remaining: number; limit: number }
  | { kind: "unlimited"; remaining: null; limit: null };

export interface Profile {
  id: string;
  email: string;
  quota: Quota;
  billing: {
    status: "unavailable" | "inactive" | "pending" | "active" | "cancelled" | "expired";
    validUntil: string | null;
    offer: { price: number; currency: "RUB"; period: string; limit: number } | null;
  };
}

const expired = "Сессия истекла. Войдите снова.";
const unavailable = "Не удалось связаться с сервером. Проверьте подключение и повторите запрос.";
const counted = /^\/(?:analyze|audit|v1\/(?:runs|experiments\/(?:batch|[^/]+\/repeat)))$/;
const modelCall = /^\/(?:chat|v1\/(?:problems\/formalize|llm-benchmark|llm\/health|experiments\/[^/]+\/explain))$/;

function validQuota(value: Quota | undefined): value is Quota {
  if (value?.kind === "unlimited") return value.remaining === null && value.limit === null;
  return !!value && Number.isSafeInteger(value.remaining) && value.remaining >= 0 &&
    Number.isSafeInteger(value.limit) && value.limit >= value.remaining &&
    (value.kind === "free" || value.kind === "paid");
}

async function send(
  path: string,
  body?: string,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
) {
  try {
    return await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
      body,
      signal,
      cache: "no-store",
    });
  } catch {
    throw new Error(signal?.aborted ? expired : unavailable);
  }
}

async function json<T>(response: Response): Promise<T> {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Сервер вернул неожиданный ответ. Повторите запрос позже.");
  }
  return response.json().catch(() => {
    throw new Error("Ответ сервера получен не полностью. Повторите запрос.");
  });
}

export async function publicApi<T>(path: "/auth/config" | "/auth/local", body?: unknown) {
  const response = await send(path, JSON.stringify(body), {}, AbortSignal.timeout(15000));
  if (!response.ok) throw new Error("Вход временно недоступен. Попробуйте ещё раз.");
  return json<T>(response);
}

export type Credential = string | ((skipCache: boolean) => Promise<string | null>);

interface Callbacks {
  onExpired: () => void;
  onProfile: (profile: Profile) => void;
}

// Keep only a digest and a UUID in this tab, never the input or the report.
// An interrupted response may already have been charged by the server.
async function operationKey(owner: string, path: string, body: string) {
  const bytes = new TextEncoder().encode(`${owner}\n${path}\n${body}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "klar-operation:" + Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Each verified session owns its requests, pending retries and response handlers.
// A late file read or a token refresh cannot send the previous user's data as a new user.
export class AccountApi {
  private readonly controller = new AbortController();
  private readonly callbacks: Callbacks;
  private readonly retries = new Map<string, string>();
  private credential: Credential;
  private renewing?: Promise<string | null>;
  private profile?: Profile;
  private revision = 0;

  constructor(credential: Credential, callbacks: Callbacks) {
    this.credential = credential;
    this.callbacks = callbacks;
  }

  dispose() {
    this.controller.abort();
    this.credential = "";
    this.profile = undefined;
    this.retries.clear();
  }

  private publish(profile: Profile) {
    this.controller.signal.throwIfAborted();
    this.revision++;
    this.profile = profile;
    this.callbacks.onProfile(profile);
  }

  refreshProfile = async () => {
    const revision = ++this.revision;
    const profile = await this.api<Profile>("/me");
    if (revision !== this.revision) return;
    if (!profile?.id || !profile.email || !validQuota(profile.quota) || !profile.billing) {
      throw new Error("Не удалось проверить профиль. Повторите запрос.");
    }
    if (this.profile && profile.id !== this.profile.id) {
      this.callbacks.onExpired();
      throw new Error(expired);
    }
    this.publish(profile);
  };

  private async request(path: string, body?: string, key?: string) {
    const { signal } = this.controller;
    const attempt = (token: string | null) => {
      signal.throwIfAborted();
      if (!token) {
        this.callbacks.onExpired();
        throw new Error(expired);
      }
      return send(path, body, {
        Authorization: `Bearer ${token}`,
        ...(key && { "Idempotency-Key": key }),
      }, signal);
    };
    const credential = this.credential;
    let response = await attempt(typeof credential === "string" ? credential : await credential(false));
    if (response.status === 401 && typeof credential === "function" && !signal.aborted) {
      this.renewing ??= credential(true).finally(() => { this.renewing = undefined; });
      response = await attempt(await this.renewing);
    }
    signal.throwIfAborted();
    if (response.status === 401) {
      this.callbacks.onExpired();
      throw new Error(expired);
    }
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      if (response.status === 402 && this.profile && validQuota(data?.quota)) {
        this.publish({ ...this.profile, quota: data.quota });
        throw new Error("Недостаточно сравнений для этой операции. Данные сохранены в форме.");
      }
      if (response.status === 429) throw new Error("Слишком много запросов. Попробуйте чуть позже.");
      const details = data?.issues ?? data?.details ?? data?.errors;
      if (path === "/alternatives" && Array.isArray(details?.[0]?.path)) throw new FieldError(details[0]);
      throw new Error([
        typeof data?.error === "string" ? data.error : "Сервер не смог выполнить запрос. Попробуйте ещё раз.",
        details && JSON.stringify(details),
      ].filter(Boolean).join("\n"));
    }
    return response;
  }

  api = async <T>(path: string, body?: unknown): Promise<T> => {
    const encoded = JSON.stringify(body);
    const endpoint = path.split("?")[0];
    let operation: string | undefined;
    let key: string | undefined;
    if (encoded !== undefined && (counted.test(endpoint) || modelCall.test(endpoint))) {
      if (!this.profile || this.profile.quota.remaining === 0) throw new Error("Доступных сравнений не осталось.");
      if (counted.test(endpoint)) {
        operation = await operationKey(this.profile.id, endpoint, encoded);
        this.controller.signal.throwIfAborted();
        key = this.retries.get(operation);
        try {
          key ??= sessionStorage.getItem(operation) ?? undefined;
        } catch { /* Storage can be disabled. */ }
        key ??= crypto.randomUUID();
        this.retries.set(operation, key);
        try {
          sessionStorage.setItem(operation, key);
        } catch { /* Retain the key in memory. */ }
      }
    }
    const response = await this.request(path, encoded, key);
    const data = await json<T & { quota?: Quota }>(response);
    this.controller.signal.throwIfAborted();
    if (operation && this.profile) {
      if (!validQuota(data?.quota)) {
        throw new Error("Сервер не подтвердил остаток сравнений. Проверьте историю и повторите запрос.");
      }
      this.retries.delete(operation);
      try {
        sessionStorage.removeItem(operation);
      } catch { /* In-memory key already removed. */ }
      this.publish({ ...this.profile, quota: data.quota });
    }
    return data;
  };

  apiText = async (path: string) => {
    const text = await (await this.request(path)).text();
    this.controller.signal.throwIfAborted();
    return text;
  };

  downloadResult = async (
    kind: "audit" | "experiment",
    id: string,
    format: "pdf" | "json" | "csv",
  ) => {
    const prefix = kind === "audit" ? "/audit/" : "/v1/experiments/";
    const response = await this.request(
      prefix + encodeURIComponent(id) + "/export?format=" + format,
    );
    const file = await response.blob();
    this.controller.signal.throwIfAborted();
    const expected = {
      pdf: "application/pdf",
      json: "application/json",
      csv: "text/csv",
    }[format];
    if (!file.type.includes(expected))
      throw new Error("Сервер вернул файл в неожиданном формате.");
    saveFile("klar-" + id + "." + format, file);
  };
}

export function saveFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
