import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./index.css";
import { Launch, Root } from "./Root";
import { authConfig } from "./auth";
import "./components/account.css";

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch((error) => {
    console.warn("Не удалось зарегистрировать service worker Klar.", error);
  });
}

const site = authConfig().then(async (config) => {
  if (config.mode === "local") return <Root auth="local" />;
  const { ClerkSite } = await import("./ClerkSite");
  return <ClerkSite publishableKey={config.publishableKey} />;
}).catch(() => <Root auth="unavailable" />);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Launch>{site}</Launch>
  </StrictMode>,
);
