import { setApiToken } from "../api";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { InterfaceIcon } from "./InterfaceIcon";
import { SignalRibbon } from "./SignalRibbon";
import { useMediaQuery } from "../useMediaQuery";
import { useLaunch } from "../useLaunch";
import "./product-shell.css";
import "./motion.css";

type LayoutProps = {
  children: ReactNode;
  section: string;
  title: string;
  navigation: ReactNode;
  footer: ReactNode;
  busy: boolean;
};

function ThemeSwitch() {
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem("klar-theme") === "dark";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const theme = dark ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#101522" : "#f8faff");
    try {
      localStorage.setItem("klar-theme", theme);
    } catch {
      // The switch still works when storage is disabled.
    }
  }, [dark]);

  const label = dark ? "Включить светлую тему" : "Включить тёмную тему";
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      onClick={() => setDark(!dark)}
    >
      <InterfaceIcon name={dark ? "sun" : "moon"} />
    </button>
  );
}

export function WorkspaceLayout({
  children,
  section,
  title,
  navigation,
  footer,
  busy,
}: LayoutProps) {
  useLaunch();
  const [compact, setCompact] = useState(false);
  const [paused, setPaused] = useState(() => {
    try {
      return localStorage.getItem("klar-motion") === "paused";
    } catch {
      return false;
    }
  });
  const motionLabel = paused
    ? "Возобновить анимацию фона"
    : "Приостановить анимацию фона";

  function toggleMotion() {
    setPaused(!paused);
    try {
      localStorage.setItem("klar-motion", paused ? "playing" : "paused");
    } catch {
      // The preference still applies for this page.
    }
  }
  const mobile = useMediaQuery("(max-width: 800px)");
  const drawer = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    content.current?.scrollTo(0, 0);
    document.title = title + " · " + section + " · Klar";
  }, [section, title]);

  const label = mobile
    ? "Закрыть меню"
    : compact
      ? "Развернуть меню"
      : "Свернуть меню";
  const sidebar = (
    <div className="sidebar-body">
      <div className="sidebar-head">
        <div className="product-brand">
          <img src="/favicon.svg" width="36" height="36" alt="" />
          <span>Klar</span>
        </div>
        <button
          type="button"
          className="icon-button"
          title={label}
          aria-label={label}
          onClick={() =>
            mobile ? drawer.current?.close() : setCompact(!compact)
          }
        >
          <InterfaceIcon name={mobile ? "close" : "panel"} />
        </button>
      </div>
      <nav className="product-navigation" aria-label={section}>
        {navigation}
      </nav>
      <div className="sidebar-bottom">{footer}</div>
    </div>
  );
  return (
    <div className="product-shell" data-compact={compact} data-paused={paused}>
      {mobile ? (
        <dialog
          ref={drawer}
          className="nav-drawer"
          aria-label="Боковое меню"
          onClickCapture={(e) => {
            if (
              e.target === e.currentTarget ||
              (e.target instanceof Element &&
                e.target.closest("a, .nav-item, .new-action"))
            ) {
              drawer.current?.close();
            }
          }}
        >
          {sidebar}
        </dialog>
      ) : (
        <aside className="product-sidebar" aria-label="Боковое меню">
          {sidebar}
        </aside>
      )}
      <div className="product-main">
        <div className="ambient" aria-hidden="true">
          <SignalRibbon />
        </div>
        <header className="product-topbar" data-busy={busy}>
          <button
            type="button"
            className="icon-button mobile-menu"
            aria-label="Открыть меню"
            aria-haspopup="dialog"
            onClick={() => drawer.current?.showModal()}
          >
            <InterfaceIcon name="menu" size={22} />
          </button>
          <div className="product-breadcrumb">
            <span className="breadcrumb-section">
              <InterfaceIcon name="grid" size={16} /> {section}{" "}
              <InterfaceIcon name="chevron" size={14} />
            </span>
            <span className="current-page" key={title}>
              {title}
            </span>
          </div>
          <>
            <button
              className="api-trigger"
              type="button"
              popoverTarget="api-config"
              aria-label="Доступ к API"
              title="Доступ к API"
            >
              <InterfaceIcon name="lock" size={16} /> <span>Доступ к API</span>
            </button>
            <div id="api-config" className="lab-api-content" popover="auto">
              <label className="lab-field">
                <span>Токен доступа к серверу</span>
                <input
                  type="password"
                  autoComplete="off"
                  onChange={(e) => setApiToken(e.target.value)}
                />
              </label>
              <small>Хранится только в памяти вкладки.</small>
            </div>
          </>
          <div
            className={busy ? "work-status is-busy" : "work-status"}
            role="status"
          >
            <i aria-hidden="true" />
            {busy ? "Обработка запроса" : "Готов к работе"}
          </div>
          <div className="display-controls">
            <button
              type="button"
              className="icon-button motion-toggle"
              aria-label={motionLabel}
              title={motionLabel}
              onClick={toggleMotion}
            >
              <InterfaceIcon name={paused ? "play" : "pause"} />
            </button>
            <ThemeSwitch />
          </div>
        </header>
        <div className="product-content" ref={content}>
          {children}
        </div>
      </div>
    </div>
  );
}

