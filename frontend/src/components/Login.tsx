import { useState } from "react";
import type { Login as LoginMethod } from "../auth";
import { InterfaceIcon } from "./InterfaceIcon";
import { Modal } from "./Modal";

const accounts = [
  { name: "Анна", email: "anna@example.test" },
  { name: "Иван", email: "ivan@example.test" },
];

export function Login({ login, message, open, lab, close }: {
  login: LoginMethod;
  message: string;
  open: boolean;
  lab: boolean;
  close: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(email: string) {
    if (busy || login.mode !== "local") return;
    setError("");
    setBusy(true);
    try {
      await login.signIn(email);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось войти. Проверьте соединение и попробуйте снова.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;
  const title = lab ? "Вход в Лабораторию" : "Вход в Klar";
  const content = (
    <div className="login-content">
      {message && <p className="account-notice" role="status">{message}</p>}
      {login.mode === "unavailable" ? (
        <>
          <p>Вход временно недоступен. Попробуйте подключиться ещё раз.</p>
          <button type="button" className="btn-secondary" onClick={login.retry}>Повторить</button>
        </>
      ) : login.mode === "clerk" ? (
        <button type="button" className="btn-primary" aria-haspopup="dialog" onClick={login.open}>
          Войти или зарегистрироваться
        </button>
      ) : (
        <>
          <p className="muted">Локальный режим. Выберите тестовый аккаунт.</p>
          {accounts.map(({ name, email }) => (
            <button type="button" className="btn-secondary test-account" disabled={busy}
              key={email} onClick={() => void submit(email)}>
              <span><strong>{name}</strong><small>{email}</small></span>
              <InterfaceIcon name="arrow" size={18} />
            </button>
          ))}
          {error && <p className="form-error" role="alert">{error}</p>}
        </>
      )}
    </div>
  );
  return lab ? (
    <main className="access-page">
      <section className="sheet">
        <h1>{title}</h1>
        {content}
        <a className="text-button" href="/">На главную</a>
      </section>
    </main>
  ) : (
    <Modal title={title} onDismiss={close}>{content}</Modal>
  );
}
