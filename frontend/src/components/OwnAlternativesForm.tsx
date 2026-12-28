import { useRef, useState } from "react";
import type { Alternative, Criterion, CriterionInput } from "../contracts";
import {
  blank,
  changeCriteria,
  collect,
  format,
  newRow,
  parseNumber,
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
}: {
  c: Criterion;
  update: (v: Partial<Criterion>) => void;
  error?: string;
  nameError?: string;
}) {
  const v: CriterionInput = c.input ?? { kind: "number" };
  const input = (patch: Partial<CriterionInput>) =>
    update({ input: { ...v, ...patch } });
  const valid =
    v.kind === "rating"
      ? !!v.options || (v.min != null && v.max != null && v.min < v.max)
      : v.kind !== "money" || !!unit(c);
  return (
    <>
      <label>
        Название критерия
        <input
          maxLength={200}
          value={c.name}
          aria-invalid={!!nameError}
          onChange={(e) => update({ name: e.target.value })}
        />
      </label>
      {nameError && <small role="alert">{nameError}</small>}
      <div className="own-grid">
        <label>
          Направление
          <select
            value={c.direction}
            onChange={(e) =>
              update({ direction: e.target.value as Criterion["direction"] })
            }
          >
            <option value="min">Меньше лучше</option>
            <option value="max">Больше лучше</option>
          </select>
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
        <label>
          Тип
          <select
            aria-invalid={!!error}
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
              value={v.currency ?? ""}
              onChange={(e) =>
                input({
                  currency:
                    (e.target.value as CriterionInput["currency"]) || undefined,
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
          Укажите границы согласованной шкалы. Направление задаёт лучший край.
        </span>
      )}
      {v.confirmed === false && (
        <button
          type="button"
          className="own-action"
          disabled={
            !valid || (v.min != null && v.max != null && v.min >= v.max)
          }
          onClick={() => input({ confirmed: true })}
        >
          Подтвердить шкалу
          {v.kind === "number" && !v.unit ? " без единицы" : ""}
        </button>
      )}
      {error && <small role="alert">{error}</small>}
    </>
  );
}

export function OwnAlternativesForm({
  draft: d,
  onChange,
  onApply,
  serverIssue,
}: {
  draft: Draft;
  onChange: (d: Draft) => void;
  onApply: (rows: Alternative[]) => void;
  serverIssue?: Issue;
}) {
  const [editing, setEditing] = useState(false);
  const [checked, check] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { criteria, rows } = d;
  const { alternatives, issues, count } = collect(d);
  const visible = [
    ...(serverIssue ? [serverIssue] : []),
    ...(checked ? issues : []),
  ];
  const error = (...path: (number | string)[]) =>
    visible.find((x) => path.every((p, i) => x.path[i] === p))?.message;
  const change = (cs: Criterion[]) => onChange(changeCriteria(d, cs));
  const move = (i: number, j: number) => {
    const cs = criteria.slice();
    cs.splice(j, 0, ...cs.splice(i, 1));
    change(cs);
  };
  const validate = () => {
    check(true);
    if (!issues.length) {
      onApply(alternatives);
      return;
    }
    if (errorInCriteria()) setEditing(true);
    requestAnimationFrame(() =>
      root.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus(),
    );
  };
  function errorInCriteria() {
    return issues.some((x) => x.path[0] === "criteria");
  }
  return (
    <div ref={root} className="own">
      {criteria.length >= 2 && (
        <button
          type="button"
          className="own-action"
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          {editing ? "Свернуть критерии" : "Изменить критерии"}
        </button>
      )}
      {(editing ||
        criteria.length < 2 ||
        serverIssue?.path[0] === "criteria") && (
        <>
          {criteria.map((c, i) => (
            <section className="sheet" key={c.id} data-criterion={c.id}>
              <div className="own-head">
                <strong>Критерий {i + 1}</strong>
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
                <button
                  type="button"
                  onClick={() => {
                    if (confirm("Удалить критерий и его оценки?"))
                      change(criteria.filter((x) => x !== c));
                  }}
                >
                  Удалить
                </button>
              </div>
              <CriterionFields
                c={c}
                nameError={error("criteria", i, "name")}
                error={error("criteria", i, "input")}
                update={(v) =>
                  change(criteria.map((x) => (x === c ? { ...c, ...v } : x)))
                }
              />
            </section>
          ))}
          <button
            type="button"
            className="own-action"
            disabled={criteria.length >= 200}
            onClick={() => {
              setEditing(true);
              change([
                ...criteria,
                {
                  id: crypto.randomUUID(),
                  name: "",
                  direction: "max",
                  importance: "unknown",
                  weightUncertain: true,
                },
              ]);
            }}
          >
            + Добавить критерий
          </button>
        </>
      )}
      {criteria.length >= 2 && (
        <>
          <p className="caption" role="status">
            Заполнено {count} из {criteria.length * rows.length} значений
          </p>
          {rows.map((r, i) => {
            const patch = (v: Partial<typeof r>) =>
              onChange({
                ...d,
                rows: rows.map((x) => (x === r ? { ...r, ...v } : x)),
              });
            const nameError = error("alternatives", i, "name");
            return (
              <section className="sheet" key={r.id}>
                <div className="own-head">
                  <strong>Вариант {i + 1}</strong>
                  <button
                    type="button"
                    disabled={rows.length >= 500}
                    onClick={() =>
                      onChange({
                        ...d,
                        rows: [
                          ...rows,
                          { ...r, id: crypto.randomUUID(), name: "" },
                        ],
                      })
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
                    }}
                  >
                    Удалить
                  </button>
                </div>
                <label>
                  Название варианта
                  <input
                    maxLength={200}
                    value={r.name}
                    aria-invalid={!!nameError}
                    onChange={(e) => patch({ name: e.target.value })}
                  />
                </label>
                {nameError && <small role="alert">{nameError}</small>}
                {criteria.map((c) => {
                  const cell = r.cells[c.id] ?? blank(),
                    v = c.input;
                  const update = (p: Partial<Cell>) =>
                    patch({
                      cells: {
                        ...r.cells,
                        [c.id]: { ...cell, source: false, ...p },
                      },
                    });
                  const msg = error("alternatives", i, "scores", c.id);
                  const field = (key: "lo" | "hi") => {
                    const label =
                      cell.mode === "range" ? (key === "lo" ? "От" : "До") : "";
                    const props = {
                      "aria-label": (label + " " + c.name).trim(),
                      "aria-invalid":
                        !!msg &&
                        (key === "hi" ||
                          cell.mode !== "range" ||
                          parseNumber(cell.lo) == null),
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
                        {c.name} {unit(c)}
                      </strong>
                      <span>
                        {c.direction === "min" ? "Меньше" : "Больше"} — лучше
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
                          {msg && <small role="alert">{msg}</small>}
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
            onClick={() => onChange({ ...d, rows: [...rows, newRow()] })}
          >
            + Добавить вариант
          </button>
          <button type="button" className="btn-primary" onClick={validate}>
            Проверить данные
          </button>
        </>
      )}
    </div>
  );
}
