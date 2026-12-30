import { useEffect, useId, useRef, useState } from "react";
import { InterfaceIcon } from "./InterfaceIcon";
import type { Alternative, Criterion, CriterionInput } from "../contracts";
import {
  addCriterion,
  blank,
  changeCriteria,
  collect,
  format,
  newRow,
  parseNumber,
  scaleIssue,
  unit,
  type Cell,
  type Draft,
  type Issue,
} from "../alternativeDraft";

function CriterionFields({
  c,
  update,
  error,
  nameError,
  pending,
  directionError,
}: {
  c: Criterion;
  update: (v: Partial<Criterion>) => void;
  error?: string;
  nameError?: string;
  pending?: boolean;
  directionError?: string;
}) {
  const id = useId();
  const v: CriterionInput = c.input ?? { kind: "number" };
  const input = (patch: Partial<CriterionInput>) =>
    update({ input: { ...v, ...patch } });
  const problem = scaleIssue(c);
  const target = problem?.field ?? "kind";
  const validation = (field:string) => ({
    "aria-invalid": !!error && field === target,
    "aria-describedby": error && field === target ? id + "-scale" : undefined,
  });
  return (
    <>
      <label>
        Название критерия
        <input
          maxLength={200}
          placeholder="Например, цена"
          value={c.name}
          aria-invalid={!!nameError}
          aria-describedby={nameError ? id + "-name" : undefined}
          onChange={(e) => update({ name: e.target.value })}
        />
      </label>
      {nameError && (
        <small id={id + "-name"} role="alert">
          {nameError}
        </small>
      )}
      <div className="own-grid priorities">
        <label>
          Что лучше?
          <select
            aria-invalid={!!directionError}
            aria-describedby={directionError ? id + "-direction" : undefined}
            required
            value={pending ? "" : c.direction}
            onChange={(e) =>
              update({ direction: e.target.value as Criterion["direction"] })
            }
          >
            <option value="" disabled>
              Выберите
            </option>
            <option value="min">Меньше</option>
            <option value="max">Больше</option>
          </select>
          {directionError && (
            <small id={id + "-direction"} role="alert">
              {directionError}
            </small>
          )}
        </label>
        <label>
          Важность
          <select
            value={c.importance}
            onChange={(e) =>
              update({
                importance: e.target.value as Criterion["importance"],
                weight: undefined,
                weightUncertain: true,
              })
            }
          >
            <option value="unknown">Не знаю</option>
            <option value="low">Низкая</option>
            <option value="medium">Средняя</option>
            <option value="high">Высокая</option>
          </select>
        </label>
      </div>
      <details
        className="criterion-scale"
        open={v.confirmed === false || !!error || undefined}
      >
        <summary>Единицы и шкала{unit(c) ? " · " + unit(c) : ""}</summary>
        <div className="own-grid">
          <label>
            Тип
            <select
              {...validation("kind")}
              value={v.kind}
              onChange={(e) =>
                update({
                  input: {
                    kind: e.target.value as CriterionInput["kind"],
                    confirmed: false,
                  },
                })
              }
            >
              <option value="number">Число</option>
              <option value="money">Деньги</option>
              <option value="percent">Процент</option>
              <option value="rating">Шкала</option>
            </select>
          </label>
          {v.kind === "money" ? (
            <label>
              Валюта
              <select
                {...validation("currency")}
                value={v.currency ?? ""}
                onChange={(e) =>
                  input({
                    currency:
                      (e.target.value as CriterionInput["currency"]) ||
                      undefined,
                    unit: undefined,
                    confirmed: !!e.target.value,
                  })
                }
              >
                <option value="">Выберите</option>
                <option value="RUB">₽ RUB</option>
                <option value="USD">$ USD</option>
                <option value="EUR">€ EUR</option>
              </select>
            </label>
          ) : (
            <label>
              Единица
              <input
                maxLength={32}
                disabled={v.kind === "percent"}
                value={unit(c)}
                onChange={(e) =>
                  input({ unit: e.target.value || undefined, confirmed: false })
                }
              />
            </label>
          )}
          {!v.options &&
            (["min", "max"] as const).map((key) => (
              <label key={key}>
                {key === "min" ? "Минимум" : "Максимум"}
                <input
                  type="number"
                  step="any"
                  inputMode="decimal"
                  {...validation(key)}
                  value={v[key] ?? ""}
                  onChange={(e) =>
                    input({
                      [key]:
                        e.target.value === ""
                          ? undefined
                          : Number(e.target.value),
                      confirmed: false,
                    })
                  }
                />
              </label>
            ))}
        </div>
        {v.kind === "rating" && !v.options && (
          <span className="caption">
            Например, от 1 до 5 баллов. Выберите, какая оценка лучше.
          </span>
        )}
        {v.kind==="percent" && (v.min!==0 || v.max!==100) && (
          <button type="button" className="own-action" onClick={()=>input({min:0,max:100,confirmed:true})}>
            Задать шкалу от 0 до 100 %
          </button>
        )}
        {v.confirmed === false && (
          <button
            type="button"
            className="own-action"
            {...validation("confirm")}
            disabled={target !== "confirm"}
            onClick={() => input({ confirmed: true })}
          >
            Подтвердить шкалу
            {v.kind === "number" && !v.unit ? " без единицы" : ""}
          </button>
        )}
        {(error || (v.confirmed === false && target !== "confirm")) && (
          <small id={id + "-scale"} role="alert">{error ?? problem?.message}</small>
        )}
      </details>
    </>
  );
}

