import {
  ChatActivity,
  MessageRow,
  type Activity,
} from "./components/ChatMessages";
import { Welcome } from "./components/Welcome";
import { QuotaNotice } from "./components/Account";
import { ModelPicker } from "./components/ModelPicker";
import { dialogModels, useAccount } from "./account";
import { Modal } from "./components/Modal";
import "./components/decision.css";
import "./components/results.css";
import { useEffect, useRef, useState } from "react";
import { useMediaQuery } from "./useMediaQuery";
import { useChatMotion } from "./useChatMotion";
import type {
  ChatMessage,
  Criterion,
  Direction,
  Importance,
  SessionState,
} from "./contracts";
import { ProductShell } from "./components/ProductShell";
import { InterfaceIcon } from "./components/InterfaceIcon";
import {
  extractMethodSlices,
  normalizeAnalysis,
  type FlexibleAnalysis,
} from "./analysisCompat";

type Screen = "setup" | "chat" | "results";

const initialDraft: SessionState = {
  context: "",
  criteria: [],
  alternatives: [],
  missing: [],
  readyForAnalysis: false,
  usedDemoData: false,
};

const STEPS = [
  {
    title: "Опишите задачу",
    body: "Расскажите, что выбираете и что для вас важно. Вместо точных значений можно указать диапазон.",
  },
  {
    title: "Проверьте данные",
    body: "В диалоге добавьте варианты или возьмите демопример. Проверьте критерии, их важность и нажмите «Данные верны».",
  },
  {
    title: "Сравните варианты",
    body: "Нажмите «Сравнить варианты». Klar покажет, как часто каждый вариант занимает первое место при разных оценках и весах.",
  },
];

const IMPORTANCE_OPTS: { value: Importance; label: string }[] = [
  { value: "high", label: "важно" },
  { value: "medium", label: "средняя" },
  { value: "low", label: "менее важно" },
  { value: "unknown", label: "не знаю" },
];

const WIDE_QUERY = "(min-width: 1081px)";
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";

interface AuditSummary {
  id: string;
  context: string;
  ts: number;
  ranking: FlexibleAnalysis["ranking"];
}

function TipHint({ label, text }: { label: string; text: string }) {
  return (
    <span className="tip-wrap">
      <button
        type="button"
        className="tip-btn"
        aria-label={`Подсказка: ${label}`}
      >
        ?
      </button>
      <span className="tip-bubble" role="tooltip">
        {text}
      </span>
    </span>
  );
}

