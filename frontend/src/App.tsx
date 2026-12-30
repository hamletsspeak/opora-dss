import { Review } from "./components/Review";
import { OwnAlternativesForm } from "./components/OwnAlternativesForm";
import { FieldError } from "./api";
import {
  addCriterion,
  mergeDraft,
  collect,
  type Draft,
  type Issue,
} from "./alternativeDraft";
import {
  ChatActivity,
  MessageRow,
  type Activity,
} from "./components/ChatMessages";
import { Welcome } from "./components/Welcome";
import { QuotaNotice } from "./components/Account";
import { PromptField } from "./components/PromptField";
import { isPromptTooLong } from "./promptLimit";
import { ModelPicker } from "./components/ModelPicker";
import { dialogModels, useAccount } from "./account";
import { Modal } from "./components/Modal";
import "./components/decision.css";
import "./components/results.css";
import { useEffect, useId, useRef, useState } from "react";
import { useMediaQuery } from "./useMediaQuery";
import { useChatMotion } from "./useChatMotion";
import type { ChatMessage, Alternative, SessionState } from "./contracts";
import { ProductShell } from "./components/ProductShell";
import { InterfaceIcon } from "./components/InterfaceIcon";
import {
  extractMethodSlices,
  normalizeAnalysis,
  type FlexibleAnalysis,
} from "./analysisCompat";

import { readWorkspace, saveWorkspace, type Workspace } from "./workspace";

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

const WIDE_QUERY = "(min-width: 1081px)";
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";

interface AuditSummary {
  id: string;
  context: string;
  ts: number;
  ranking: FlexibleAnalysis["ranking"];
}

function TipHint({ label, text }: { label: string; text: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="tip-btn"
        aria-label={`Подсказка: ${label}`}
        aria-expanded={open}
        aria-controls={id}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <InterfaceIcon name="help" size={19} />
      </button>
      <span className="tip-bubble" id={id} hidden={!open}>
        {text}
      </span>
    </>
  );
}

