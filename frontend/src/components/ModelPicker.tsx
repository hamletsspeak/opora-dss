import { useId, useLayoutEffect, useRef, useState } from "react";
import { modelGroups, type DialogModel } from "../account";
import { InterfaceIcon } from "./InterfaceIcon";
import "./model-picker.css";

export function ModelPicker({
  models,
  selected,
  disabled,
  placeholder,
  onChange,
}: {
  models: DialogModel[];
  selected?: DialogModel;
  disabled: boolean;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<DialogModel["group"]>();
  const groups = (Object.keys(modelGroups) as DialogModel["group"][]).filter(
    (key) => models.some((m) => m.group === key),
  );
  const group =
    category && groups.includes(category)
      ? category
      : (selected?.group ?? groups[0]);
  const items = models.filter((m) => m.group === group);
  const label = selected?.label ?? placeholder;

  useLayoutEffect(() => {
    if (!open) return;
    const list = menu.current!;
    const button = trigger.current!;
    const viewport = window.visualViewport;
    const scroller = button.closest(".product-content");
    function place(event?: Event) {
      const top = viewport?.offsetTop ?? 0;
      const left = viewport?.offsetLeft ?? 0;
      const height = viewport?.height ?? innerHeight;
      const right =
        left +
        Math.min(
          viewport?.width ?? innerWidth,
          document.documentElement.clientWidth,
        );
      const bottom = top + height;
      let rect = button.getBoundingClientRect();
      if (disabled || !rect.width || rect.bottom < top || rect.top > bottom) {
        list.hidePopover();
        return;
      }
      // Make room below the composer on short screens, without flipping over the prompt.
      const gap = 8;
      const room = bottom - rect.bottom - gap - 12;
      const minimum = Math.min(330, height * 0.56, list.scrollHeight + 2);
      if (room < minimum && scroller && event?.target !== scroller) {
        scroller.scrollTop += Math.ceil(minimum - room);
        rect = button.getBoundingClientRect();
      }
      list.style.top = `${rect.bottom + gap}px`;
      list.style.setProperty(
        "--room",
        `${Math.max(0, bottom - rect.bottom - gap - 12)}px`,
      );
      list.style.setProperty("--width", `${right - left - 24}px`);
      const alignEnd =
        button.closest(".conversation-head") && window.innerWidth > 1080;
      const anchor = alignEnd ? rect.right - list.offsetWidth : rect.left;
      list.style.transformOrigin = alignEnd ? "80% top" : "20% top";
      list.style.left = `${Math.max(left + 12, Math.min(anchor, right - list.offsetWidth - 12))}px`;
    }
    place();
    const active =
      list.querySelector<HTMLButtonElement>(
        '[role="option"][aria-selected="true"]',
      ) ?? list.querySelector<HTMLButtonElement>('[role="option"]');
    if (active && !list.querySelector('[role="tab"]:focus')) {
      active.focus({ preventScroll: true });
      list.scrollTop = Math.max(
        0,
        active.offsetTop + active.offsetHeight - list.clientHeight + 10,
      );
    }
    const observer = new ResizeObserver(() => place());
    observer.observe(button);
    window.addEventListener("resize", place);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    scroller?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("resize", place);
      observer.disconnect();
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
      scroller?.removeEventListener("scroll", place);
    };
  }, [open, disabled, group]);

  return (
    <div className="model-picker caption">
      <button
        type="button"
        className="model-trigger"
        ref={trigger}
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-label={`Модель: ${label}`}
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        title={selected?.request.model ?? label}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) e.currentTarget.click();
          }
        }}
      >
        <InterfaceIcon name="spark" size={17} />
        <span>{label}</span>
        <InterfaceIcon name="chevron" size={16} />
      </button>
      <div
        id={id}
        ref={menu}
        className="model-menu"
        popover="auto"
        role="dialog"
        aria-label="Модель для диалога"
        data-open={open}
        onBlur={(e) => {
          if (
            e.relatedTarget &&
            !e.currentTarget.contains(e.relatedTarget) &&
            e.relatedTarget !== trigger.current
          )
            e.currentTarget.hidePopover();
        }}
        onBeforeToggle={(e) => {
          if (e.newState === "closed") {
            setOpen(false);
            setCategory(undefined);
          }
        }}
        onToggle={(e) => setOpen(e.newState === "open")}
        onKeyDown={(e) => {
          const panel = e.currentTarget;
          const tabs = Array.from(
            panel.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
          );
          const buttons = Array.from(
            panel.querySelectorAll<HTMLButtonElement>('[role="option"]'),
          );
          const index = buttons.indexOf(e.target as HTMLButtonElement);
          const activeTab = tabs.find(
            (tab) => tab.getAttribute("aria-selected") === "true",
          );
          const fromOption = index >= 0;
          if (e.key === "Tab" && activeTab && fromOption === e.shiftKey) {
            e.preventDefault();
            if (e.shiftKey) activeTab.focus();
            else
              (
                buttons.find(
                  (b) => b.getAttribute("aria-selected") === "true",
                ) ?? buttons[0]
              )?.focus();
            return;
          }
          if (e.key === "Tab" || e.key === "Escape") {
            if (e.key === "Escape") e.preventDefault();
            panel.hidePopover();
            trigger.current?.focus({ preventScroll: true });
            return;
          }
          if (activeTab && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
            e.preventDefault();
            const next =
              tabs[
                (tabs.indexOf(activeTab) +
                  (e.key === "ArrowLeft" ? -1 : 1) +
                  tabs.length) %
                  tabs.length
              ];
            next.focus();
            next.click();
            return;
          }
          const next = {
            ArrowUp: index <= 0 ? buttons.length - 1 : index - 1,
            ArrowDown: index + 1,
            Home: 0,
            End: buttons.length - 1,
          }[e.key];
          if (next === undefined) return;
          e.preventDefault();
          buttons[next % buttons.length]?.focus();
        }}
      >
        {groups.length > 1 && (
          <div role="tablist" aria-label="Тип задачи" className="model-tabs">
            {groups.map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={id + key}
                aria-controls={id + "-panel"}
                aria-selected={key === group}
                tabIndex={key === group ? 0 : -1}
                onClick={() => {
                  setCategory(key);
                  if (menu.current) menu.current.scrollTop = 0;
                }}
              >
                <InterfaceIcon name={modelGroups[key].icon} size={16} />
                {modelGroups[key].title}
              </button>
            ))}
          </div>
        )}
        <div
          id={id + "-panel"}
          role={groups.length > 1 ? "tabpanel" : undefined}
          aria-labelledby={groups.length > 1 ? id + group : undefined}
        >
          <div
            role="listbox"
            aria-label={modelGroups[group]?.title}
            className="model-group"
          >
            {items.map((item) => (
              <button
                type="button"
                role="option"
                key={item.value}
                tabIndex={-1}
                aria-selected={item.value === selected?.value}
                title={item.request.model ?? item.label}
                onClick={() => {
                  menu.current?.hidePopover();
                  trigger.current?.focus({ preventScroll: true });
                  onChange(item.value);
                }}
              >
                <span className="model-description">
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
                {item.request.model &&
                  (item.request.model.endsWith(":free") ? (
                    <span className="model-cost free">Бесплатно</span>
                  ) : (
                    <span className="model-cost">Платная</span>
                  ))}
                <span className="model-check">
                  {item.value === selected?.value && (
                    <InterfaceIcon name="check" size={15} />
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
