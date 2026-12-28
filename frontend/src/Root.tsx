import { Suspense, useEffect, useState, type ReactNode } from "react";
import App from "./App";
import Lab from "./lab/Lab";
import { returnPath, useAccess, type Auth } from "./auth";
import { useLaunch } from "./useLaunch";
import { AccountProvider } from "./components/Account";
import { Login } from "./components/Login";
import { PublicLayout } from "./components/ProductShell";
import { Showcase } from "./components/Welcome";

const lab = returnPath === "/lab";
const draftKey = "klar-guest-draft";

export function Launch({ children }: { children: ReactNode }) {
  useLaunch();
  return <Suspense fallback={<Root auth="checking" />}>{children}</Suspense>;
}

function Checking() {
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setDelayed(true), 15000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div>
      <p role="status" className="muted">Проверяем доступ…</p>
      {delayed && <button className="btn-secondary" onClick={() => window.location.reload()}>Повторить</button>}
    </div>
  );
}

export function Root({ auth, sessionId }: { auth: Auth; sessionId?: string }) {
  const access = useAccess(auth, sessionId);
  const [loginOpen, setLoginOpen] = useState(false);
  const [draft, setDraft] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey) ?? "";
    } catch {
      return "";
    }
  });
  const [accountDraft, setAccountDraft] = useState("");
  const authMessage = access.state === "guest" ? access.message : "";
  const client = access.state === "verified" ? access.client : null;
  const [seenClient, setSeenClient] = useState(client);
  const [seenMessage, setSeenMessage] = useState(authMessage);

  if (seenClient !== client) {
    setSeenClient(client);
    if (client) {
      // App takes its own copy. Never leave private edits on the guest page.
      setAccountDraft(draft);
      setDraft("");
      setLoginOpen(false);
    }
  }
  if (seenMessage !== authMessage) {
    setSeenMessage(authMessage);
    if (authMessage) setLoginOpen(true);
  }

  useEffect(() => {
    try {
      if (draft) sessionStorage.setItem(draftKey, draft);
      else sessionStorage.removeItem(draftKey);
    } catch {
      // The draft still survives an in-page sign-in in memory.
    }
  }, [draft]);

  if (access.state === "verified") {
    return (
      <AccountProvider key={access.profile.id} profile={access.profile} client={access.client} logout={access.logout}>
        {lab ? <Lab /> : <App local={auth === "local"} initialText={accountDraft} />}
      </AccountProvider>
    );
  }
  if (access.state === "guest") {
    const showLogin = access.login.mode === "clerk" ? access.login.open : () => setLoginOpen(true);
    return (
      <PublicLayout onLogin={lab ? undefined : showLogin}>
        {!lab && <Showcase draft={draft} onDraft={setDraft} onLogin={showLogin} />}
        <Login
          login={access.login}
          message={access.message}
          open={lab || loginOpen}
          lab={lab}
          close={() => setLoginOpen(false)}
        />
      </PublicLayout>
    );
  }
  return (
    <PublicLayout>
      <main className="access-page">
        {access.state === "checking" ? (
          <Checking />
        ) : (
          <section className="sheet">
            <h1>Профиль недоступен</h1>
            <p role="alert">{access.error}</p>
            <div className="account-actions">
              <button className="btn-secondary" onClick={access.retry}>Повторить</button>
              {access.logout && <button className="text-button" onClick={access.logout}>Выйти</button>}
            </div>
          </section>
        )}
      </main>
    </PublicLayout>
  );
}
