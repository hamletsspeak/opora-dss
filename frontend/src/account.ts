import { createContext, useContext } from "react";
import type { AccountApi, Profile, Quota } from "./api";
import type { Provider } from "./lab/types";

export interface ProviderList {
  providers: Provider[];
  openrouter?: { configured: boolean; models: string[] };
}

export const modelGroups = {
  main: { title: "Универсальные", icon: "chat" },
  reasoning: { title: "Сложные сравнения", icon: "bulb" },
} as const;

type ModelGroup = keyof typeof modelGroups;
const routerModels: Record<string, [string, ModelGroup, string]> = {
  "z-ai/glm-5.3:free": ["GLM 5.3", "reasoning", "Противоречивые требования"],
  "google/gemma-4-31b-it:free": ["Gemma 4 31B", "reasoning", "Развёрнутые описания вариантов"],
  "nvidia/nemotron-3.5-super-vl:free": ["Nemotron 3.5 Super VL", "reasoning", "Длинные списки характеристик"],
  "google/gemma-4-26b-a4b-it:free": ["Gemma 4 26B A4B", "main", "Сравнение по заданным критериям"],
  "qwen/qwen4-35b-a3b": ["Qwen4 35B A3B", "main", "Извлечение критериев и оценок"],
  "z-ai/glm-5.3-flash": ["GLM 5.3 Flash", "reasoning", "Сравнение по нескольким критериям"],
};

export interface DialogModel {
  value: string;
  label: string;
  group: ModelGroup;
  hint: string;
  request: { provider: string; model?: string };
}

export function dialogModels({ providers, openrouter }: ProviderList) {
  const options: DialogModel[] = [];
  for (const { id, model } of providers) {
    if (id !== "openrouter") {
      options.push({
        value: id, label: model === "gpt-6-luna" ? "GPT-6 Luna" : model.replace(/^gpt-/, "GPT-"), group: "main",
        hint: `${id === "openai" ? "OpenAI" : id} · Описание задачи и критериев`,
        request: { provider: id },
      });
      continue;
    }
    if (!openrouter?.configured || !Array.isArray(openrouter.models)) continue;
    for (const [value, [label, group, hint]] of Object.entries(routerModels)) {
      if (openrouter.models.includes(value))
        options.push({ value, label, group, hint, request: { provider: id, model: value } });
    }
  }
  return options;
}

interface Account extends ProviderList {
  client: AccountApi;
  profile: Profile;
  openProfile: () => void;
  checkingProviders: boolean;
  providerError: boolean;
  reloadProviders: () => void;
}

export const AccountContext = createContext<Account | null>(null);

export function useAccount() {
  const account = useContext(AccountContext);
  if (!account) throw new Error("Сначала войдите в аккаунт.");
  return account;
}

const plural = new Intl.PluralRules("ru-RU");
export function comparisons(n: number, free = false) {
  const form = plural.select(n);
  const adjective = free ? (form === "one" ? "бесплатное " : "бесплатных ") : "";
  const noun = form === "one" ? "сравнение" : form === "few" ? "сравнения" : "сравнений";
  return `${n.toLocaleString("ru-RU")} ${adjective}${noun}`;
}

export function balance({ remaining, kind }: Quota) {
  if (kind === "unlimited") return "Без лимита";
  if (!remaining) return kind === "free"
    ? "Бесплатные сравнения закончились"
    : "Сравнения по тарифу закончились";
  return `Осталось ${comparisons(remaining, kind === "free")}`;
}
