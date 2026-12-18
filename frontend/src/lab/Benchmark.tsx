import { number, percent } from "./format";
import { useState } from "react";
import { download, readUpload, useLabApi } from "./api";
import { Field, JsonView, Panel, Table, type Perform } from "./components";
import { useAccount } from "../account";

const maxModels = 2;
const maxCalls = 8;

interface Report {
  protocol: string;
  summary: {
    provider: string;
    cases: number;
    strict_json_rate: number;
    draft_schema_rate: number;
    micro: {
      precision: number | null;
      recall: number | null;
      f1: number | null;
    };
    unsupported_fact_count: number;
    mean_elapsed_ms: number;
    costs: { currency: string; known_amount: number }[];
    calls_with_unknown_cost: number;
  }[];
  limitations?: string[];
}
export default function Benchmark({ perform }: { perform: Perform }) {
  const { request } = useLabApi();
  const { providers, checkingProviders, providerError, reloadProviders, profile: { quota } } = useAccount();
  const [cases, setCases] = useState<
    { case_id: string; family: string; text: string }[]
  >([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const models = chosen.filter((id) => providers.some((p) => p.id === id));
  const available = !checkingProviders && !!providers.length && quota.remaining !== 0;
  const caseLimit = Math.floor(maxCalls / Math.max(1, models.length));
  const calls = selected.length * models.length;
  const canRun = available && calls > 0 && calls <= maxCalls && models.length <= maxModels;
  return (
    <>
      <Panel title="Одинаковые постановки, разные модели">
        <p>
          Сравните извлечённые данные с эталонными ответами. За один запуск —
          до 2 моделей и 8 обращений: число задач × число моделей.
        </p>
        {!checkingProviders && !providers.length && (
          <div className="lab-row">
            <p>{providerError ? "Список моделей не загрузился." : "Нет доступных моделей."} Можно открыть готовый отчёт ниже.</p>
            <button type="button" onClick={reloadProviders}>Обновить список</button>
          </div>
        )}
        {!cases.length && <button
          disabled={!available}
          onClick={() =>
            void perform(async () => {
              const c = await request<{ cases: typeof cases }>("/llm-benchmark/cases");
              setCases(c.cases);
              setSelected(c.cases.slice(0, 4).map((x) => x.case_id));
              setChosen(providers.slice(0, maxModels).map((p) => p.id));
            })
          }
        >
          Загрузить контрольный набор
        </button>}
        {cases.length > 0 && (
          <fieldset disabled={!available} aria-label="Параметры сравнения моделей">
            <div className="lab-grid">
              {providers.map((p) => (
                <label className="lab-check" key={p.id}>
                  <input
                    type="checkbox"
                    checked={models.includes(p.id)}
                    disabled={!models.includes(p.id) &&
                      (models.length >= maxModels || selected.length * (models.length + 1) > maxCalls)}
                    onChange={(e) =>
                      setChosen(
                        e.target.checked
                          ? [...models, p.id]
                          : models.filter((x) => x !== p.id),
                      )
                    }
                  />
                  {p.model} · {p.id}
                </label>
              ))}
            </div>
            {selected.length > 4 && providers.length > 1 && (
              <p>Чтобы добавить вторую модель, оставьте до четырёх задач.</p>
            )}
            <details>
              <summary>
                Выбор задач · {selected.length} из {cases.length}
              </summary>
              <div className="lab-row">
                <button
                  onClick={() => setSelected(cases.slice(0, caseLimit).map((c) => c.case_id))}
                >
                  Выбрать первые {Math.min(cases.length, caseLimit)}
                </button>
                <button onClick={() => setSelected([])}>Снять все</button>
              </div>
              {cases.map((c) => (
                <label className="lab-check" key={c.case_id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(c.case_id)}
                    disabled={!selected.includes(c.case_id) && selected.length >= caseLimit}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, c.case_id]
                          : selected.filter((x) => x !== c.case_id),
                      )
                    }
                  />
                  {c.case_id}
                </label>
              ))}
            </details>
            <p>
              Выбрано задач: {selected.length}, моделей: {models.length}. Обращений: {calls} из {maxCalls}.
              {" "}Запрос может занять несколько минут.
            </p>
            <button
              className="lab-primary"
              disabled={!canRun}
              onClick={() =>
                void perform(async () => {
                  if (!canRun) return;
                  setReport(
                    await request<Report>("/llm-benchmark", {
                      providers: models,
                      case_ids: selected,
                    }),
                  );
                })
              }
            >
              Запустить сравнение
            </button>
          </fieldset>
        )}
        <Field label="Открыть JSON-отчёт из CLI или предыдущего запуска">
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f)
                void perform(async () => {
                  const r = JSON.parse(await readUpload(f));
                  if (
                    r.protocol !== "llm-extraction-benchmark-1.0" ||
                    !Array.isArray(r.summary) ||
                    r.summary.some(
                      (s: Report["summary"][number]) =>
                        !s.micro || typeof s.provider !== "string",
                    )
                  )
                    throw new Error("Ожидается report.json из LLM benchmark");
                  setReport(r);
                });
            }}
          />
        </Field>
      </Panel>
      {report && (
        <Panel title="Качество извлечения">
          <Table
            headings={[
              "Провайдер",
              "Случаев",
              "JSON",
              "Схема",
              "Precision",
              "Recall",
              "F1",
              "Неподдержанные факты",
              "Среднее время, мс",
            ]}
            rows={report.summary.map((s) => [
              s.provider,
              s.cases,
              percent(s.strict_json_rate),
              percent(s.draft_schema_rate),
              number(s.micro.precision),
              number(s.micro.recall),
              number(s.micro.f1),
              s.unsupported_fact_count,
              number(s.mean_elapsed_ms),
            ])}
          />
          {report.summary.map((s) => (
            <p key={s.provider}>
              {s.provider}:{" "}
              {s.costs.length
                ? s.costs
                    .map((c) => `${number(c.known_amount)} ${c.currency}`)
                    .join("; ")
                : "стоимость неизвестна"}
              ; вызовов без оценки стоимости: {s.calls_with_unknown_cost}.
            </p>
          ))}
          <ul>
            {report.limitations?.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <button onClick={() => download("llm-benchmark-report.json", report)}>
            Скачать полный отчёт
          </button>
          <JsonView value={report} label="Ответы, ошибки, метрики и паспорт" />
        </Panel>
      )}
    </>
  );
}