function ReportActions({
  id,
  failed = false,
}: {
  id: string;
  failed?: boolean;
}) {
  const { client: { downloadResult } } = useAccount();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(
    failed ? "Отчёт не сформирован. Повторите загрузку PDF." : "",
  );
  async function load(format: "pdf" | "json") {
    setLoading(true);
    try {
      await downloadResult("audit", id, format);
      if (format === "pdf") setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось получить файл.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="report-actions">
      <button
        className="btn-secondary"
        type="button"
        disabled={loading}
        onClick={() => void load("json")}
      >
        <InterfaceIcon name="download" size={16} /> Скачать аудит (JSON)
      </button>
      <button
        className="btn-primary"
        type="button"
        disabled={loading}
        onClick={() => void load("pdf")}
      >
        <InterfaceIcon name="download" size={17} /> Скачать PDF
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

function ComparisonHistory() {
  const { client: { api } } = useAccount();
  const [records, setRecords] = useState<AuditSummary[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ audits: AuditSummary[] }>("/audit?summary=1")
      .then(({ audits }) => {
        if (active) setRecords(audits);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [api]);
  if (error) return <p role="alert">{error}</p>;
  if (!records) return <p role="status">Загружаем историю…</p>;
  return records.length ? (
    <>
      <p className="muted">Последние сравнения в вашем аккаунте</p>
      <div className="history-list">
        {records.map((record) => (
          <details key={record.id}>
            <summary>
              <span>{record.context || "Сравнение вариантов"}</span>
              <time dateTime={new Date(record.ts).toISOString()}>
                {new Date(record.ts).toLocaleString("ru-RU", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
            </summary>
            {record.ranking.map((r) => (
              <p key={r.alternativeId}>
                {r.name}
                <b>{(100 * r.winRate).toFixed(0)}%</b>
              </p>
            ))}
            <ReportActions id={record.id} />
          </details>
        ))}
      </div>
    </>
  ) : (
    <div className="empty-history">
      <InterfaceIcon name="history" size={32} />
      <h3>Сравнений пока нет</h3>
      <p className="muted">
        После первого расчёта на сервере здесь появятся его результаты и отчёт
        PDF.
      </p>
    </div>
  );
}

function SensitivityViz({ analysis }: { analysis: FlexibleAnalysis }) {
  const leader = analysis.ranking[0];
  const runner = analysis.ranking[1];
  if (!leader) return null;
  const leadPct = Math.round(leader.pBest * 100);
  const runPct = runner ? Math.round(runner.pBest * 100) : 0;
  return (
    <div className="sens-viz sheet" aria-label="Устойчивость лидера">
      <div className="sens-meter" aria-hidden>
        <i className="sens-fill" style={{ width: `${leadPct}%` }} />
      </div>
      <p className="sens-caption caption">
        {`${leader.name} занимает первое место в ${leadPct}% симуляций.${runner ? ` ${runner.name} — в ${runPct}%.` : ""}`}
      </p>
      {analysis.sensitivity?.critical?.length ? (
        <details className="sensitivity-details">
          <summary>
            Границы смены лидера ({analysis.sensitivity.critical.length})
          </summary>
          <ul className="caption">
            {analysis.sensitivity.critical.map((c, i) => (
              <li key={i}>
                <strong>{c.label}</strong>
                <span>
                  {c.base_value.toPrecision(4)} →{" "}
                  {c.flip_at?.toPrecision(4) ?? "нет границы"}
                </span>
                <span>Новый лидер — {c.new_leader_names.join(", ")}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="caption">
          Границы смены лидера для этого результата не найдены или не
          рассчитаны.
        </p>
      )}
      <a href="/lab#sensitivity">Открыть анализ устойчивости в лаборатории →</a>
    </div>
  );
}

function MethodCompare({ analysis }: { analysis: FlexibleAnalysis }) {
  const methods = extractMethodSlices(analysis);
  if (!methods.length) return null;
  const agree =
    analysis.agreement?.leaderMatchRate ??
    methods.find((m) => m.leaderMatchRate != null)?.leaderMatchRate;
  return (
    <div className="method-block">
      <p className="section-label caption">
        Сравнение методов
        <TipHint
          label="Сравнение методов"
          text="Klar сравнивает одни и те же варианты несколькими методами. Чем чаще методы выбирают одного лидера, тем меньше результат зависит от метода."
        />
      </p>
      {agree != null && Number.isFinite(agree) && (
        <p className="caption method-agree">
          В {(Number(agree) * 100).toFixed(0)}% симуляций методы выбрали одного
          лидера.
        </p>
      )}
      <div className="method-grid">
        {methods.map((m) => {
          return (
            <div key={m.method} className="method-card">
              <p className="method-name caption">{m.method}</p>
              <ol className="method-mini">
                {m.ranking.slice(0, 4).map((r) => (
                  <li key={r.alternativeId}>
                    <span>{r.name}</span>
                    <span>{(r.winRate * 100).toFixed(0)}%</span>
                  </li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function App({ initialText }: { initialText: string }) {
  const account = useAccount();
  const { client: { api }, profile: { quota }, openrouter, checkingProviders, providerError, reloadProviders } = account;
  const exhausted = quota.remaining === 0;
  const models = dialogModels(account);
  const [modelId, setModelId] = useState("");
  if (!modelId && models.length) setModelId(models[0].value);
  const model = models.find((option) => option.value === modelId);
  const lostModel = !!modelId && !model;
  const canChat = !exhausted && !checkingProviders && !!model;
  const [screen, setScreen] = useState<Screen>("setup");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [session, setSession] = useState<SessionState>(initialDraft);
  const [draft, setDraft] = useState(initialText);
  const [formError, setFormError] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [activity, setActivity] = useState<Activity | null>(null);
  const busy = activity !== null;
  const [offerDemo, setOfferDemo] = useState(false);
  const [canAnalyze, setCanAnalyze] = useState(false);
  const [analysis, setAnalysis] = useState<FlexibleAnalysis | null>(null);
  const [explanation, setExplanation] = useState("");
  const [explanationMeta, setExplanationMeta] = useState<{
    source: "llm" | "deterministic";
    provider_notice?: string;
    rejected?: { reason: string } | null;
  } | null>(null);
  const [lastAudit, setLastAudit] = useState<{
    id: string;
    failed: boolean;
  } | null>(null);
  const [sessionConfirmed, setSessionConfirmed] = useState(false);
  const reviewBlocked = busy || exhausted || (sessionConfirmed && (checkingProviders || lostModel));
  const [altPaste, setAltPaste] = useState("");
  const [altError, setAltError] = useState("");
  const [altOpen, setAltOpen] = useState(false);
  const [modal, setModal] = useState<"help" | "history" | null>(null);
  const [taskOpen, setTaskOpen] = useState(false);
  const wide = useMediaQuery(WIDE_QUERY);
  const finePointer = useMediaQuery(FINE_POINTER_QUERY);
  const altRef = useRef<HTMLTextAreaElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  useChatMotion(messagesRef, messages.length);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (altOpen && (wide || taskOpen)) {
      altRef.current?.focus({ preventScroll: true });
      altRef.current?.scrollIntoView({ block: "center" });
    }
  }, [altOpen, wide, taskOpen]);

  const hasUserMessage = messages.some((m) => m.role === "user");
  const showDemoChip =
    !session.usedDemoData &&
    (offerDemo || session.criteria.length >= 2) &&
    !canAnalyze;
  const showSessionMeta =
    session.criteria.length > 0 || session.alternatives.length > 0;
  const showAltHelper =
    session.criteria.length >= 2 && (altOpen || !canAnalyze || offerDemo);

  useEffect(() => {
    if (screen !== "chat" || (!wide && taskOpen)) return;
    // scrollIntoView would also scroll overflow-hidden ancestors and shift the layout
    const el = messagesRef.current;
    el?.scrollTo({ top: el.scrollHeight });
  }, [
    messages,
    busy,
    screen,
    offerDemo,
    canAnalyze,
    sessionConfirmed,
    wide,
    taskOpen,
  ]);

  useEffect(() => {
    if (screen !== "chat" || !finePointer) return;
    textareaRef.current?.focus({ preventScroll: true });
  }, [screen, finePointer]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const scale =
      parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 36 * scale), 112 * scale)}px`;
  }, [draft, screen]);

  function invalidateResults() {
    setReviewError("");
    setAnalysis(null);
    setExplanation("");
    setLastAudit(null);
  }

  function patchCriterion(id: string, patch: Partial<Criterion>) {
    invalidateResults();
    setSession((s) => ({
      ...s,
      criteria: s.criteria.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
    setSessionConfirmed(false);
  }

  async function applyOwnAlternatives() {
    setAltError("");
    setActivity("alternatives");
    try {
      const result = await api<{
        session: SessionState;
        canAnalyze: boolean;
        reply: string;
      }>("/alternatives", { session, text: altPaste });
      invalidateResults();
      setSession(result.session);
      setCanAnalyze(result.canAnalyze);
      setOfferDemo(false);
      setSessionConfirmed(false);
      setAltOpen(false);
      setMessages((m) => [...m, { role: "assistant", content: result.reply }]);
    } catch (e) {
      setAltError(e instanceof Error ? e.message : "Проверьте варианты.");
    } finally {
      setActivity(null);
    }
  }

  async function confirmSession() {
    setReviewError("");
    setActivity("confirm");
    try {
      const result = await api<{ session: SessionState }>("/confirm", {
        session,
      });
      setSession(result.session);
      setSessionConfirmed(true);
    } catch (e) {
      setReviewError(e instanceof Error ? e.message : "Проверьте данные.");
    } finally {
      setActivity(null);
    }
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy || !canChat) return;
    setFormError("");
    setActivity("chat");
    setScreen("chat");
    setTaskOpen(false);
    setDraft("");
    const nextMessages = [
      ...messages,
      { role: "user" as const, content: trimmed },
    ];
    setMessages(nextMessages);
    try {
      const data = await api<{
        reply: string;
        session: SessionState;
        offerDemo: boolean;
        canAnalyze: boolean;
        unchanged?: boolean;
        llm?: { mode: string; error: { code: string } | null };
      }>("/chat", {
        ...model.request,
        message: trimmed,
        // prior history only — current turn is `message` (QA: avoid duplicate user turn)
        messages,
        session,
      });
      if (data.llm?.mode === "rules" && data.llm.error) {
        throw new Error(data.llm.error.code === "rate_limit"
          ? "Провайдер временно ограничил запросы к этой модели. Выберите другую модель или повторите позже."
          : "Модель не смогла обработать запрос. Попробуйте ещё раз или выберите другую модель.");
      }
      if (!data.unchanged) {
        invalidateResults();
        setSession(data.session);
        setOfferDemo(data.offerDemo);
        setCanAnalyze(data.canAnalyze);
        setAltOpen(false);
        setSessionConfirmed(false);
      }
      setMessages([
        ...nextMessages,
        { role: "assistant", content: data.reply },
      ]);
    } catch (e) {
      setMessages(messages);
      setDraft(text);
      if (!hasUserMessage) setScreen("setup");
      setFormError(e instanceof Error ? e.message : "Не удалось отправить сообщение. Попробуйте ещё раз.");
    } finally {
      setActivity(null);
      if (finePointer)
        requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }

  async function loadDemo() {
    if (busy) return;
    setFormError("");
    setActivity("demo");
    setScreen("chat");
    setMessages((m) => [
      ...m,
      {
        role: "user",
        content: hasUserMessage
          ? "Подставить демо-варианты"
          : "Показать пример выбора поставщика",
      },
    ]);
    try {
      const data = await api<{
        session: SessionState;
        canAnalyze: boolean;
        reply: string;
      }>("/demo", { session });
      invalidateResults();
      setSession(data.session);
      setCanAnalyze(data.canAnalyze);
      setOfferDemo(false);
      setAltOpen(false);
      setSessionConfirmed(false);
      setMessages((m) => [...m, { role: "assistant", content: data.reply }]);
    } catch (e) {
      setMessages(messages);
      if (!hasUserMessage) setScreen("setup");
      setTaskOpen(false);
      setFormError(e instanceof Error ? e.message : "Не удалось загрузить пример. Попробуйте ещё раз.");
    } finally {
      setActivity(null);
    }
  }

  async function analyze() {
    if (!sessionConfirmed || reviewBlocked) return;
    setReviewError("");
    setActivity("analysis");
    try {
      const data = await api<{
        analysis: unknown;
        audit: { id: string };
        report: { status: string };
        explanation: string;
        explanation_meta?: {
          source: "llm" | "deterministic";
          provider_notice?: string;
          rejected?: { reason: string } | null;
        };
      }>("/analyze", { session, messages, ...model?.request });
      const normalized = normalizeAnalysis(data.analysis);
      if (!normalized) {
        throw new Error("Ответ анализа без ранжирования");
      }
      setLastAudit({
        id: data.audit.id,
        failed: data.report.status !== "ready",
      });
      setAnalysis(normalized);
      setExplanation(data.explanation ?? "");
      setExplanationMeta(data.explanation_meta ?? null);
      setScreen("results");
    } catch (e) {
      // Errors must not become chat turns: a retry needs the same request body.
      setReviewError(e instanceof Error ? e.message : "Не удалось сравнить варианты. Попробуйте ещё раз.");
    } finally {
      setActivity(null);
    }
  }

  function resetAll() {
    setFormError("");
    setReviewError("");
    setMessages([]);
    setSession(initialDraft);
    setAnalysis(null);
    setExplanation("");
    setLastAudit(null);
    setCanAnalyze(false);
    setSessionConfirmed(false);
    setAltPaste("");
    setAltError("");
    setAltOpen(false);
    setOfferDemo(false);
    setDraft("");
    setActivity(null);
    setModal(null);
    setTaskOpen(false);
    setScreen("setup");
  }

  const popup = modal && (
    <Modal
      title={modal === "history" ? "История сравнений" : "Как это работает"}
      onDismiss={() => setModal(null)}
    >
      {modal === "history" ? (
        <ComparisonHistory />
      ) : (
        <>
          <ol className="guide">
            {STEPS.map((step, i) => (
              <li key={step.title}>
                <span>{i + 1}</span>
                <div>
                  <h3>{step.title}</h3>
                  <p className="muted">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="btn-primary"
            onClick={() => setModal(null)}
          >
            Понятно
          </button>
        </>
      )}
    </Modal>
  );

  const shellProps = {
    stage: screen,
    onNew: () => {
      resetAll();
      requestAnimationFrame(() => textareaRef.current?.focus());
    },
    onChat: () => {
      setTaskOpen(false);
      if (hasUserMessage) setScreen("chat");
      else textareaRef.current?.focus();
    },
    onResults: () => setScreen("results"),
    hasResults: analysis !== null,
    onHelp: () => setModal("help"),
    onHistory: () => setModal("history"),
    busy,
  };

  if (screen === "results" && analysis) {
    const contextLabel =
      session.context?.trim() ||
      (session.usedDemoData ? "Выбор поставщика" : "Ваш выбор");
    const leader = analysis.ranking[0];

    return (
      <ProductShell {...shellProps}>
        <main className="results-scroll">
          <div className="results-inner">
            <div className="results-head">
              <h1>Итог сравнения</h1>
              <p className="section-foot caption">
                {contextLabel}
                {session.usedDemoData ? " · демо-варианты" : ""}
              </p>
              <div className="results-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={shellProps.onChat}
                >
                  <InterfaceIcon name="back" size={17} /> К диалогу
                </button>
                {lastAudit && (
                  <ReportActions id={lastAudit.id} failed={lastAudit.failed} />
                )}
              </div>
            </div>

            <QuotaNotice />
            <div className="result-metrics">
              <div className="result-leader">
                <span className="result-leader-icon">
                  <InterfaceIcon name="check" size={24} />
                </span>
                <div>
                  <p className="caption">Лидер сравнения</p>
                  <h2>{leader?.name ?? "—"}</h2>
                </div>
                <span className="leader-percent">
                  {((leader?.winRate ?? 0) * 100).toFixed(0)}%
                  <small>побед в симуляциях</small>
                </span>
              </div>
              <div className="result-stat">
                <span>Варианты</span>
                <strong>{analysis.ranking.length}</strong>
              </div>
              <div className="result-stat">
                <span>Критерии</span>
                <strong>{session.criteria.length}</strong>
              </div>
              <div className="result-stat">
                <span>Симуляции</span>
                <strong>{analysis.samples.toLocaleString("ru-RU")}</strong>
              </div>
            </div>
            <div className="results-grid">
              <section className="results-col" aria-label="Рейтинг вариантов">
                <p className="section-label caption">
                  Частота побед
                  <TipHint
                    label="Как часто побеждает"
                    text="Мы много раз «переигрываем» сравнение со слегка разными цифрами. Процент — доля раз, когда вариант оказался лучшим."
                  />
                </p>

                <ol className="inset-group rank-group sheet">
                  {analysis.ranking.map((r, i) => (
                    <li
                      key={r.alternativeId}
                      className={i === 0 ? "is-lead" : undefined}
                    >
                      <span className="rank-n">{i + 1}</span>
                      <div className="rank-body">
                        <div className="rank-top">
                          <span className="rank-name" title={r.name}>
                            {r.name}
                          </span>
                          <span className="rank-pct caption">
                            {(r.winRate * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div
                          className="rank-bar"
                          title={`Обычный балл ${r.expectedScore.toFixed(3)}`}
                        >
                          <i
                            style={{
                              width: `${Math.max(0, Math.min(100, r.winRate * 100))}%`,
                            }}
                          />
                        </div>
                        <div className="rank-meta caption">
                          Среднее место · {r.meanRank.toFixed(1)}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
                {explanation && (
                  <>
                    <p className="section-label caption">
                      Простыми словами
                      {explanationMeta && (
                        <span className="llm-tag">
                          {explanationMeta.source === "llm"
                            ? "LLM"
                            : "По расчёту"}
                        </span>
                      )}
                    </p>
                    <p className="footnote explain body">{explanation}</p>
                    {explanationMeta?.source === "deterministic" && (
                      <p className="footnote body">
                        {explanationMeta.rejected
                          ? "Ответ LLM не прошёл проверку. Показано объяснение по результатам расчёта."
                          : "Показано объяснение по результатам расчёта без LLM."}
                      </p>
                    )}
                  </>
                )}
              </section>

              <section
                className="results-col"
                aria-label="Устойчивость и пояснения"
              >
                <p className="section-label caption">Чувствительность</p>
                <div>
                  <SensitivityViz analysis={analysis} />
                </div>
                {analysis.sensitivityNote && (
                  <p className="footnote body">{analysis.sensitivityNote}</p>
                )}

                <MethodCompare analysis={analysis} />
              </section>
            </div>
          </div>
        </main>
        {popup}
      </ProductShell>
    );
  }

  const missingFriendly = session.missing
    .map((m) => {
      const low = m.toLowerCase();
      if (low.includes("альтернатив") || low.includes("вариант"))
        return "варианты на выбор";
      if (low.includes("критер")) return "что для вас важно";
      if (low.includes("вес") || low.includes("важност"))
        return "насколько важно каждое условие";
      return m;
    })
    .join(", ");

  const criteriaHint = session.criteria.map((c) => c.name).join(", ");

  const metaChips = (
    <>
      {(session.context?.trim() ||
        (session.criteria.length > 0 ? "Ваш выбор" : "")) && (
        <span className="meta-context">
          {session.context?.trim() || "Ваш выбор"}
        </span>
      )}
      {!canAnalyze &&
        session.criteria.map((c) => (
          <span key={c.id}>
            {c.name}
            {c.importance === "high" ? " ★" : ""}
            {c.weightUncertain ? " ±" : ""}
            {Array.isArray(c.valueHint)
              ? ` ${c.valueHint[0]}–${c.valueHint[1]}`
              : ""}
          </span>
        ))}
      {session.alternatives.map((a) => (
        <span key={a.id} className="meta-alt">
          {a.name}
        </span>
      ))}
    </>
  );

  const clarifyNote = session.missing.length > 0 && !canAnalyze && (
    <p className="clarify" role="status">
      Уточните в диалоге {missingFriendly}.
    </p>
  );

  const sidePanels = (
    <>
      {offerDemo && !session.usedDemoData && (
        <div className="action-row sheet">
          <p className="body">Нет своих вариантов? Подставим демо.</p>
          <button type="button" disabled={busy} onClick={loadDemo}>
            Демо
          </button>
        </div>
      )}

      {showAltHelper && (
        <div className="alt-panel sheet">
          <div className="alt-panel-head">
            <p className="body">Свои варианты</p>
            <button
              type="button"
              className="alt-toggle"
              aria-expanded={altOpen}
              onClick={() => setAltOpen((v) => !v)}
            >
              {altOpen ? "Скрыть" : "Вставить"}
            </button>
          </div>
          {altOpen && (
            <>
              <p className="caption alt-hint">
                Каждый вариант укажите с новой строки в формате «Название:{" "}
                {criteriaHint || "к1, к2, …"}». Интервал — через дефис, например
                450-500.
              </p>
              <textarea
                ref={altRef}
                className="alt-paste"
                value={altPaste}
                aria-label="Свои варианты, по строке на вариант"
                onChange={(e) => {
                  setAltPaste(e.target.value);
                  setAltError("");
                }}
                rows={wide ? 6 : 4}
                placeholder={`ООО Альфа: 480, 5, 1.5, 100\nИП Бета: 450-470, 8, 0.8, 200`}
              />
              {altError && (
                <p className="alt-error caption" role="alert">
                  {altError}
                </p>
              )}
              <button
                type="button"
                className="btn-secondary alt-apply"
                disabled={busy || !altPaste.trim()}
                onClick={applyOwnAlternatives}
              >
                Применить варианты
              </button>
            </>
          )}
        </div>
      )}

      {canAnalyze && (
        <div className="session-review sheet" aria-label="Проверка данных">
          <div className="session-review-head">
            <p className="session-review-title body">Проверьте данные</p>
            <button
              type="button"
              className="alt-toggle"
              onClick={() => setAltOpen(!altOpen)}
            >
              {altOpen ? "К проверке" : "Варианты"}
            </button>
          </div>
          <p className="caption session-review-foot">
            Нажмите на критерий, чтобы изменить его название, направление или
            важность.
          </p>
          <ul className="crit-chips">
            {session.criteria.map((c) => (
              <li key={c.id}>
                <details>
                  <summary>
                    <div>
                      <strong>
                        {c.name || "Без названия"}{" "}
                        {Array.isArray(c.valueHint)
                          ? c.valueHint.join("–")
                          : c.valueHint}
                      </strong>
                      <p className="caption">
                        {c.direction === "min"
                          ? "Меньше лучше"
                          : "Больше лучше"}
                        {" · "}
                        {c.importance === "medium"
                          ? "средняя важность"
                          : IMPORTANCE_OPTS.find(
                              (o) => o.value === c.importance,
                            )?.label}
                        {c.weightUncertain && " · вес неточный"}
                      </p>
                    </div>
                    <InterfaceIcon name="edit" size={17} />
                  </summary>
                  <div className="crit-chip">
                    <input
                      className="crit-name"
                      value={c.name}
                      aria-label="Название критерия"
                      onChange={(e) =>
                        patchCriterion(c.id, { name: e.target.value })
                      }
                    />
                    <label className="crit-field">
                      <span className="caption">Направление</span>
                      <select
                        value={c.direction}
                        onChange={(e) =>
                          patchCriterion(c.id, {
                            direction: e.target.value as Direction,
                          })
                        }
                      >
                        <option value="min">меньше лучше</option>
                        <option value="max">больше лучше</option>
                      </select>
                    </label>
                    <label className="crit-field">
                      <span className="caption">Важность</span>
                      <select
                        value={c.importance}
                        onChange={(e) =>
                          patchCriterion(c.id, {
                            importance: e.target.value as Importance,
                          })
                        }
                      >
                        {IMPORTANCE_OPTS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="crit-check">
                      <input
                        type="checkbox"
                        checked={Boolean(c.weightUncertain)}
                        onChange={(e) =>
                          patchCriterion(c.id, {
                            weightUncertain: e.target.checked,
                          })
                        }
                      />
                      <span className="caption">Вес неточный</span>
                    </label>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );

  const messageLog = (
    <div className="messages" role="log" aria-live="polite" ref={messagesRef}>
      {messages.map((message, i) => (
        <MessageRow key={i} message={message} />
      ))}
      {activity && <ChatActivity activity={activity} />}
    </div>
  );

  const composer = (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (!draft.trim()) {
          textareaRef.current?.focus();
          return;
        }
        void send(draft);
      }}
    >
      <textarea
        ref={textareaRef}
        value={draft}
        maxLength={8000}
        readOnly={activity === "chat"}
        onChange={(e) => {
          setDraft(e.target.value);
          setFormError("");
        }}
        placeholder={
          hasUserMessage
            ? "Напишите сообщение…"
            : "Опишите, что вы выбираете и что для вас важно…"
        }
        aria-label="Сообщение"
        rows={2}
        enterKeyHint="send"
        required
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <ModelPicker
        models={models}
        selected={model}
        disabled={busy || checkingProviders || !models.length}
        placeholder={checkingProviders ? "Проверяем…" : lostModel ? "Выберите другую модель" : "Нет доступных моделей"}
        onChange={(value) => {
          setModelId(value);
          setFormError("");
        }}
      />
      {!hasUserMessage &&
        (draft && canChat ? (
          <button
            className="demo-button"
            type="button"
            onClick={() => {
              setDraft("");
              textareaRef.current?.focus();
            }}
          >
            <InterfaceIcon name="close" size={18} /> Очистить
          </button>
        ) : (
          <button
            className="demo-button"
            type="button"
            onClick={loadDemo}
            disabled={busy || exhausted}
          >
            <InterfaceIcon name="play" size={18} /> Загрузить пример
          </button>
        ))}
      <button
        className="btn-primary send"
        data-sending={activity === "chat"}
        type="submit"
        disabled={busy || !canChat || !draft.trim()}
        aria-label={hasUserMessage ? "Отправить" : "Начать диалог"}
        title="Отправить (Enter)"
      >
        {!hasUserMessage && "Начать диалог"}
        <InterfaceIcon name="arrow" size={20} />
      </button>
    </form>
  );

  const chatNotice = formError ? (
    <p className="form-error" role="alert">{formError}</p>
  ) : !exhausted && !canChat ? (
    <div className="chat-availability">
      {checkingProviders ? (
        <span role="status">Проверяем доступность диалога…</span>
      ) : (
        <>
          {lostModel ? (
            <span role="alert">Выбранная модель недоступна. Обновите список или выберите другую модель.</span>
          ) : (
            <span>
              {providerError ? "Не удалось проверить доступность диалога." : "Диалог с ИИ пока недоступен."}{" "}
              {openrouter?.configured === false && "Для OpenRouter Free не задан API-ключ. "}
              Можно {hasUserMessage ? "проверить данные" : "загрузить пример"} или{" "}
              <a href="/lab#problem">ввести данные в Лаборатории</a>.
            </span>
          )}
          {(providerError || lostModel || openrouter?.configured) && (
            <button type="button" className="text-button" onClick={reloadProviders}>Повторить</button>
          )}
        </>
      )}
    </div>
  ) : null;

  if (!hasUserMessage) {
    return (
      <ProductShell {...shellProps}>
        <Welcome busy={busy} onExample={(value) => {
          setDraft(value);
          setFormError("");
          textareaRef.current?.focus();
        }}>
          {composer}
          <QuotaNotice />
          {chatNotice}
        </Welcome>
        {popup}
      </ProductShell>
    );
  }

  return (
    <ProductShell {...shellProps}>
      <main className={"chat-page" + (taskOpen ? " is-task-open" : "")}>
        <div
          className="mobile-workspace-tabs"
          role="group"
          aria-label="Рабочая область"
        >
          <button
            type="button"
            aria-pressed={!taskOpen}
            onClick={() => setTaskOpen(false)}
          >
            Диалог
          </button>
          <button
            type="button"
            aria-pressed={taskOpen}
            onClick={() => setTaskOpen(true)}
          >
            Ваша задача{" "}
            <span>{session.criteria.length + session.alternatives.length}</span>
          </button>
        </div>
        <section className="conversation-panel" aria-label="Диалог">
          <h1 className="chat-title">Диалог с Klar</h1>
          {messageLog}
          <footer className="composer-dock">
            <div className="quick-row">
              {showDemoChip && (!wide || !offerDemo) && (
                <button type="button" disabled={busy} onClick={loadDemo}>
                  <InterfaceIcon name="play" size={16} /> Демо-варианты
                </button>
              )}
              {session.criteria.length >= 2 &&
                !canAnalyze &&
                (!wide || !altOpen) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setAltOpen(true);
                      setTaskOpen(true);
                    }}
                  >
                    <InterfaceIcon name="plus" size={16} /> Свои варианты
                  </button>
                )}
              {canAnalyze && !wide && (
                <button
                  type="button"
                  className="review-shortcut"
                  onClick={() => setTaskOpen(true)}
                >
                  Перейти к проверке данных{" "}
                  <InterfaceIcon name="arrow" size={16} />
                </button>
              )}
            </div>
            {composer}
            {(!wide || !canAnalyze || altOpen) && <QuotaNotice />}
            {chatNotice}
            {finePointer && canChat && (
              <p className="composer-footnote">
                Enter — отправить · Shift + Enter — новая строка
              </p>
            )}
          </footer>
        </section>
        <aside className="task-panel" aria-label="Данные выбора">
          <div className="panel-heading">
            <h2>
              <InterfaceIcon name="layers" /> Ваша задача
            </h2>
            <span className="draft-badge">
              {sessionConfirmed ? "Подтверждено" : "Черновик"}
            </span>
          </div>
          {showSessionMeta ? (
            <section className="task-overview sheet">
              <div className="task-counters">
                <span>
                  Варианты <strong>{session.alternatives.length}</strong>
                </span>
                <span>
                  Критерии <strong>{session.criteria.length}</strong>
                </span>
              </div>
              <div className="meta-cloud">{metaChips}</div>
              {session.usedDemoData && (
                <p className="demo-note">Демонстрационные данные</p>
              )}
              {session.alternatives.length > 0 && (
                <details className="score-matrix">
                  <summary>Значения по критериям</summary>
                  <div>
                    <table>
                      <thead>
                        <tr>
                          <th>Вариант</th>
                          {session.criteria.map((c) => (
                            <th key={c.id}>{c.name}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {session.alternatives.map((a) => (
                          <tr key={a.id}>
                            <th scope="row">{a.name}</th>
                            {session.criteria.map((c) => {
                              const v = a.scores[c.id];
                              return (
                                <td key={c.id}>
                                  {Array.isArray(v) ? v.join("–") : (v ?? "—")}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </section>
          ) : (
            <section className="task-placeholder sheet">
              <InterfaceIcon name="edit" size={24} />
              <p>Здесь появятся варианты и критерии из диалога.</p>
            </section>
          )}
          {clarifyNote}
          {(offerDemo || showAltHelper || canAnalyze) && (
            <fieldset
              className="task-editors"
              disabled={busy}
              aria-label="Редактирование задачи"
            >
              {sidePanels}
            </fieldset>
          )}
          {canAnalyze && !altOpen && (
            <div className="task-submit">
              <button
                type="button"
                className="btn-primary dock-cta"
                disabled={reviewBlocked || session.criteria.some((c) => !c.name.trim())}
                onClick={() =>
                  sessionConfirmed ? void analyze() : void confirmSession()
                }
              >
                {sessionConfirmed ? "Сравнить варианты" : "Данные верны"}
                <InterfaceIcon
                  name={sessionConfirmed ? "arrow" : "check"}
                  size={18}
                />
              </button>
              <QuotaNotice />
              {lostModel && !wide && <p className="form-error" role="alert">Выберите доступную модель на вкладке «Диалог».</p>}
              {reviewError && <p className="form-error" role="alert">{reviewError}</p>}
              {session.criteria.some((c) => !c.name.trim()) && (
                <p className="alt-error caption" role="alert">
                  Укажите название для каждого критерия.
                </p>
              )}
            </div>
          )}
          {!canAnalyze && (
            <div className="uncertainty-note">
              <InterfaceIcon name="bulb" size={19} />
              <p>
                Если точная сумма неизвестна, укажите диапазон, например «бюджет
                450–500 тысяч».
              </p>
            </div>
          )}
        </aside>
      </main>
      {popup}
    </ProductShell>
  );
}