export function OwnAlternativesForm({
  draft: d,
  editing,
  setEditing,
  activeRowId,
  onSelectRow,
  context,
  unchangedResult,
  onChange,
  onApply,
  serverIssue,
}: {
  draft: Draft;
  editing: boolean;
  setEditing: (show: boolean) => void;
  activeRowId?: string;
  onSelectRow: (id: string) => void;
  context: string;
  unchangedResult: boolean;
  onChange: (d: Draft, context?: string) => void;
  onApply: (rows: Alternative[]) => void;
  serverIssue?: Issue;
}) {
  const { criteria, rows } = d;
  const { alternatives, issues, count } = collect(d);
  const [checked, check] = useState(false);
  const [direction, setDirection] = useState<"back" | "forward">();
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const current = Math.max(
    0,
    rows.findIndex((r) => r.id === activeRowId),
  );
  const showCriteria = editing || issues.some(x=>x.path[0] === "criteria");
  const visible = [
    ...(serverIssue ? [serverIssue] : []),
    ...(checked ? issues : []),
  ];
  const focus = (selector: string) =>
    requestAnimationFrame(() => {
      const target = root.current?.querySelector<HTMLElement>(selector);
      if (!target) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest" });
    });
  const switchTo = (
    row: Draft["rows"][number],
    focusName = true,
    step?: "back" | "forward",
  ) => {
    setDirection(step);
    setEditing(false);
    onSelectRow(row.id);
    check(false);
    if (focusName)
      requestAnimationFrame(() => {
        root.current?.closest(".task-panel")?.scrollTo({ top: 0 });
        root.current
          ?.querySelector<HTMLInputElement>(".own-name")
          ?.focus({ preventScroll: true });
      });
  };
  function stepTo(index: number, pointer: boolean) {
    // At either end the arrow becomes disabled. Keep keyboard focus in the switch.
    if (!pointer && (index === 0 || index === rows.length - 1)) {
      root.current?.querySelector<HTMLSelectElement>(".own-switch select")?.focus();
    }
    switchTo(rows[index], false, pointer ? (index < current ? "back" : "forward") : undefined);
  }
  const append = (row = newRow()) => {
    onChange({ ...d, rows: [...rows, row] });
    switchTo(row);
  };

  useEffect(() => {
    if (!serverIssue) return;
    const frame = requestAnimationFrame(() => {
      if (serverIssue.path[0] === "criteria") setEditing(true);
      if (
        serverIssue.path[0] === "alternatives" &&
        typeof serverIssue.path[1] === "number"
      ) {
        setEditing(false);
        const row = rows[serverIssue.path[1]];
        if (row) onSelectRow(row.id);
      }
      focus('[aria-invalid="true"]');
    });
    return () => cancelAnimationFrame(frame);
  }, [serverIssue, rows, onSelectRow, setEditing]);
  const findIssue = (...path: (number | string)[]) =>
    visible.find((x) => path.every((p, i) => x.path[i] === p));
  const error = (...path: (number | string)[]) => findIssue(...path)?.message;
  const change = (cs: Criterion[]) => onChange(changeCriteria(d, cs));
  const move = (i: number, j: number) => {
    const cs = criteria.slice();
    cs.splice(j, 0, ...cs.splice(i, 1));
    change(cs);
  };
  const incomplete = issues.find(
    (x) => x.path[0] === "alternatives" && x.path[1] !== current,
  );
  const validate = () => {
    check(true);
    if (issues.some((x) => x.path[0] === "criteria")) {
      setEditing(true);
      focus('[aria-invalid="true"]');
    } else if (showCriteria) {
      switchTo(rows[current]);
    } else if (issues.some((x) => x.path[1] === current)) {
      focus('[aria-invalid="true"]');
    } else if (incomplete) {
      switchTo(rows[Number(incomplete.path[1])]);
    } else {
      onApply(alternatives);
    }
  };
  return (
    <div ref={root} className="own">
      {showCriteria ? (
        <>
          <label>
            Название задачи
            <input
              maxLength={160}
              placeholder="Например, выбор ноутбука"
              value={context}
              onChange={(e) => onChange(d, e.target.value)}
            />
          </label>
          <div className="own-head">
            <h3>Критерии</h3>
            <span className="caption">
              {criteria.length < 2
                ? "Нужно хотя бы два"
                : criteria.length + " всего"}
            </span>
          </div>
          {criteria.map((c, i) => (
            <section
              className="sheet"
              key={c.id}
              data-criterion={c.id}
              role="group"
              aria-label={`Критерий ${i + 1} ${c.name}`}
            >
              <div className="own-head">
                <strong>Критерий {i + 1}</strong>
                {criteria.length > 1 && (
                  <>
                    <button
                      type="button"
                      aria-label="Выше"
                      disabled={!i}
                      onClick={() => move(i, i - 1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label="Ниже"
                      disabled={i === criteria.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      ↓
                    </button>
                  </>
                )}
                {criteria.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm("Удалить критерий и его оценки?"))
                        change(criteria.filter((x) => x !== c));
                    }}
                  >
                    Удалить
                  </button>
                )}
              </div>
              <CriterionFields
                c={c}
                nameError={error("criteria", i, "name")}
                pending={d.pendingDirections?.includes(c.id)}
                directionError={error("criteria", i, "direction")}
                error={error("criteria", i, "input")}
                update={(v) => {
                  setEditing(true);
                  const next = changeCriteria(
                    d,
                    criteria.map((x) => (x === c ? { ...c, ...v } : x)),
                  );
                  if (v.direction)
                    next.pendingDirections = next.pendingDirections?.filter(
                      (id) => id !== c.id,
                    );
                  onChange(next);
                }}
              />
            </section>
          ))}
          <button
            type="button"
            className="own-action"
            disabled={criteria.length >= 200}
            onClick={() => {
              setEditing(true);
              const next = addCriterion(d);
              onChange(next);
              requestAnimationFrame(() =>
                root.current
                  ?.querySelector<HTMLInputElement>(
                    '[data-criterion="' + next.criteria.at(-1)?.id + '"] input',
                  )
                  ?.focus(),
              );
            }}
          >
            <InterfaceIcon name="plus" size={17} /> Добавить критерий
          </button>
          {criteria.length >= 2 && (
            <button type="button" className="btn-primary" onClick={validate}>
              К вариантам <InterfaceIcon name="arrow" size={17} />
            </button>
          )}
        </>
      ) : (
        <>
          <div className="own-head">
            <h3>Варианты</h3>
            <button
              type="button"
              className="own-edit"
              onClick={() => {
                setEditing(true);
                check(false);
                focus(".own > label input");
              }}
            >
              <InterfaceIcon name="sliders" size={16} />
              Изменить критерии
            </button>
          </div>
          <div className="own-switch">
            <button
              type="button"
              aria-label="Предыдущий вариант"
              disabled={!current}
              onClick={(event) => stepTo(current - 1, event.detail > 0)}
            >
              <InterfaceIcon name="chevron" size={19} />
            </button>
            <select
              aria-label="Перейти к варианту"
              value={current}
              onChange={(e) => switchTo(rows[Number(e.target.value)], false)}
            >
              {rows.map((row, i) => (
                <option value={i} key={row.id}>
                  {i + 1} из {rows.length} ·{" "}
                  {row.name.trim() || "Вариант " + (i + 1)}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="Следующий вариант"
              disabled={current === rows.length - 1}
              onClick={(event) => stepTo(current + 1, event.detail > 0)}
            >
              <InterfaceIcon name="chevron" size={19} />
            </button>
          </div>
          <div className="own-progress">
            <span className="caption" role="status">
              Заполнено {count} из {criteria.length * rows.length} значений
            </span>
            <progress
              aria-label="Заполненные значения"
              max={criteria.length * rows.length}
              value={count}
            />
          </div>
          {rows.map((r, i) => {
            if (i !== current) return null;
            const patch = (v: Partial<typeof r>) =>
              onChange({
                ...d,
                rows: rows.map((x) => (x === r ? { ...r, ...v } : x)),
              });
            const nameError = error("alternatives", i, "name");
            return (
              <section
                className="sheet"
                key={r.id}
                data-step={direction}
                role="group"
                aria-label={`Вариант ${i + 1} ${r.name}`}
              >
                <div className="own-head">
                  <strong>Вариант {i + 1}</strong>
                  <button
                    type="button"
                    disabled={rows.length >= 500}
                    onClick={() =>
                      append({ ...r, id: crypto.randomUUID(), name: "" })
                    }
                  >
                    Дублировать
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!confirm("Удалить вариант и его оценки?")) return;
                      const next = rows.filter((x) => x !== r);
                      if (next.length < 2) next.push(newRow());
                      onChange({ ...d, rows: next });
                      switchTo(next[Math.min(i, next.length - 1)]);
                    }}
                  >
                    Удалить
                  </button>
                </div>
                <label>
                  Название варианта
                  <input
                    maxLength={200}
                    className="own-name"
                    value={r.name}
                    aria-describedby={nameError ? id + "-row" : undefined}
                    aria-invalid={!!nameError}
                    onChange={(e) => patch({ name: e.target.value })}
                  />
                </label>
                {nameError && (
                  <small id={id + "-row"} role="alert">
                    {nameError}
                  </small>
                )}
                {criteria.map((c, index) => {
                  const hint = id + "-score-" + index;
                  const cell = r.cells[c.id] ?? blank(),
                    v = c.input;
                  const update = (p: Partial<Cell>) =>
                    patch({
                      cells: {
                        ...r.cells,
                        [c.id]: { ...cell, source: false, ...p },
                      },
                    });
                  const issue = findIssue("alternatives", i, "scores", c.id);
                  const msg = issue?.message;
                  const field = (key: "lo" | "hi") => {
                    const label =
                      cell.mode === "range" ? (key === "lo" ? "От" : "До") : "";
                    const props = {
                      "aria-label": (label + " " + c.name).trim(),
                      "aria-describedby": msg ? hint : undefined,
                      "aria-invalid": !!msg && (issue?.path[4] ?? "lo") === key,
                      value: cell[key],
                      onChange: (
                        e: React.ChangeEvent<
                          HTMLInputElement | HTMLSelectElement
                        >,
                      ) => update({ [key]: e.target.value }),
                    };
                    return (
                      <label>
                        {label}
                        {v?.options ? (
                          <select {...props}>
                            <option value="">Выберите</option>
                            {v.options.map((o) => (
                              <option value={format(o.value)} key={o.value}>
                                {o.label} · {o.value}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            {...props}
                            inputMode="decimal"
                            onBlur={() => {
                              const n = parseNumber(cell[key]);
                              if (v?.kind === "money" && n != null)
                                update({
                                  [key]: format(n),
                                  source: cell.source,
                                });
                            }}
                          />
                        )}
                      </label>
                    );
                  };
                  return (
                    <div className="own-cell" key={c.id}>
                      <strong>
                        {c.name || "Критерий без названия"} {unit(c)}
                      </strong>
                      <span>
                        {d.pendingDirections?.includes(c.id)
                          ? "Укажите, что лучше"
                          : c.direction === "min"
                            ? "Меньше — лучше"
                            : "Больше — лучше"}
                        {v?.min != null ? " · от " + v.min : ""}
                        {v?.max != null ? " до " + v.max : ""}
                        {v?.step != null ? " · шаг " + v.step : ""}
                        {cell.source ? " · Из диалога" : ""}
                      </span>
                      {cell.previous && (
                        <span>
                          Было {cell.previous}. Введите заново в новой шкале.
                        </span>
                      )}
                      {v?.confirmed === false ? (
                        <button
                          type="button"
                          className="own-action"
                          onClick={() => {
                            setEditing(true);
                            requestAnimationFrame(() =>
                              root.current
                                ?.querySelector<HTMLElement>(
                                  '[data-criterion="' + CSS.escape(c.id) + '"]',
                                )
                                ?.scrollIntoView({ block: "nearest" }),
                            );
                          }}
                        >
                          Уточнить единицу или шкалу
                        </button>
                      ) : (
                        <>
                          <div className="own-grid">
                            {cell.mode === "exact" && field("lo")}
                            <select
                              aria-label={"Точность · " + c.name}
                              aria-invalid={!!msg && cell.mode === "unknown"}
                              aria-describedby={msg ? hint : undefined}
                              value={cell.mode}
                              onChange={(e) =>
                                update({ mode: e.target.value as Cell["mode"] })
                              }
                            >
                              <option value="exact">Точно</option>
                              <option value="range">Диапазон</option>
                              <option value="unknown">Не знаю точно</option>
                            </select>
                          </div>
                          {cell.mode === "range" && (
                            <div className="own-grid">
                              {field("lo")}
                              {field("hi")}
                            </div>
                          )}
                          {cell.mode === "unknown" && (
                            <>
                              <span>
                                Можно оставить в черновике. Для расчёта нужна
                                оценка.
                              </span>
                              <button
                                type="button"
                                onClick={() => update({ mode: "range" })}
                              >
                                Указать диапазон
                              </button>
                            </>
                          )}
                          {msg && (
                            <small id={hint} role="alert">
                              {msg}
                            </small>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </section>
            );
          })}
          <button
            type="button"
            className="own-action"
            disabled={rows.length >= 500}
            onClick={() => append()}
          >
            <InterfaceIcon name="plus" size={17} /> Добавить вариант
          </button>
          <button type="button" className="btn-primary" onClick={validate}>
            {incomplete
              ? "К варианту " + (Number(incomplete.path[1]) + 1)
              : unchangedResult
                ? "К результату"
                : "Проверить данные"}{" "}
            <InterfaceIcon name="arrow" size={17} />
          </button>
        </>
      )}
    </div>
  );
}