function ReportActions({
  id,
  failed = false,
}: {
  id: string;
  failed?: boolean;
}) {
  const {
    client: { downloadResult },
  } = useAccount();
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
  const {
    client: { api },
  } = useAccount();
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

function scenarioChange(analysis: FlexibleAnalysis) {
  const point = analysis.sensitivity?.critical.find(
    (c) => c.flip_at != null && c.new_leader_names.length > 0,
  );
  if (!point || point.flip_at == null) return null;
  const weight = point.label.startsWith("w(");
  const label = point.label.replace(/^[wx]\((.*)\)$/, "$1");
  const show = (x: number) =>
    x.toLocaleString("ru-RU", {
      style: weight ? "percent" : "decimal",
      maximumSignificantDigits: 4,
    });
  const subject = weight
    ? `вес критерия «${label}»`
    : `оценка «${label.replace("; ", " · ")}»`;
  return `Если ${subject} изменится с ${show(point.base_value)} до ${show(point.flip_at)}, лидером может стать ${point.new_leader_names.join(", ")}.`;
}

function SensitivityViz({
  analysis,
  auditId,
}: {
  analysis: FlexibleAnalysis;
  auditId?: string;
}) {
  return (
    <div className="sens-viz sheet">
      {analysis.sensitivity?.critical.length ? (
        <details className="sensitivity-details">
          <summary>
            Границы смены лидера ({analysis.sensitivity.critical.length})
          </summary>
          <ul>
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
      {analysis.sensitivityNote && (
        <details className="sensitivity-details">
          <summary>Подробности расчёта</summary>
          <p className="footnote body">{analysis.sensitivityNote}</p>
        </details>
      )}
      {auditId && (
        <a href={`/lab?audit=${encodeURIComponent(auditId)}#sensitivity`}>
          Проверить устойчивость в Лаборатории{" "}
          <InterfaceIcon name="arrow" size={16} />
        </a>
      )}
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

export default function App({
  initialText,
  local,
}: {
  initialText: string;
  local: boolean;
}) {
  const account = useAccount();
  const {
    client: { api },
    profile: { quota },
    openrouter,
    checkingProviders,
    providerError,
    reloadProviders,
  } = account;
  const exhausted = quota.remaining === 0;
  const models = dialogModels(account);
  const owner = account.profile.id;
  const [saved] = useState(() => (initialText ? null : readWorkspace(owner)));
  const [modelId, setModelId] = useState(saved?.modelId ?? "");
  if (!modelId && models.length) setModelId(models[0].value);
  const model = models.find((option) => option.value === modelId);
  const lostModel = !!modelId && !model;
  const canChat = !exhausted && !checkingProviders && (local || !!model);
  const [criteriaOpen, setCriteriaOpen] = useState(saved?.criteriaOpen ?? false);
  const [activeRowId, setActiveRowId] = useState(saved?.activeRowId);
  const [saveFailed, setSaveFailed] = useState(false);
  const [screen, setScreen] = useState<Workspace["screen"]>(
    saved?.screen ?? "setup",
  );
  const [messages, setMessages] = useState<ChatMessage[]>(
    saved?.messages ?? [],
  );
  const [session, setSession] = useState<SessionState>(
    saved?.session ?? initialDraft,
  );
  const [draft, setDraft] = useState(saved?.draft ?? initialText);
  const [cleared, setCleared] = useState("");
  const [formError, setFormError] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [activity, setActivity] = useState<Activity | null>(null);
  const busy = activity !== null;
  const [offerDemo, setOfferDemo] = useState(saved?.offerDemo ?? false);
  const [canAnalyze, setCanAnalyze] = useState(saved?.canAnalyze ?? false);
  const [analysis, setAnalysis] = useState<FlexibleAnalysis | null>(
    saved?.analysis ?? null,
  );
  const [explanation, setExplanation] = useState(saved?.explanation ?? "");
  const [explanationMeta, setExplanationMeta] = useState<
    Workspace["explanationMeta"]
  >(saved?.explanationMeta ?? null);
  const [lastAudit, setLastAudit] = useState<Workspace["lastAudit"]>(
    saved?.lastAudit ?? null,
  );
  const [sessionConfirmed, setSessionConfirmed] = useState(
    saved?.sessionConfirmed ?? false,
  );
  const reviewBlocked =
    busy || exhausted || (sessionConfirmed && (checkingProviders || lostModel));
  const [own, setOwn] = useState(() => saved?.own ?? mergeDraft(initialDraft));
  const [dirty, setDirty] = useState(saved?.dirty ?? false);
  const [editBase, setEditBase] = useState(saved?.editBase ?? null);
  const [issue, setIssue] = useState<Issue>();
  const discard = () =>
    !dirty || window.confirm("Сбросить несохранённый черновик?");
  const [altError, setAltError] = useState("");
  const [altOpen, setAltOpen] = useState(saved?.altOpen ?? false);
  const [modal, setModal] = useState<"help" | "history" | "discard" | null>(
    null,
  );
  const [taskOpen, setTaskOpen] = useState(saved?.taskOpen ?? false);
  const wide = useMediaQuery(WIDE_QUERY);
  const finePointer = useMediaQuery(FINE_POINTER_QUERY);
  const messagesRef = useRef<HTMLDivElement>(null);
  useChatMotion(messagesRef, messages.length);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const hasUserMessage = messages.some((m) => m.role === "user");
  const saveNotice = saveFailed && (
    <p role="alert" className="form-error">
      Не удалось сохранить задачу в этой вкладке. Не обновляйте страницу до
      завершения сравнения.
    </p>
  );
  useEffect(() => {
    // Keep the last complete state while a request is in flight.
    if (busy) return;
    const save = () => {
      const ok = saveWorkspace(owner, {
        screen,
        messages,
        session,
        draft,
        own,
        offerDemo,
        canAnalyze,
        sessionConfirmed,
        taskOpen,
        altOpen,
        editBase,
        activeRowId,
        criteriaOpen,
        modelId,
        dirty,
        analysis,
        explanation,
        explanationMeta,
        lastAudit,
      });
      setSaveFailed(!ok);
    };
    const timer = window.setTimeout(save, draft || dirty ? 120 : 0);
    window.addEventListener("pagehide", save);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", save);
    };
  }, [
    busy,
    owner,
    screen,
    messages,
    session,
    draft,
    own,
    offerDemo,
    canAnalyze,
    sessionConfirmed,
    taskOpen,
    altOpen,
    editBase,
    activeRowId,
    criteriaOpen,
    modelId,
    dirty,
    analysis,
    explanation,
    explanationMeta,
    lastAudit,
  ]);
  const showDemoChip =
    offerDemo && !dirty && !session.usedDemoData && !canAnalyze;
  const showAltHelper = altOpen || !canAnalyze;
  const needsCriteria = own.criteria.length < 2 || !!own.pendingDirections?.length ||
    own.criteria.some(c=>!c.name.trim() || c.input?.confirmed === false);
  function editData() {
    setEditBase({ session, screen: screen === "results" ? "results" : "chat" });
    setScreen("chat");
    setTaskOpen(true);
    setAltOpen(true);
    requestAnimationFrame(() => {
      document.querySelector(".task-panel")?.scrollTo({ top: 0 });
      document
        .querySelector<HTMLElement>(".own-switch select")
        ?.focus({ preventScroll: true });
    });
  }

  function cancelEdit() {
    if (!editBase || busy) return;
    setSession(editBase.session);
    setOwn(mergeDraft(editBase.session));
    setCanAnalyze(true);
    setDirty(false);
    setIssue(undefined);
    setAltError("");
    setFormError("");
    setAltOpen(false);
    setCriteriaOpen(false);
    setEditBase(null);
    setScreen(editBase.screen);
    requestAnimationFrame(() => {
      document.querySelector(".task-panel")?.scrollTo({ top: 0 });
      document
        .querySelector<HTMLElement>(
          ".results-actions .btn-primary, .review-heading button",
        )
        ?.focus({ preventScroll: true });
    });
  }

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
    if (screen !== "chat" || !finePointer || taskOpen) return;
    textareaRef.current?.focus({ preventScroll: true });
  }, [screen, finePointer, taskOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || screen !== "chat") return;
    const scale =
      parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 36 * scale), 112 * scale)}px`;
  }, [draft, screen]);

  function invalidateResults() {
    setEditBase(null);
    setReviewError("");
    setAnalysis(null);
    setExplanation("");
    setLastAudit(null);
  }

  function changeOwn(next: Draft, context = session.context) {
    // Keep the last confirmed analysis available for cancellation until a successful submission.
    setCanAnalyze(false);
    setDirty(true);
    setOwn(next);
    setIssue(undefined);
    setAltError("");
    setSession({
      ...session,
      context,
      criteria: next.criteria,
      alternatives: [],
      readyForAnalysis: false,
      usedDemoData: false,
    });
  }

  async function applyOwnAlternatives(alternatives: Alternative[]) {
    if (editBase && !dirty) return cancelEdit();
    setIssue(undefined);
    setAltError("");
    setActivity("alternatives");
    try {
      const result = await api<{
        session: SessionState;
        canAnalyze: boolean;
        reply: string;
      }>("/alternatives", {
        session: {
          ...session,
          context: session.context.trim(),
          alternatives: [],
        },
        alternatives,
      });
      if (
        !result.canAnalyze ||
        result.session?.alternatives?.length !== alternatives.length ||
        result.session.criteria?.length !== session.criteria.length ||
        !result.reply
      )
        throw new Error("Ответ неполный. Повторите проверку.");
      invalidateResults();
      setDirty(false);
      setOwn(mergeDraft(result.session, own));
      setSession(result.session);
      requestAnimationFrame(() =>
        document.querySelector(".task-panel")?.scrollTo({ top: 0 }),
      );
      setCanAnalyze(result.canAnalyze);
      setOfferDemo(false);
      setSessionConfirmed(false);
      setAltOpen(false);
      setCriteriaOpen(false);
      setMessages((m) => [...m, { role: "assistant", content: result.reply }]);
    } catch (e) {
      if (e instanceof FieldError) setIssue(e.issue);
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
      if (!result.session?.readyForAnalysis)
        throw new Error("Сервер не подтвердил данные.");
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
    if (dirty && /демо|новая задача/i.test(trimmed) && !discard()) return;
    if (
      dirty &&
      (own.pendingDirections?.length ||
        own.criteria.some(
          (c) =>
            !c.name.trim() ||
            (c.input?.confirmed === false &&
              (c.input.min != null || c.input.max != null)),
        ))
    ) {
      setFormError("Завершите настройку критериев во вкладке «Ваша задача».");
      return;
    }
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
        ...model?.request,
        message: trimmed,
        // prior history only — current turn is `message` (QA: avoid duplicate user turn)
        messages,
        session: dirty
          ? {
              ...session,
              alternatives: collect(own).alternatives.filter((a) => a.name),
            }
          : session,
      });
      if (data.llm?.mode === "rules" && data.llm.error) {
        throw new Error(
          data.llm.error.code === "rate_limit"
            ? "Провайдер временно ограничил запросы к этой модели. Выберите другую модель или повторите позже."
            : "Модель не смогла обработать запрос. Попробуйте ещё раз или выберите другую модель.",
        );
      }
      if (!data.unchanged) {
        if (
          !Array.isArray(data.session?.criteria) ||
          !Array.isArray(data.session.alternatives) ||
          !data.reply
        )
          throw new Error("Ответ неполный. Повторите запрос.");
        invalidateResults();
        const preserve = dirty && !data.session.usedDemoData;
        setOwn(
          mergeDraft(
            data.session,
            preserve ? own : undefined,
            !data.session.usedDemoData,
          ),
        );
        setDirty(preserve);
        setAltError("");
        setIssue(undefined);
        setSession(data.session);
        setOfferDemo(data.offerDemo);
        setCanAnalyze(data.canAnalyze && !preserve);
        setAltOpen(false);
        setCriteriaOpen(false);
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
      setFormError(
        e instanceof Error
          ? e.message
          : "Не удалось отправить сообщение. Попробуйте ещё раз.",
      );
    } finally {
      setActivity(null);
      if (finePointer)
        requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }

  async function loadDemo() {
    if (!discard()) return;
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
      const keep = dirty && !data.session.usedDemoData;
      setDirty(keep);
      if (!keep) setOwn(mergeDraft(data.session));
      setIssue(undefined);
      setAltError("");
      setSession(data.session);
      setCanAnalyze(data.canAnalyze && !keep);
      setOfferDemo(false);
      setAltOpen(false);
      setCriteriaOpen(false);
      setSessionConfirmed(false);
      setMessages((m) => [...m, { role: "assistant", content: data.reply }]);
    } catch (e) {
      setMessages(messages);
      if (!hasUserMessage) setScreen("setup");
      setTaskOpen(false);
      setFormError(
        e instanceof Error
          ? e.message
          : "Не удалось загрузить пример. Попробуйте ещё раз.",
      );
    } finally {
      setActivity(null);
    }
  }

  async function analyze() {
    if (!sessionConfirmed || reviewBlocked || analysis) return;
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
      setReviewError(
        e instanceof Error
          ? e.message
          : "Не удалось сравнить варианты. Попробуйте ещё раз.",
      );
    } finally {
      setActivity(null);
    }
  }

  function resetAll() {
    setCleared("");
    setFormError("");
    setReviewError("");
    setMessages([]);
    setEditBase(null);
    setActiveRowId(undefined);
    setSession(initialDraft);
    setAnalysis(null);
    setExplanation("");
    setLastAudit(null);
    setCanAnalyze(false);
    setSessionConfirmed(false);
    setOwn(mergeDraft(initialDraft));
    setDirty(false);
    setIssue(undefined);
    setAltError("");
    setAltOpen(false);
    setCriteriaOpen(false);
    setOfferDemo(false);
    setDraft("");
    setActivity(null);
    setModal(null);
    setTaskOpen(false);
    setScreen("setup");
  }

  function startFresh() {
    resetAll();
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  const popup =
    modal === "discard" ? (
      <Modal title="Начать новую задачу?" onDismiss={() => setModal(null)}>
        <p className="muted">
          Текущий черновик будет удалён. Готовые сравнения останутся в истории.
        </p>
        <div className="account-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setModal(null)}
          >
            Оставить черновик
          </button>
          <button
            type="button"
            className="btn-primary discard-draft"
            onClick={startFresh}
          >
            Удалить и начать
          </button>
        </div>
      </Modal>
    ) : (
      modal && (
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
      )
    );

  const hasResults = analysis !== null && !editBase;
  const shellProps = {
    stage: screen,
    onNew: () => {
      if (dirty || draft.trim() || (hasUserMessage && !analysis))
        setModal("discard");
      else startFresh();
    },
    onChat: () => {
      setTaskOpen(false);
      if (hasUserMessage) setScreen("chat");
      else textareaRef.current?.focus();
    },
    onResults: () => setScreen("results"),
    hasResults,
    onHelp: () => setModal("help"),
    onHistory: () => setModal("history"),
    busy,
  };

  if (screen === "results" && analysis) {
    const contextLabel =
      session.context?.trim() ||
      (session.usedDemoData ? "Выбор поставщика" : "Ваш выбор");
    const [leader, runner] = analysis.ranking;
    const change = scenarioChange(analysis);
    const percentage = (value: number) =>
      value.toLocaleString("ru-RU", {
        style: "percent",
        maximumFractionDigits:
          value > 0 && (value < 0.001 || value > 0.999) ? 3 : 2,
      });
    const tied = runner && runner.winRate === leader.winRate;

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
                <button
                  type="button"
                  className="btn-primary"
                  onClick={editData}
                >
                  <InterfaceIcon name="edit" size={17} /> Изменить данные
                </button>
              </div>
            </div>

            <QuotaNotice />
            {saveNotice}
            <section className="result-leader">
              <h2>
                {tied ? (
                  "Первые варианты идут вровень"
                ) : (
                  <>
                    Чаще всего побеждает <strong>{leader.name}</strong>
                  </>
                )}
              </h2>
              <p>
                {tied ? leader.name + " занимает" : "Занимает"} первое место в{" "}
                <b>{percentage(leader.winRate)}</b> сценариев
                {runner && (
                  <>
                    , {runner.name} — в <b>{percentage(runner.winRate)}</b>
                  </>
                )}
                .
              </p>
              {change && (
                <p className="result-change">
                  <InterfaceIcon name="sliders" size={18} />
                  <span>{change}</span>
                </p>
              )}
              <p className="caption">
                Симуляций — {analysis.samples.toLocaleString("ru-RU")}. Доля
                побед в расчёте не гарантирует успех в реальности.
              </p>
            </section>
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
                            {percentage(r.winRate)}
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
                          Среднее место ·{" "}
                          {r.meanRank.toLocaleString("ru-RU", {
                            maximumFractionDigits: 1,
                          })}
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
                <p className="section-label caption">
                  Что может изменить результат
                </p>
                <SensitivityViz analysis={analysis} auditId={lastAudit?.id} />
                <MethodCompare analysis={analysis} />
                {lastAudit && (
                  <details className="export-options" open={lastAudit.failed}>
                    <summary>Скачать отчёт</summary>
                    <ReportActions
                      id={lastAudit.id}
                      failed={lastAudit.failed}
                    />
                  </details>
                )}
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

  const clarifyNote = !altOpen && session.missing.length > 0 && !canAnalyze && (
    <p className="clarify" role="status">
      Уточните в диалоге {missingFriendly}.
    </p>
  );

  const sidePanels = (
    <>
      {showAltHelper ? (
        <>
          <OwnAlternativesForm
            editing={criteriaOpen}
            setEditing={setCriteriaOpen}
            draft={own}
            activeRowId={activeRowId}
            onSelectRow={setActiveRowId}
            context={session.context}
            unchangedResult={editBase?.screen === "results" && !dirty}
            onChange={changeOwn}
            onApply={applyOwnAlternatives}
            serverIssue={issue}
          />
          {altError && (
            <p className="alt-error caption" role="alert">
              {altError}
            </p>
          )}
          {showDemoChip && wide && (
            <button type="button" className="alt-toggle" onClick={loadDemo}>
              <InterfaceIcon name="play" size={16}/> Демо поставщиков
            </button>
          )}
        </>
      ) : (
        <Review session={session} edit={editData} />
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

  const modelPicker = (
    <ModelPicker
      models={models}
      selected={model}
      disabled={busy || checkingProviders || !models.length}
      placeholder={
        checkingProviders
          ? "Проверяем…"
          : lostModel
            ? "Выберите другую модель"
            : "Нет доступных моделей"
      }
      onChange={(value) => {
        setModelId(value);
        setFormError("");
      }}
    />
  );
  const promptTooLong = isPromptTooLong(draft);
  const composer = (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (!draft.trim() || promptTooLong) {
          textareaRef.current?.focus();
          return;
        }
        void send(draft);
      }}
    >
      <PromptField
        ref={textareaRef}
        value={draft}
        showExamples={!hasUserMessage}
        readOnly={activity === "chat"}
        onChange={(e) => {
          setDraft(e.target.value);
          setCleared("");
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
      {local ? (
        <span className="caption">Локальный разбор по правилам</span>
      ) : (
        !hasUserMessage && modelPicker
      )}
      {!hasUserMessage &&
        (draft && canChat ? (
          <button
            className="demo-button"
            type="button"
            onClick={() => {
              setCleared(draft);
              setDraft("");
              textareaRef.current?.focus();
            }}
          >
            <InterfaceIcon name="close" size={18} /> Очистить
          </button>
        ) : cleared ? (
          <button
            className="demo-button"
            type="button"
            onClick={() => {
              setDraft(cleared);
              setCleared("");
              textareaRef.current?.focus();
            }}
          >
            <InterfaceIcon name="back" size={18} /> Вернуть текст
          </button>
        ) : (
          <button
            className="demo-button"
            type="button"
            onClick={loadDemo}
            disabled={busy || exhausted}
          >
            <InterfaceIcon name="play" size={18} /> Демо поставщиков
          </button>
        ))}
      <button
        className="btn-primary send"
        data-sending={activity === "chat"}
        type="submit"
        disabled={busy || !canChat || !draft.trim() || promptTooLong}
        aria-label={hasUserMessage ? "Отправить" : "Начать диалог"}
        title="Отправить (Enter)"
      >
        {!hasUserMessage && "Начать диалог"}
        <InterfaceIcon name="arrow" size={20} />
      </button>
    </form>
  );

  const chatNotice = formError ? (
    <p className="form-error" role="alert">
      {formError}
    </p>
  ) : !exhausted && !canChat ? (
    <div className="chat-availability">
      {checkingProviders ? (
        <span role="status">Проверяем доступность диалога…</span>
      ) : (
        <>
          {lostModel ? (
            <span role="alert">
              Выбранная модель недоступна. Обновите список или выберите другую
              модель.
            </span>
          ) : (
            <span>
              {providerError
                ? "Не удалось проверить доступность диалога."
                : "Диалог с ИИ пока недоступен."}{" "}
              {openrouter?.configured === false &&
                "Для OpenRouter Free не задан API-ключ. "}
              Можно {hasUserMessage ? "проверить данные" : "загрузить пример"}{" "}
              или <a href="/lab#problem">ввести данные в Лаборатории</a>.
            </span>
          )}
          {(providerError || lostModel || openrouter?.configured) && (
            <button
              type="button"
              className="text-button"
              onClick={reloadProviders}
            >
              Повторить
            </button>
          )}
        </>
      )}
    </div>
  ) : null;

  if (!hasUserMessage) {
    return (
      <ProductShell {...shellProps}>
        <Welcome
          draft={draft}
          busy={busy}
          onExample={(value) => {
            setCleared("");
            setDraft(value);
            setFormError("");
            textareaRef.current?.focus();
          }}
        >
          {composer}
          {saveNotice}
          <QuotaNotice />
          {chatNotice}
          <button
            type="button"
            className="alt-toggle"
            disabled={busy || exhausted || promptTooLong}
            onClick={() => {
              setMessages([
                { role: "user", content: draft.trim() || "Заполнить вручную" },
              ]);
              const manual = addCriterion(mergeDraft(initialDraft));
              setAltOpen(true);
              setOwn(manual);
              requestAnimationFrame(() =>
                document
                  .querySelector<HTMLElement>(".own > label input")
                  ?.focus({ preventScroll: true }),
              );
              setDirty(true);
              setSession({
                ...initialDraft,
                criteria: manual.criteria,
                context:
                  draft.trim().length > 160
                    ? draft.trim().slice(0, 159).trimEnd() + "…"
                    : draft.trim(),
              });
              setDraft("");
              setFormError("");
              setScreen("chat");
              setTaskOpen(true);
            }}
          >
            Заполнить вручную
          </button>
        </Welcome>
        {popup}
      </ProductShell>
    );
  }

  return (
    <ProductShell {...shellProps}>
      <main
        className={
          "chat-page" +
          (taskOpen ? " is-task-open" : "") +
          (!showAltHelper || altOpen ? " reviewing" : "")
        }
      >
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
            Ваша задача
          </button>
        </div>
        <section className="conversation-panel" aria-label="Диалог">
          <div className="conversation-head">
            <h1 className="chat-title">Диалог с Klar</h1>
            {!local && modelPicker}
          </div>
          {messageLog}
          {!taskOpen && !wide && saveNotice}
          <footer className="composer-dock">
            <div className="quick-row">
              {showDemoChip && !wide && (
                <button type="button" disabled={busy} onClick={loadDemo}>
                  <InterfaceIcon name="play" size={16} /> Демо поставщиков
                </button>
              )}
              {session.criteria.length >= 2 &&
                !canAnalyze &&
                !altOpen &&
                !wide && (
                  <button
                    type="button"
                    disabled={busy}
                    className={showDemoChip ? undefined : "review-shortcut"}
                    onClick={() => {
                      setTaskOpen(true);
                    }}
                  >
                    {needsCriteria ? "Настроить критерии" : "Заполнить варианты"} <InterfaceIcon name="arrow" size={16} />
                  </button>
                )}
              {hasResults ? (
                <button type="button" className="review-shortcut" onClick={shellProps.onResults}>
                  К результату <InterfaceIcon name="arrow" size={16} />
                </button>
              ) : (canAnalyze || altOpen) && !wide && (
                <button
                  type="button"
                  className="review-shortcut"
                  onClick={() => setTaskOpen(true)}
                >
                  {altOpen
                    ? "Продолжить редактирование"
                    : "Перейти к проверке данных"}{" "}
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
              <InterfaceIcon name="layers" />{" "}
              {showAltHelper && !wide ? "Данные сравнения" : "Ваша задача"}
            </h2>
            {editBase ? (
              <button
                type="button"
                className="cancel-edit"
                disabled={busy}
                onClick={cancelEdit}
              >
                {dirty
                  ? "Отменить изменения"
                  : editBase.screen === "results"
                    ? "К результату"
                    : "К проверке"}
              </button>
            ) : (
              <span className="draft-badge">
                {altOpen
                  ? "Редактирование"
                  : sessionConfirmed
                    ? "Подтверждено"
                    : "Черновик"}
              </span>
            )}
          </div>
          {saveNotice}
          {!showAltHelper ? (
            <section className="task-overview sheet">
              <div className="task-counters">
                <span>
                  Варианты <strong>{session.alternatives.length}</strong>
                </span>
                <span>
                  Критерии <strong>{session.criteria.length}</strong>
                </span>
              </div>
              <p className="meta-context">{session.context.trim() || "Ваш выбор"}</p>
              {session.usedDemoData && (
                <p className="demo-note">Демонстрационные данные</p>
              )}
            </section>
          ) : !altOpen && !dirty && session.context.trim() && !needsCriteria ? (
            <p className="meta-context">{session.context}</p>
          ) : null}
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
            <div className="task-submit" aria-live="polite">
              <button
                type="button"
                className="btn-primary dock-cta"
                disabled={
                  hasResults ? busy : reviewBlocked || session.criteria.some((c) => !c.name.trim())
                }
                onClick={() =>
                  hasResults ? shellProps.onResults() : sessionConfirmed ? void analyze() : void confirmSession()
                }
              >
                <span>
                  {hasResults ? "К результату" : activity === "analysis"
                    ? "Сравниваем…"
                    : activity === "confirm"
                      ? "Проверяем…"
                      : sessionConfirmed
                        ? "Сравнить варианты"
                        : "Данные верны"}
                </span>
                <InterfaceIcon
                  name={sessionConfirmed ? "arrow" : "check"}
                  size={18}
                />
              </button>
              <QuotaNotice />
              {lostModel && !wide && !hasResults && (
                <p className="form-error" role="alert">
                  Выберите доступную модель на вкладке «Диалог».
                </p>
              )}
              {reviewError && (
                <p className="form-error" role="alert">
                  {reviewError}
                </p>
              )}
              {session.criteria.some((c) => !c.name.trim()) && (
                <p className="alt-error caption" role="alert">
                  Укажите название для каждого критерия.
                </p>
              )}
            </div>
          )}
        </aside>
      </main>
      {popup}
    </ProductShell>
  );
}
