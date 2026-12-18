import { ClerkProvider, useClerk, useSession } from "@clerk/react";
import { ruRU } from "@clerk/localizations/ru-RU";
import { returnPath } from "./auth";
import { Root } from "./Root";

const localization = {
  ...ruRU,
  signIn: {
    ...ruRU.signIn,
    start: {
      ...ruRU.signIn?.start,
      titleCombined: "Добро пожаловать",
      subtitleCombined: "Войдите или создайте аккаунт в Klar",
    },
  },
  socialButtonsBlockButton: "Войти через {{provider|titleize}}",
  formFieldLabel__emailAddress: "Электронная почта",
  formFieldInputPlaceholder__emailAddress: "name@example.com",
};

const appearance = {
  options: { logoImageUrl: "/favicon.svg" },
  variables: {
    fontFamily: '"Inter Variable", "Segoe UI", system-ui, sans-serif',
    fontSize: "1rem",
    borderRadius: "0.875rem",
    colorPrimary: "var(--button)",
    colorPrimaryForeground: "#fff",
    colorBackground: "var(--surface)",
    colorForeground: "var(--ink)",
    colorMutedForeground: "var(--muted)",
    colorInput: "var(--surface)",
    colorInputForeground: "var(--ink)",
    colorDanger: "var(--warn)",
    colorRing: "var(--accent)",
    colorModalBackdrop: "rgba(10, 22, 52, 0.44)",
  },
  elements: {
    modalBackdrop: { backdropFilter: "blur(7px)", paddingBlock: "1rem" },
    modalCloseButton: { width: "2.75rem", height: "2.75rem" },
    cardBox: {
      width: "min(32rem, 100vw - 1.5rem)",
      maxWidth: "100%",
      borderRadius: "1.5rem",
      boxShadow: "0 24px 80px #07173538, 0 4px 16px #07173514",
    },
    card: { padding: "clamp(1.375rem, 6vmin, 2.75rem)", gap: "min(1.75rem, 3.5dvh)" },
    main: { gap: "min(1.5rem, 3dvh)" },
    form: { gap: "min(1.5rem, 3dvh)" },
    logoImage: { height: "3.25rem" },
    headerTitle: { fontSize: "clamp(1.5rem, 6vw, 1.875rem)", fontWeight: 680, letterSpacing: "-0.04em", lineHeight: 1.2 },
    headerSubtitle: { fontSize: "0.9375rem", lineHeight: 1.5, textWrap: "balance" },
    socialButtonsBlockButton: { minHeight: "3.25rem", gap: "0.75rem" },
    socialButtonsBlockButtonText: { fontSize: "1rem", color: "var(--ink)", fontWeight: 550 },
    socialButtonsProviderIcon: { width: "1.25rem", height: "1.25rem" },
    formFieldInput: { minHeight: "3.25rem", fontSize: "1rem", paddingLeft: "1rem" },
    formButtonPrimary: { minHeight: "3.25rem", fontSize: "1rem", fontWeight: 600 },
  },
};

function Session() {
  const clerk = useClerk();
  const { isLoaded, isSignedIn, session } = useSession();
  if (clerk.status === "error" || (clerk.status === "degraded" && !isSignedIn)) {
    return <Root auth="unavailable" />;
  }
  if (!isLoaded) return <Root auth="checking" />;
  return <Root auth={clerk} sessionId={isSignedIn ? session.id : undefined} />;
}

export function ClerkSite({ publishableKey }: { publishableKey: string }) {
  return (
    <ClerkProvider publishableKey={publishableKey} localization={localization} appearance={appearance} afterSignOutUrl={returnPath}>
      <Session />
    </ClerkProvider>
  );
}
