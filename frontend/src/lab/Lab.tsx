import { number, percent, pretty } from "./format";
import { useEffect, useState } from "react";
import { comparisons, useAccount } from "../account";
import { QuotaNotice } from "../components/Account";
import { download, prepareBatch, readUpload, useLabApi } from "./api";
import { Field, JsonView, Panel, Table } from "./components";
import type { DecisionProblem, LabExperiment, SensitivityReport } from "./types";
import Ecommerce from "./Ecommerce";
import Benchmark from "./Benchmark";
import { WorkspaceLayout } from "../components/ProductShell";
import { InterfaceIcon } from "../components/InterfaceIcon";
import "./lab.css";

const tabs = [
  [
    "problem",
    "Постановка",
    "edit",
    "Опишите задачу или загрузите данные. Проверьте критерии, варианты и веса в редакторе.",
  ],
  [
    "calculate",
    "Расчёт",
    "sliders",
    "Выберите метод сравнения и задайте параметры моделирования.",
  ],
  [
    "results",
    "Результаты",
    "chart",
    "Изучите рейтинг вариантов и сравните результаты для разных режимов.",
  ],
  [
    "sensitivity",
    "Устойчивость",
    "pulse",
    "Проверьте, как изменение весов и оценок повлияет на лидера.",
  ],
  [
    "experiments",
    "Эксперименты",
    "lab",
    "Запускайте расчёты для нескольких задач и открывайте сохранённые эксперименты.",
  ],
  [
    "ecommerce",
    "Электронная торговля",
    "basket",
    "Сравните решения по товарам и проверьте их на данных следующего периода.",
  ],
  [
    "benchmark",
    "Сравнение LLM",
    "cpu",
    "Проверьте, как разные модели извлекают данные для одной и той же задачи.",
  ],
] as const;
const modes = ["MF_WF", "MU_WF", "MF_WU", "MU_WU"];
const modeLabels = [
  "M fixed / W fixed",
  "M uncertain / W fixed",
  "M fixed / W uncertain",
  "M uncertain / W uncertain",
];

function currentTab() {
  const hash = window.location.hash.slice(1);
  return tabs.some(([id]) => id === hash) ? hash : "problem";
}

type DialogProblem = DecisionProblem & {
  context: { title: string };
  alternatives: { name: string }[];
  uncertainty: { mode: string; iterations: number; seed: number; w: { sampler: string } };
};

