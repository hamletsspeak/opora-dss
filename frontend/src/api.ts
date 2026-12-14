const server = (import.meta.env.VITE_API_URL ?? "").trim().replace(/\/+$/, "");
const base = server.endsWith("/api") ? server : server + "/api";
let token = "";
let workspace = "";

export function setApiToken(value: string) {
  token = value.trim();
}

// Only this opaque key and visual preferences live in browser storage.
function historyKey() {
  if (workspace) return workspace;
  const key = "klar-workspace";
  try {
    const saved = localStorage.getItem(key);
    if (saved && /^[0-9a-f]{64}$/.test(saved)) return (workspace = saved);
  } catch {
    /* private browsing */
  }
  workspace = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  try {
    localStorage.setItem(key, workspace);
  } catch {
    /* tab lifetime */
  }
  return workspace;
}

async function send(path: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (path === "/analyze" || path.startsWith("/audit") || path.startsWith("/v1/"))
    headers["X-Klar-Workspace"] = historyKey();
  let response: Response;
  try {
    response = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Сервер недоступен. Проверьте подключение и адрес API.");
  }
  if (!response.ok) {
    if (response.status === 401)
      throw new Error(
        "Введите токен в меню «Доступ к API» и повторите запрос.",
      );
    const data = await response.json().catch(() => null);
    const details = data?.issues ?? data?.details ?? data?.errors;
    throw new Error(
      [
        data?.error ?? "Ошибка сервера (HTTP " + response.status + ")",
        details && JSON.stringify(details),
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return response;
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await send(path, body);
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Проверьте адрес API. Сервер не вернул данные JSON.");
  }
  return response.json();
}

export async function apiText(path: string) {
  return (await send(path)).text();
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

export async function downloadResult(
  kind: "audit" | "experiment",
  id: string,
  format: "pdf" | "json" | "csv",
) {
  const prefix = kind === "audit" ? "/audit/" : "/v1/experiments/";
  const response = await send(
    prefix + encodeURIComponent(id) + "/export?format=" + format,
  );
  const file = await response.blob();
  const expected = {
    pdf: "application/pdf",
    json: "application/json",
    csv: "text/csv",
  }[format];
  if (!file.type.includes(expected))
    throw new Error("Сервер вернул файл в неожиданном формате.");
  saveFile("klar-" + id + "." + format, file);
}
