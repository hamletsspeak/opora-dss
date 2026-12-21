import { useId, useLayoutEffect, useRef, useState } from "react";
import { modelGroups, type DialogModel } from "../account";
import { InterfaceIcon } from "./InterfaceIcon";
import "./model-picker.css";

export function ModelPicker({ models, selected, disabled, placeholder, onChange }: {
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
  const label = selected?.label ?? placeholder;

  useLayoutEffect(() => {
    if (!open) return;
    const list = menu.current!;
    const button = trigger.current!;
    function place() {
      const rect = button.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? innerHeight);
      if (disabled || rect.bottom < top || rect.top > bottom) {
        list.hidePopover();
        return;
      }
      const above = rect.top - top > bottom - rect.bottom;
      list.dataset.side = above ? "above" : "below";
      list.style.setProperty("--room", `${(above ? rect.top - top : bottom - rect.bottom) - 40}px`);
      list.style.left = `${Math.max(12, Math.min(rect.left, document.documentElement.clientWidth - list.offsetWidth - 12))}px`;
      list.style.top = `${above ? rect.top - list.offsetHeight - 8 : rect.bottom + 8}px`;
    }
    place();
    const active = list.querySelector<HTMLButtonElement>('[aria-selected="true"]') ?? list.querySelector<HTMLButtonElement>("button:enabled");
    if (active) {
      active.focus({ preventScroll: true });
      list.scrollTop = Math.max(active.parentElement!.offsetTop - 8, active.offsetTop + active.offsetHeight - list.clientHeight + 8);
    }
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [open, disabled]);

  return (
    <div className="model-picker caption">
      <span>Модель</span>
      <button type="button" className="model-trigger" ref={trigger} popoverTarget={id}
        aria-haspopup="listbox" aria-label={`Модель: ${label}`} aria-expanded={open}
        aria-controls={id} disabled={disabled} title={selected?.request.model ?? label}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) e.currentTarget.click();
          }
        }}>
        <InterfaceIcon name={selected ? modelGroups[selected.group].icon : "cpu"} size={18} />
        <span>{label}</span>
        <InterfaceIcon name="chevron" size={16} />
      </button>
      <div id={id} ref={menu} className="model-menu" popover="auto" role="listbox" aria-label="Модель для диалога"
        data-open={open}
        onBeforeToggle={(e) => { if (e.newState === "closed") setOpen(false); }}
        onToggle={(e) => setOpen(e.newState === "open")}
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            e.currentTarget.hidePopover();
            return;
          }
          const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
          const i = buttons.indexOf(e.target as HTMLButtonElement);
          const next = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: buttons.length - 1 }[e.key];
          if (next === undefined) return;
          e.preventDefault();
          buttons[(next + buttons.length) % buttons.length]?.focus();
        }}>
        {Object.entries(modelGroups).map(([group, { title, icon }]) => {
          const items = models.filter(m => m.group === group);
          return items.length > 0 && (
            <div key={group} role="group" aria-label={title} className={`model-group ${group}`}>
              <div className="model-heading" aria-hidden="true">{title}</div>
              {items.map(item => (
                <button type="button" role="option" key={item.value} tabIndex={-1}
                  aria-selected={item.value === selected?.value}
                  title={item.request.model ?? item.label}
                  onClick={() => {
                    menu.current?.hidePopover();
                    trigger.current?.focus({ preventScroll: true });
                    onChange(item.value);
                  }}>
                  <span className="model-symbol"><InterfaceIcon name={icon} size={19} /></span>
                  <span className="model-description">
                    <strong>{item.label}{item.request.model && (
                      item.request.model.endsWith(":free") ? <span>Free</span> : <span className="model-paid">Платная</span>
                    )}</strong>
                    <small>{item.hint}</small>
                  </span>
                  {item.value === selected?.value && <InterfaceIcon name="check" size={18} />}
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
