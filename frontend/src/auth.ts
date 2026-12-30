import { clearWorkspace } from "./workspace";
import { useLayoutEffect, useState } from "react";
import type { useClerk } from "@clerk/react";
import { AccountApi, publicApi, type Credential, type Profile } from "./api";

type Config = { mode: "clerk"; publishableKey: string } | { mode: "local" };

export type Auth = ReturnType<typeof useClerk> | "local" | "checking" | "unavailable";

export type Login =
  | { mode: "clerk"; open: () => void }
  | { mode: "local"; signIn: (email: string) => Promise<void> }
  | { mode: "unavailable"; retry: () => void };

type Access =
  | { state: "checking" }
  | { state: "guest"; login: Login; message: string }
  | { state: "failed"; error: string; retry: () => void; logout?: () => void }
  | { state: "verified"; profile: Profile; client: AccountApi; logout: () => void };

const localKey = "klar-local-session";
const expired = "Сессия истекла. Войдите снова, чтобы продолжить.";
export const returnPath = window.location.pathname.replace(/\/$/, "") === "/lab" ? "/lab" : "/";

function saveLocal(token: string | null) {
  try {
    if (token) sessionStorage.setItem(localKey, token);
    else sessionStorage.removeItem(localKey);
  } catch {
    if (token) throw new Error("Разрешите хранение данных вкладки для тестового входа.");
  }
}

export async function authConfig() {
  const config = await publicApi<Config>("/auth/config");
  if (config?.mode === "local") return config;
  saveLocal(null);
  if (config?.mode !== "clerk" || typeof config.publishableKey !== "string" ||
      !config.publishableKey.trim()) throw new Error("Вход временно недоступен.");
  return config;
}

export function useAccess(auth: Auth, sessionId?: string): Access {
  const [access, setAccess] = useState<Access>({ state: "checking" });
  const [owner, setOwner] = useState(sessionId);
  if (owner !== sessionId) {
    setOwner(sessionId);
    setAccess({ state: "checking" });
  }

  // Tear down the previous workspace before the next session can paint.
  useLayoutEffect(() => {
    let active = true;
    let current: AccountApi | undefined;

    function localGuest(message = "") {
      const login: Login = {
        mode: "local",
        async signIn(email) {
          const { token } = await publicApi<{ token: string }>("/auth/local", { email });
          if (!token) throw new Error("Тестовый вход не подтверждён.");
          if (!active) return;
          saveLocal(token);
          connect(token);
        },
      };
      setAccess({ state: "guest", login, message });
    }

    function logout(message = "") {
      if (!active) return;
      clearWorkspace();
      current?.dispose();
      current = undefined;
      if (auth === "local") {
        saveLocal(null);
        localGuest(message);
      } else if (typeof auth !== "string" && sessionId) {
        setAccess({ state: "checking" });
        void auth.signOut({ sessionId, redirectUrl: returnPath }).catch(() => {
          if (active) setAccess({
            state: "failed",
            error: "Не удалось завершить сеанс. Проверьте соединение и повторите выход.",
            retry: () => logout(),
          });
        });
      }
    }

    function connect(credential: Credential) {
      current?.dispose();
      const client = new AccountApi(credential, {
        onExpired: () => {
          if (active && current === client &&
              (auth === "local" || (typeof auth !== "string" && auth.session?.id === sessionId))) {
            logout(expired);
          }
        },
        onProfile: (profile) => {
          if (active && current === client) {
            setAccess({ state: "verified", profile, client, logout: () => logout() });
          }
        },
      });
      current = client;
      function verify() {
        setAccess({ state: "checking" });
        void client.refreshProfile().catch((e) => {
          if (active && current === client) {
            setAccess({
              state: "failed",
              error: e instanceof Error ? e.message : "Не удалось проверить профиль.",
              retry: verify,
              logout: () => logout(),
            });
          }
        });
      }
      verify();
    }

    if (auth === "local") {
      let token: string | null = null;
      try { token = sessionStorage.getItem(localKey); } catch { /* No saved session. */ }
      if (token) connect(token);
      else { clearWorkspace(); localGuest(); }
    } else if (typeof auth !== "string" && sessionId) {
      connect(async (skipCache) => {
        const session = auth.session;
        if (session?.id !== sessionId) return null;
        try {
          const token = await session.getToken({ skipCache });
          return auth.session?.id === sessionId ? token : null;
        } catch {
          throw new Error("Не удалось обновить сессию. Проверьте соединение и повторите запрос.");
        }
      });
    }
    if (typeof auth !== "string" && !sessionId) clearWorkspace();
    return () => {
      active = false;
      current?.dispose();
    };
  }, [auth, sessionId]);
  if (auth === "checking") return { state: "checking" };
  if (auth === "unavailable") {
    return {
      state: "guest", message: "",
      login: { mode: "unavailable", retry: () => window.location.reload() },
    };
  }
  if (typeof auth !== "string" && !sessionId) {
    return {
      state: "guest", message: "",
      login: {
        mode: "clerk",
        open: () => auth.openSignIn({
          withSignUp: true,
          fallbackRedirectUrl: returnPath,
          signUpFallbackRedirectUrl: returnPath,
        }),
      },
    };
  }
  return access;
}
