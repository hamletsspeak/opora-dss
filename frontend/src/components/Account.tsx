import { useEffect, useState, type ReactNode } from "react";
import { AccountContext, balance, comparisons, useAccount, type ProviderList } from "../account";
import type { AccountApi, Profile } from "../api";
import { InterfaceIcon } from "./InterfaceIcon";
import { Modal } from "./Modal";

const statusNames: Record<Profile["billing"]["status"], string> = {
  unavailable: "Подписка недоступна",
  inactive: "Нет подписки",
  pending: "Оплата проверяется",
  active: "Подписка активна",
  cancelled: "Подписка отменена",
  expired: "Срок подписки истёк",
};

function offerPeriod(period: string) {
  const names: Record<string, string> = {
    month: "месяц", monthly: "месяц", year: "год", yearly: "год",
    week: "неделя", day: "день",
  };
  return names[period] ?? period;
}

function ProfilePanel({ logout }: { logout: () => void }) {
  const { profile, client } = useAccount();
  const { quota, billing } = profile;
  const { offer, status, validUntil } = billing;
  const [action, setAction] = useState<"checkout" | "cancel" | "refresh" | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const busy = action !== null;

  async function perform(kind: NonNullable<typeof action>) {
    if (busy) return;
    setError("");
    setNotice("");
    setAction(kind);
    let payment: Window | null = null;
    try {
      if (kind === "checkout") {
        // Open during the click to preserve the form in this tab and avoid
        // creating an order if the browser blocks the payment window.
        payment = window.open("about:blank", "_blank");
        if (!payment) throw new Error("Разрешите всплывающие окна для Klar и попробуйте ещё раз.");
        payment.opener = null;
        payment.document.title = "Оплата · Klar";
        payment.document.body.textContent = "Открываем страницу оплаты…";
        const { redirect } = await client.api<{ redirect: string }>("/billing/checkout", {});
        const url = URL.parse(redirect);
        if (!url || url.protocol !== "https:" || url.username || url.password) {
          throw new Error("Сервер не вернул безопасную ссылку для оплаты.");
        }
        if (payment.closed) throw new Error("Окно оплаты закрыто. Обновите статус подписки.");
        payment.location.replace(url.href);
        payment = null;
        setNotice("Оплата открыта в отдельном окне. После оплаты вернитесь сюда и проверьте статус.");
      }
      if (kind === "cancel") {
        await client.api("/billing/cancel", {});
        setConfirmCancel(false);
      }
      await client.refreshProfile();
      if (kind === "refresh") setNotice("Статус обновлён.");
    } catch (e) {
      payment?.close();
      setError(e instanceof Error ? e.message : "Не удалось обновить подписку.");
    } finally {
      setAction(null);
    }
  }

  return (
    <div className="account-panel">
      <div>
        <p className="account-email">{profile.email}</p>
        <p className="muted">
          {balance(quota)}
          {quota.kind !== "unlimited" && ` · лимит ${quota.limit.toLocaleString("ru-RU")}`}
        </p>
      </div>
      <section>
        <h3 role="status">{statusNames[status]}</h3>
        {validUntil && Number.isFinite(Date.parse(validUntil)) && (
          <p className="muted">
            {status === "expired" ? "Доступ действовал до " : "Доступ до "}
            <time dateTime={validUntil}>
              {new Date(validUntil).toLocaleString("ru-RU", { dateStyle: "long", timeStyle: "short" })}
            </time>
          </p>
        )}
        {status === "pending" && quota.kind !== "unlimited" && (
          <p className="muted">Лимит изменится после подтверждения платежа. Повторно платить не нужно.</p>
        )}
        {quota.kind === "unlimited" ? null : !offer || status === "unavailable" ? (
          <p className="muted">Тарифы пока недоступны. История и скачивание отчётов остаются доступны.</p>
        ) : (
          <div className="account-offer">
            <p>
              <strong>{comparisons(offer.limit)}</strong> · {offerPeriod(offer.period)}
            </p>
            <strong>
              {offer.price.toLocaleString("ru-RU", { style: "currency", currency: offer.currency })}
            </strong>
            {status !== "active" && status !== "pending" && (
              <button type="button" className="btn-primary" disabled={busy} onClick={() => void perform("checkout")}>
                {action === "checkout" ? "Открываем оплату…" : "Перейти к оплате"}
                <InterfaceIcon name="external" size={17} />
              </button>
            )}
          </div>
        )}
        {status === "active" && (
          confirmCancel ? (
            <div className="cancel-confirm">
              <p>Отменить подписку?</p>
              <button className="btn-secondary" type="button" disabled={busy} onClick={() => setConfirmCancel(false)}>
                Оставить
              </button>
              <button className="text-button danger" type="button" disabled={busy} onClick={() => void perform("cancel")}>
                {action === "cancel" ? "Отменяем…" : "Да, отменить"}
              </button>
            </div>
          ) : (
            <button type="button" className="text-button" disabled={busy} onClick={() => setConfirmCancel(true)}>
              Отменить подписку
            </button>
          )
        )}
      </section>
      {notice && <p className="account-notice" role="status">{notice}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="account-actions">
        <button className="btn-secondary" type="button" disabled={busy} onClick={() => void perform("refresh")}>
          {action === "refresh" ? "Проверяем…" : "Обновить статус"}
        </button>
        <button className="text-button" type="button" disabled={busy} onClick={logout}>Выйти</button>
      </div>
    </div>
  );
}

export function QuotaNotice() {
  const { profile: { quota, billing }, openProfile } = useAccount();
  if (quota.kind === "unlimited") return null;
  return (
    <div className={`quota-notice${quota.remaining ? "" : " exhausted"}`}>
      <span role="status">{balance(quota)}</span>
      {!quota.remaining && (
        <button type="button" className="btn-secondary" onClick={openProfile}>
          {billing.status === "pending" ? "Оплата проверяется" : "Выбрать тариф"}
        </button>
      )}
    </div>
  );
}

export function AccountProvider({ children, client, profile, logout }: {
  children: ReactNode;
  client: AccountApi;
  profile: Profile;
  logout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [providerState, setProviderState] = useState<ProviderList & {
    checking: boolean;
    error: boolean;
  }>({ providers: [], checking: true, error: false });
  const [attempt, setAttempt] = useState(0);
  const [refreshError, setRefreshError] = useState(false);
  useEffect(() => {
    let active = true;
    void client.api<ProviderList & { default: string | null }>("/v1/llm/providers").then((result) => {
      if (!active) return;
      setProviderState({
        providers: result.providers
          .filter((p) => p.configured && p.id && p.id !== "mock" &&
            (p.id !== "openrouter" || result.openrouter?.configured !== false))
          .sort((a, b) => Number(b.id === result.default) - Number(a.id === result.default)),
        openrouter: result.openrouter,
        checking: false,
        error: false,
      });
    }).catch(() => {
      if (!active) return;
      setProviderState({ providers: [], checking: false, error: true });
    });
    return () => { active = false; };
  }, [client, attempt]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (document.hidden) return;
      void client.refreshProfile().then(() => {
        if (active) setRefreshError(false);
      }).catch(() => {
        if (active) setRefreshError(true);
      });
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [client]);

  return (
    <AccountContext.Provider value={{
      profile, client, openProfile: () => setOpen(true),
      providers: providerState.providers,
      openrouter: providerState.openrouter,
      checkingProviders: providerState.checking,
      providerError: providerState.error,
      reloadProviders: () => {
        setProviderState((state) => ({ ...state, checking: true, error: false }));
        setAttempt((n) => n + 1);
      },
    }}>
      {children}
      {open && (
        <Modal title="Профиль" onDismiss={() => setOpen(false)}>
          {refreshError && (
            <p className="form-error" role="alert">Не удалось обновить профиль. Показаны последние полученные данные.</p>
          )}
          <ProfilePanel logout={logout} />
        </Modal>
      )}
    </AccountContext.Provider>
  );
}