type ProductShellProps = {
  children: ReactNode;
  stage: "setup" | "chat" | "results";
  onNew: () => void;
  onChat: () => void;
  onResults: () => void;
  hasResults: boolean;
  onHelp: () => void;
  onHistory: () => void;
  busy: boolean;
};

export function ProductShell({
  children,
  stage,
  onNew,
  onChat,
  onResults,
  hasResults,
  onHelp,
  onHistory,
  busy,
}: ProductShellProps) {
  return (
    <WorkspaceLayout
      section="Рабочая область"
      title={
        { setup: "Новая задача", chat: "Диалог", results: "Результаты" }[stage]
      }
      busy={busy}
      navigation={
        <>
          <button
            className="new-action"
            type="button"
            onClick={onNew}
            disabled={busy}
            title="Новая задача"
            aria-label="Новая задача"
          >
            <InterfaceIcon name="plus" size={21} />
            <span>Новая задача</span>
          </button>
          <span className="nav-label">Рабочая область</span>
          <button
            className="nav-item"
            type="button"
            title="Диалог"
            aria-label="Диалог"
            onClick={onChat}
            aria-current={stage !== "results" ? "page" : undefined}
          >
            <InterfaceIcon name="chat" />
            <span>Диалог</span>
          </button>
          <button
            className="nav-item"
            type="button"
            onClick={onResults}
            disabled={!hasResults || busy}
            aria-label="Результаты"
            title={
              hasResults
                ? "Результаты"
                : "Результаты появятся после сравнения вариантов"
            }
            aria-current={stage === "results" ? "page" : undefined}
          >
            <InterfaceIcon name="chart" />
            <span>Результаты</span>
            {!hasResults && <InterfaceIcon name="lock" size={15} />}
          </button>
          <button
            className="nav-item"
            type="button"
            onClick={onHistory}
            title="История"
            aria-label="История"
          >
            <InterfaceIcon name="history" />
            <span>История</span>
          </button>
        </>
      }
      footer={
        <>
          <a
            href="/lab"
            className="lab-link"
            title="Лаборатория"
            aria-label="Лаборатория"
          >
            <InterfaceIcon name="lab" size={22} />
            <span>Лаборатория</span>
            <InterfaceIcon name="external" size={17} />
            <small>Расширенный анализ и эксперименты</small>
          </a>
          <button
            className="nav-item"
            type="button"
            onClick={onHelp}
            title="Как это работает"
            aria-label="Как это работает"
          >
            <InterfaceIcon name="help" />
            <span>Как это работает</span>
          </button>
        </>
      }
    >
      {children}
    </WorkspaceLayout>
  );
}