export default function Lab() {
  const { client } = useAccount();
  const auditId = new URLSearchParams(window.location.search).get("audit");
  const [comparison, setComparison] = useState("");
  const { request, downloadResult } = useLabApi();
  const { profile: { quota }, providers, checkingProviders, providerError, reloadProviders } = useAccount();
  const exhausted = quota.remaining === 0;
  const [tab, setTab] = useState(currentTab);
  const [editor, setEditor] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedProvider, setProvider] = useState("");
  const provider = providers.some((p) => p.id === selectedProvider) ? selectedProvider : providers[0]?.id ?? "";
  const canFormalize = !checkingProviders && !!provider && !exhausted;
  const [text, setText] = useState(
    "Выбираю поставщика.\nАльфа: цена 480–500 руб.; срок 5 дней.\nБета: цена 520 руб.; срок 3 дня.\nВеса: цена 60%; срок 40%.",
  );
  const [validation, setValidation] = useState<unknown>(null);
  const [draft, setDraft] = useState<unknown>(null);
  const [method, setMethod] = useState("topsis");
  const [normalization, setNormalization] = useState("minmax");
  const [vikorV, setVikorV] = useState(0.5);
  const [mode, setMode] = useState("MU_WU");
  const [iterations, setIterations] = useState(500);
  const [seed, setSeed] = useState(42);
  const [distribution, setDistribution] = useState("uniform");
  const [sampler, setSampler] = useState("polytope_rejection");
  const [record, setRecord] = useState<LabExperiment | null>(null);
  const [resultMode, setResultMode] = useState("");
  const [sensitivity, setSensitivity] = useState<SensitivityReport | null>(
    null,
  );
  const [history, setHistory] = useState<
    { experiment_id: string; title: string; created_at: string; seed: number }[]
  >([]);
  const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof prepareBatch>> | null>(null);
  const overQuota = !!prepared && quota.kind !== "unlimited" && prepared.count > quota.remaining;
  const [batchError, setBatchError] = useState("");
  const [batch, setBatch] = useState<unknown>(null);
  useEffect(() => {
    const change = () => {
      setTab(currentTab());
      setError("");
      setNotice("");
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);

  useEffect(() => {
    let active = true;
    const source = auditId !== null
      ? client.api<{ problem: DialogProblem }>("/audit/" + encodeURIComponent(auditId) + "/problem")
      : request<{ problem: DialogProblem }>("/problems/examples/supplier-demo");
    source.then(({ problem }) => {
        if (!active) return;
        setEditor(pretty(problem));
        if (auditId !== null) {
          const settings = problem.uncertainty;
          setMode(settings.mode);
          setIterations(settings.iterations);
          setSeed(settings.seed);
          setSampler(settings.w.sampler);
          setText("");
          setConfirmed(true);
          setReviewed(true);
          setComparison([problem.context.title, ...problem.alternatives.map(a => a.name)].join(" · "));
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [request, client, auditId]);

  async function perform(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof SyntaxError
        ? "Проверьте синтаксис JSON. Внесённые изменения сохранены в редакторе."
        : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  function changeProblem(value: string) {
    setComparison("");
    setEditor(value);
    setConfirmed(false);
    setReviewed(false);
    setValidation(null);
    setDraft(null);
    setSensitivity(null);
  }
  function acceptProblem(p: DecisionProblem) {
    changeProblem(pretty(p));
    window.location.hash = "problem";
  }
  function problem(): DecisionProblem {
    return JSON.parse(editor);
  }
  function overrides() {
    return {
      iterations,
      seed,
      method: {
        id: method,
        params: { normalization, ...(method === "vikor" ? { v: vikorV } : {}) },
      },
      m: { default_interval_distribution: distribution },
      w: { sampler },
    };
  }
  function loadRecord(r: LabExperiment) {
    setRecord(r);
    setResultMode(r.runs.find((x) => x.result)?.mode ?? "");
  }
  const result = record?.runs.find((r) => r.mode === resultMode)?.result;

  const [, title, , description] = tabs.find(([id]) => id === tab) ?? tabs[0];
  return (
    <WorkspaceLayout
      section="Лаборатория"
      title={title}
      busy={busy}
      navigation={
        <>
          <span className="nav-label">Лаборатория</span>
          {tabs.map(([id, name, icon]) => (
            <a
              className="nav-item"
              href={"#" + id}
              key={id}
              title={name}
              aria-label={name}
              aria-current={tab === id ? "page" : undefined}
            >
              <InterfaceIcon name={icon} />
              <span>{name}</span>
            </a>
          ))}
        </>
      }
      footer={
        <a
          className="nav-item"
          title={auditId ? "К результату" : "К диалогу"}
          aria-label={auditId ? "К результату" : "К диалогу"}
          href="/"
        >
          <InterfaceIcon name="back" />
          <span>{auditId ? "К результату" : "К диалогу"}</span>
        </a>
      }
    >
      <main className="lab">
        <div key={tab} className="lab-intro">
          <h1>{title}</h1>
          <p>{description}</p>
          {auditId && <a className="text-button" href="/">
            <InterfaceIcon name="back" size={17} /> Вернуться к сравнению
          </a>}
          {comparison && <p className="account-notice">{comparison}</p>}
          <QuotaNotice />
        </div>
        <div role="status" aria-live="polite">
          {busy && <p className="lab-status">Выполняется запрос…</p>}
          {notice && <p className="lab-status">{notice}</p>}
        </div>
        {error && (
          <pre className="lab-error" role="alert">
            {error}
          </pre>
        )}
        <fieldset className="lab-workspace" disabled={busy}>
          {tab === "problem" && (
            <>
              <Panel title="Исходные данные">
                <Field label="Описание выбора для языковой модели">
                  <textarea
                    rows={5}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    disabled={!canFormalize}
                  />
                </Field>
                <div className="lab-row">
                  <Field label="Модель">
                    <select
                      value={provider}
                      onChange={(e) => setProvider(e.target.value)}
                      disabled={!canFormalize}
                    >
                      {!provider && (
                        <option value="">{checkingProviders ? "Проверяем…" : "Нет доступных моделей"}</option>
                      )}
                      {providers.map((p) => (
                        <option value={p.id} key={p.id}>{p.model} · {p.id}</option>
                      ))}
                    </select>
                  </Field>
                  <button disabled={checkingProviders} onClick={reloadProviders}>
                    Обновить список
                  </button>
                  <button
                    className="lab-primary"
                    disabled={!canFormalize || !text.trim()}
                    onClick={() =>
                      void perform(async () => {
                        if (!canFormalize) return;
                        const r = await request<{
                          problem: DecisionProblem;
                          provider_notice: string;
                        }>("/problems/formalize", {
                          text,
                          provider,
                          allow_fallback: false,
                        });
                        changeProblem(pretty(r.problem));
                        setDraft(r);
                        setNotice(r.provider_notice);
                      })
                    }
                  >
                    Сформировать черновик
                  </button>
                </div>
                <p>
                  {canFormalize
                    ? "Модель извлечёт данные из описания. Заполните пропуски в редакторе перед расчётом."
                    : `${providerError ? "Список моделей не загрузился. " : ""}Без модели можно загрузить файл, открыть пример или заполнить редактор вручную.`}
                </p>
                <Field label="Импорт задачи в формате JSON или CSV">
                  <input
                    type="file"
                    accept=".json,.csv"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f)
                        void perform(async () => {
                          const r = await request<{
                            problems: (DecisionProblem | null)[];
                          }>("/problems/import", {
                            format: f.name.endsWith(".csv") ? "csv" : "json",
                            content: await readUpload(f),
                            title: f.name,
                          });
                          if (!r.problems[0])
                            throw new Error(
                              "Первая задача не прошла валидацию",
                            );
                          changeProblem(pretty(r.problems[0]));
                          setNotice(
                            `Загружено задач: ${r.problems.length}. В редакторе — первая. Для пакета используйте «Эксперименты».`,
                          );
                        });
                    }}
                  />
                </Field>
                <button
                  onClick={() =>
                    void perform(async () => {
                      const { problem } = await request<{
                        problem: DecisionProblem;
                      }>("/problems/examples/supplier-demo");
                      changeProblem(pretty(problem));
                      setNotice("Загружен синтетический пример поставщиков.");
                    })
                  }
                >
                  Загрузить пример с поставщиками
                </button>
                {draft != null && (
                  <JsonView
                    value={draft}
                    label="Черновик, неизвестные поля и источники"
                  />
                )}
              </Panel>
              <Panel title="Проверка постановки">
                <p>
                  Точные значения, интервалы, сценарии, веса и источники
                  доступны в редакторе. Любая правка снимает подтверждение.
                </p>
                <Field label="DecisionProblem · JSON">
                  <textarea
                    className="lab-code"
                    rows={20}
                    value={editor}
                    spellCheck={false}
                    onChange={(e) => changeProblem(e.target.value)}
                  />
                </Field>
                <div className="lab-row">
                  <button
                    onClick={() =>
                      void perform(async () => {
                        setValidation(
                          await request("/problems/validate", {
                            problem: problem(),
                            for_run: true,
                            overrides: { mode },
                          }),
                        );
                      })
                    }
                  >
                    Проверить
                  </button>
                  <button
                    onClick={() =>
                      void perform(async () => {
                        download("decision-problem.json", problem());
                      })
                    }
                  >
                    Скачать JSON
                  </button>
                </div>
                <label className="lab-check">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    onChange={(e) => setReviewed(e.target.checked)}
                  />
                  Проверены значения, источники, допущения и неизвестные поля
                </label>
                <button
                  className="lab-primary"
                  disabled={!reviewed}
                  onClick={() =>
                    void perform(async () => {
                      const p = problem();
                      const unknown =
                        (
                          p.metadata.draft as
                            | {
                                unknown_fields?: {
                                  path: string;
                                  blocking: boolean;
                                }[];
                              }
                            | undefined
                        )?.unknown_fields ?? [];
                      const r = await request<{ problem: DecisionProblem }>(
                        "/problems/confirm",
                        {
                          problem: p,
                          resolved: unknown
                            .filter((u) => u.blocking)
                            .map((u) => u.path),
                        },
                      );
                      setEditor(pretty(r.problem));
                      setConfirmed(true);
                      setNotice(
                        "Постановка подтверждена. Перейдите в «Расчёт».",
                      );
                    })
                  }
                >
                  {confirmed ? "Подтверждено" : "Подтвердить постановку"}
                </button>
                {confirmed && (
                  <a className="lab-next" href="#calculate">
                    Перейти к расчёту <InterfaceIcon name="arrow" size={17} />
                  </a>
                )}
                {validation != null && (
                  <JsonView value={validation} label="Результат валидации" />
                )}
              </Panel>
            </>
          )}
          {tab === "calculate" && (
            <Panel title="Параметры расчёта">
              <p>
                {confirmed
                  ? "Используется подтверждённая постановка из редактора."
                  : "Сначала проверьте и подтвердите постановку в первом разделе."}
              </p>
              <div className="lab-grid">
                <Field label="Метод">
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                  >
                    {["topsis", "wsm", "vikor"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Нормализация TOPSIS">
                  <select
                    value={normalization}
                    onChange={(e) => setNormalization(e.target.value)}
                  >
                    <option value="minmax">Min–max</option>
                    <option value="vector">Векторная</option>
                  </select>
                </Field>
                <Field label="Режим неопределённости">
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    {modes.map((x, i) => (
                      <option key={x} value={x}>
                        {modeLabels[i]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Итерации N">
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={iterations}
                    onChange={(e) => setIterations(+e.target.value)}
                  />
                </Field>
                <Field label="Seed">
                  <input
                    type="number"
                    min={0}
                    max={4294967295}
                    value={seed}
                    onChange={(e) => setSeed(+e.target.value)}
                  />
                </Field>
                <Field label="Распределение интервалов M по умолчанию">
                  <select
                    value={distribution}
                    onChange={(e) => setDistribution(e.target.value)}
                  >
                    <option value="uniform">Равномерное</option>
                    <option value="triangular">
                      Треугольное (мода обязательна)
                    </option>
                  </select>
                </Field>
                <Field label="Генератор неопределённых весов W">
                  <select
                    value={sampler}
                    onChange={(e) => setSampler(e.target.value)}
                  >
                    {[
                      "polytope_rejection",
                      "polytope_hit_and_run",
                      "dirichlet",
                      "scenarios",
                    ].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Field>
              </div>
              {method === "vikor" && (
                <Field label="VIKOR · компромисс v">
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={vikorV}
                    onChange={(e) => setVikorV(+e.target.value)}
                  />
                </Field>
              )}
              <p>
                Параметры Дирихле, моды и сценарии задаются в JSON постановки.
                Индивидуальные распределения ячеек имеют приоритет.
                Фиксированные M и W не возмущаются.
              </p>
              {quota.kind !== "unlimited" && <p>Один успешный расчёт расходует одно сравнение.</p>}
              <button
                className="lab-primary"
                disabled={!confirmed || exhausted}
                onClick={() =>
                  void perform(async () => {
                    const r = await request<LabExperiment>("/runs", {
                      problem: problem(),
                      modes: [mode],
                      overrides: overrides(),
                      sensitivity: false,
                    });
                    loadRecord(r);
                    window.location.hash = "results";
                  })
                }
              >
                Рассчитать
              </button>
            </Panel>
          )}
          {tab === "results" && (
            <Panel title="Результаты математического ядра">
              {record ? (
                <>
                  <p>Эксперимент: {record.experiment_id}</p>
                  <Field label="Режим">
                    <select
                      value={resultMode}
                      onChange={(e) => setResultMode(e.target.value)}
                    >
                      {record.runs.map((r) => (
                        <option key={r.mode} value={r.mode}>
                          {r.mode} · {r.status}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {result ? (
                    <>
                      <p>
                        {result.mode_label} · N = {result.iterations_effective}{" "}
                        · seed = {result.settings.seed}
                      </p>
                      <Table
                        headings={[
                          "Альтернатива",
                          "Score (средний)",
                          "Ранг (средний)",
                          "pBest",
                          "pWorst",
                        ]}
                        rows={result.primary.ranking.map((id) => {
                          const a = result.primary.alternatives.find(
                            (x) => x.alternative_id === id,
                          )!;
                          return [
                            a.name,
                            number(a.mean_score),
                            number(a.mean_rank),
                            percent(a.p_best),
                            percent(a.p_worst),
                          ];
                        })}
                      />
                      <p>
                        pBest — частота первого места в выбранной модели
                        неопределённости. При ничьей вклад делится между
                        лидерами. Это не вероятность коммерческого успеха.
                      </p>
                      <JsonView
                        value={result.uncertainty}
                        label="Фактически использованная неопределённость"
                      />
                    </>
                  ) : (
                    <JsonView
                      value={
                        record.runs.find((r) => r.mode === resultMode)?.issues
                      }
                      label="Ошибки режима"
                    />
                  )}
                  {record.report?.status === "error" && (
                    <p role="alert">
                      Сервер не смог создать PDF. Нажмите «Скачать PDF», чтобы
                      повторить.
                    </p>
                  )}
                  <div className="lab-row">
                    {(["pdf", "json", "csv"] as const).map((format) => (
                      <button
                        key={format}
                        className={format === "pdf" ? "lab-primary" : undefined}
                        disabled={
                          format === "pdf" &&
                          !record.runs.some((run) => run.result)
                        }
                        onClick={() =>
                          void perform(() =>
                            downloadResult(
                              "experiment",
                              record.experiment_id,
                              format,
                            ),
                          )
                        }
                      >
                        {format === "pdf" && (
                          <InterfaceIcon name="download" size={16} />
                        )}{" "}
                        Скачать {format.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <JsonView
                    value={record.comparison}
                    label="Сопоставление режимов"
                  />
                  <JsonView
                    value={record.passport}
                    label="Паспорт и воспроизводимость"
                  />
                </>
              ) : (
                <p>
                  Выполните <a href="#calculate">расчёт</a> или откройте{" "}
                  <a href="#experiments">сохранённый эксперимент</a>.
                </p>
              )}
            </Panel>
          )}
          {tab === "sensitivity" && (
            <Panel title="При каких изменениях меняется лидер">
              <p>
                {!confirmed && <>Сначала <a href="#problem">подтвердите исходные данные</a>. </>}
                Порог
                рассчитывается по данным и методу. При изменении веса остальные
                меняются по указанной в отчёте схеме.
              </p>
              <button
                className="lab-primary"
                disabled={!confirmed}
                onClick={() =>
                  void perform(async () => {
                    setSensitivity(
                      await request<SensitivityReport>("/sensitivity", {
                        analysis: "report",
                        problem: problem(),
                        overrides: { ...overrides(), mode },
                        max_cells: 100,
                      }),
                    );
                  })
                }
              >
                Рассчитать чувствительность
              </button>
              {sensitivity && (
                <>
                  <ul>
                    {sensitivity.summary.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                  <Table
                    headings={[
                      "Параметр",
                      "Базовое значение",
                      "Граница смены",
                      "|Δ|",
                      "Новый лидер",
                    ]}
                    rows={sensitivity.critical.map((c) => [
                      c.label,
                      number(c.base_value),
                      number(c.flip_at),
                      number(c.abs_delta),
                      c.new_leader_ids?.join(", ") ?? "—",
                    ])}
                  />
                  {sensitivity.weights.map((w) => (
                    <details key={w.parameter.criterion_id}>
                      <summary>
                        {w.parameter.label} ·{" "}
                        {w.analytic
                          ? "аналитический расчёт"
                          : "численный поиск"}
                      </summary>
                      <p>{w.scheme}</p>
                      <ul>
                        {w.statements.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                      <Table
                        headings={["От", "До", "Лидер"]}
                        rows={w.segments.map((s) => [
                          number(s.from),
                          number(s.to),
                          s.leader_ids.join(", "),
                        ])}
                      />
                      <JsonView
                        value={w.change_points}
                        label="Границы и точность"
                      />
                    </details>
                  ))}
                  <button
                    onClick={() => download("sensitivity.json", sensitivity)}
                  >
                    Скачать анализ
                  </button>
                  <JsonView
                    value={sensitivity.notes}
                    label="Ограничения анализа"
                  />
                </>
              )}
            </Panel>
          )}
          {tab === "experiments" && (
            <>
              <Panel title="Пакет и сравнение четырёх режимов">
                {quota.kind !== "unlimited" && (
                  <p>Расчёт одной задачи во всех режимах или повтор эксперимента расходует одно сравнение.</p>
                )}
                <button
                  disabled={!confirmed || exhausted}
                  onClick={() =>
                    void perform(async () => {
                      loadRecord(
                        await request<LabExperiment>("/runs", {
                          problem: problem(),
                          modes: "all",
                          overrides: overrides(),
                          sensitivity: false,
                        }),
                      );
                      window.location.hash = "results";
                    })
                  }
                >
                  Все четыре режима текущей задачи
                </button>
                <p>До 10 задач в пакете{quota.kind !== "unlimited" && " и не больше остатка"}. В одном JSON-файле может быть несколько задач.</p>
                <Field label="Пакет файлов CSV/JSON">
                  <input
                    type="file"
                    multiple
                    accept=".csv,.json"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      setPrepared(null);
                      setBatchError("");
                      if (files.length) void perform(async () => {
                        try {
                          setPrepared(await prepareBatch(files));
                        } catch (e) {
                          setBatchError(e instanceof Error ? e.message : "Не удалось прочитать пакет.");
                        }
                      });
                    }}
                  />
                </Field>
                {batchError && <p className="form-error" role="alert">{batchError}</p>}
                {prepared && (
                  <p role="status">
                    {prepared.items.map((item) => item.name).join(", ")} · задач: {prepared.count}.
                    {quota.kind !== "unlimited" && ` Для запуска нужно ${comparisons(prepared.count)}.`}
                    {overQuota && " Уменьшите пакет до доступного остатка."}
                  </p>
                )}
                <button
                  disabled={!prepared || overQuota}
                  onClick={() =>
                    void perform(async () => {
                      if (!prepared || overQuota) return;
                      setBatch(
                        await request("/experiments/batch", {
                          items: prepared.items,
                          modes: "all",
                          overrides: overrides(),
                          sensitivity: false,
                        }),
                      );
                    })
                  }
                >
                  Запустить пакет в четырёх режимах
                </button>
                {batch != null && (
                  <>
                    <JsonView value={batch} label="Статусы пакетного запуска" />
                    <button onClick={() => download("batch.json", batch)}>
                      Скачать статусы
                    </button>
                  </>
                )}
              </Panel>
              <Panel title="История экспериментов">
                <button
                  onClick={() =>
                    void perform(async () => {
                      const r = await request<{
                        experiments: typeof history;
                      }>("/experiments");
                      setHistory(r.experiments);
                    })
                  }
                >
                  Обновить историю
                </button>
                <Table
                  headings={["Постановка", "Создано", "Seed", "Действия"]}
                  rows={history.map((h) => [
                    h.title,
                    h.created_at,
                    h.seed,
                    <div className="lab-row" key={h.experiment_id}>
                      <button
                        onClick={() =>
                          void perform(() =>
                            downloadResult(
                              "experiment",
                              h.experiment_id,
                              "pdf",
                            ),
                          )
                        }
                      >
                        PDF
                      </button>
                      <button
                        onClick={() =>
                          void perform(async () => {
                            const r = await request<LabExperiment>(
                              "/experiments/" + h.experiment_id,
                            );
                            loadRecord(r);
                            window.location.hash = "results";
                          })
                        }
                      >
                        Открыть
                      </button>
                      <button
                        disabled={exhausted}
                        onClick={() =>
                          void perform(async () => {
                            const r = await request<LabExperiment>(
                              "/experiments/" + encodeURIComponent(h.experiment_id) + "/repeat",
                              {},
                            );
                            loadRecord(r);
                            setNotice(
                              r.verification?.same_result
                                ? "Повтор: результат идентичен."
                                : "Повтор завершён; проверьте паспорт.",
                            );
                          })
                        }
                      >
                        Повторить
                      </button>
                      <button
                        onClick={() =>
                          void perform(async () => {
                            const r = await request<LabExperiment>(
                              "/experiments/" + h.experiment_id,
                            );
                            acceptProblem(r.problem);
                          })
                        }
                      >
                        В редактор
                      </button>
                    </div>,
                  ])}
                />
              </Panel>
            </>
          )}
          <div hidden={tab !== "ecommerce"}>
            <Ecommerce perform={perform} acceptProblem={acceptProblem} />
          </div>
          <div hidden={tab !== "benchmark"}>
            <Benchmark perform={perform} />
          </div>
        </fieldset>
      </main>
    </WorkspaceLayout>
  );
}
