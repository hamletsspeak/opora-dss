import { api, apiText, saveFile } from "../api";

export function getText(path: string) {
  return apiText("/v1" + path);
}

export function request<T>(path: string, body?: unknown) {
  return api<T>("/v1" + path, body);
}

export function download(name: string, data: unknown) {
  saveFile(
    name,
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
}

export async function readUpload(file: File): Promise<string> {
  if (file.size > 5 * 1024 * 1024)
    throw new Error("Максимальный размер файла — 5 МБ");
  return file.text();
}
