import { useMemo } from "react";
import { useAccount } from "../account";
import { saveFile } from "../api";

export function useLabApi() {
  const { client } = useAccount();
  return useMemo(() => ({
    getText: (path: string) => client.apiText("/v1" + path),
    request: <T>(path: string, body?: unknown) => client.api<T>("/v1" + path, body),
    downloadResult: client.downloadResult,
  }), [client]);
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

export async function prepareBatch(files: File[]) {
  if (files.length > 10) throw new Error("Выберите до 10 файлов. В пакете может быть не более 10 задач.");
  const items = [];
  let count = 0;
  for (const file of files) {
    const format = file.name.toLowerCase().endsWith(".csv") ? "csv" : "json";
    const content = await readUpload(file);
    if (format === "csv") count++;
    else {
      let value;
      try {
        value = JSON.parse(content);
      } catch {
        throw new Error(`Проверьте формат JSON в файле «${file.name}».`);
      }
      // The import API accepts one problem, an array, or a { problems } bundle.
      const list = Array.isArray(value) ? value : value?.problems;
      count += Array.isArray(list) ? list.length : 1;
    }
    if (count > 10) throw new Error("В пакете больше 10 задач. Разделите его на несколько частей.");
    items.push({ name: file.name, format, content });
  }
  if (!count) throw new Error("В выбранных файлах нет задач.");
  return { items, count };
}
