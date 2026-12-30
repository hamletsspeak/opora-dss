import type { Alternative, Criterion, SessionState } from "./contracts.js";

export interface Cell {
  mode: "exact" | "range" | "unknown";
  lo: string;
  hi: string;
  source?: boolean;
  previous?: string;
}
export interface Row {
  id: string;
  name: string;
  cells: Record<string, Cell>;
}
export interface Draft {
  pendingDirections?: string[];
  criteria: Criterion[];
  rows: Row[];
}
export type Issue = { path: (string | number)[]; message: string };
export const blank = (): Cell => ({ mode: "exact", lo: "", hi: "" });
export const newRow = (): Row => ({
  id: crypto.randomUUID(),
  name: "",
  cells: {},
});
export function unit(c: Criterion) {
  const v = c.input;
  if (v?.kind === "percent") return "%";
  if (v?.currency) return { RUB: "₽", USD: "$", EUR: "€" }[v.currency];
  return v?.unit ?? "";
}
export function scale(c: Criterion) {
  const v = c.input;
  return JSON.stringify([
    v?.kind ?? "number",
    unit(c),
    v?.min,
    v?.max,
    v?.step,
    v?.options,
  ]);
}
export function parseNumber(raw: string) {
  const s = raw.trim().replace(/−/g, "-");
  if (
    !/^[+-]?(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d+)?$/.test(s) ||
    /^[+-]?[1-9]\d{0,2},\d{3}$/.test(s)
  )
    return;
  const n = Number(s.replace(/\s/g, "").replace(",", "."));
  if (Number.isFinite(n)) return n;
}
export function format(n: number) {
  return n
    .toLocaleString("ru-RU", {
      useGrouping: true,
      maximumSignificantDigits: 17,
    })
    .replace(",", ".");
}
export function scaleIssue(c: Criterion) {
  const v = c.input;
  if (!v) return;
  if (v.kind === "money" && !v.currency)
    return {field:"currency", message:"Выберите валюту."};
  if (v.kind === "rating" && !v.options) {
    if (v.min == null) return {field:"min", message:"Укажите минимум шкалы."};
    if (v.max == null) return {field:"max", message:"Укажите максимум шкалы."};
  }
  if (v.min != null && v.max != null && v.min >= v.max)
    return {field:"max", message:"Максимум должен быть больше минимума."};
  if (v.confirmed === false) return {field:"confirm",message:"Подтвердите выбранную шкалу."};
}

function readScore(cell: Cell, c: Criterion): 
  | {value: Alternative["scores"][string]}
  | {field:"lo"|"hi"|"mode";message:string} {
  if(cell.mode === "unknown")
    return {field:"mode", message:"Укажите число или диапазон для расчёта."};
  const v = c.input;
  function read(raw: string, field: "lo" | "hi") {
    const n = parseNumber(raw);
    if (!raw.trim()) return {field, message:cell.mode !== "range" ? "Введите значение." : field === "lo" ? "Укажите начало диапазона." : "Укажите конец диапазона."};
    if (n == null) return {field, message:/,\d{3}$/.test(raw.trim())
      ? "Разделите тысячи пробелом или поставьте десятичную точку."
      : "Введите число, например 12,5."};
    if (v?.min != null && n < v.min) return {field, message:"Минимум — " + format(v.min) + "."};
    if (v?.max != null && n > v.max) return {field, message:"Максимум — " + format(v.max) + "."};
    if (v?.options && !v.options.some(o => o.value === n)) return {field, message:"Выберите значение шкалы."};
    if (v?.step) {
      const steps = (n - (v.min ?? 0)) / v.step;
      if (Math.abs(steps - Math.round(steps)) > 1e-7)
        return {field, message:"Шаг шкалы — " + format(v.step) + "."};
    }
    return n;
  }
  const lo = read(cell.lo,"lo");
  if (typeof lo !== "number") return lo;
  if(cell.mode === "exact") return {value:lo};
  const hi = read(cell.hi,"hi");
  if(typeof hi !== "number") return hi;
  if (hi < lo) return {field:"hi",message:"Конец диапазона должен быть не меньше начала."};
  return {value:[lo,hi]};
}

export function score(cell: Cell, c: Criterion) {
  const result = readScore(cell, c);
  return "value" in result ? result.value : undefined;
}

export function addCriterion(d: Draft): Draft {
  const id = crypto.randomUUID();
  const next = changeCriteria(d, [
    ...d.criteria,
    { id, name: "", direction: "max", importance: "unknown", weightUncertain: true },
  ]);
  // Keep the API's concrete type. The placeholder cannot be submitted.
  return { ...next, pendingDirections: [...(d.pendingDirections ?? []), id] };
}

export function changeCriteria(d: Draft, criteria: Criterion[]): Draft {
  const previous = new Map(d.criteria.map((c) => [c.id, c]));
  const rows = d.rows.map((row) => {
    const cells: Row["cells"] = {};
    for (const c of criteria) {
      const old = previous.get(c.id);
      const cell = row.cells[c.id];
      if (!old || !cell) continue;
      cells[c.id] =
        scale(old) !== scale(c) && (cell.lo || cell.hi)
          ? {
              ...blank(),
              previous:
                [cell.lo, cell.mode === "range" ? cell.hi : ""]
                  .filter(Boolean)
                  .join(" – ") +
                " " +
                unit(old),
            }
          : cell;
    }
    return { ...row, cells };
  });
  return {
    criteria, rows,
    pendingDirections: d.pendingDirections?.filter(id => criteria.some(c => c.id === id)),
  };
}
export function mergeDraft(
  session: SessionState,
  draft?: Draft,
  fromChat = false,
): Draft {
  const rows = draft ? changeCriteria(draft, session.criteria).rows : [];
  for (const a of session.alternatives) {
    let i = rows.findIndex((r) => r.id === a.id);
    if (i < 0)
      i = rows.findIndex((r) => !r.name && !Object.keys(r.cells).length);
    const row: Row = { id: a.id, name: a.name, cells: { ...rows[i]?.cells } };
    for (const [id, value] of Object.entries(a.scores)) {
      if (row.cells[id]) continue;
      const [lo, hi] = Array.isArray(value) ? value : [value];
      row.cells[id] = {
        lo: format(lo),
        hi: hi == null ? "" : format(hi),
        mode: hi == null ? "exact" : "range",
        source: fromChat,
      };
    }
    if (i < 0) rows.push(row);
    else rows[i] = row;
  }
  while (rows.length < 2) rows.push(newRow());
  return { criteria: session.criteria, rows };
}
export function collect(d: Draft) {
  const issues: Issue[] = [];
  function checkNames(key:"criteria" | "alternatives", rows: {name:string}[]) {
    const names = new Map<string,number>();
    rows.forEach(({name},i)=>{
      const normalized = name.trim().replace(/\s+/g," ").toLocaleLowerCase("ru-RU");
      if (!normalized) return;
      const previous = names.get(normalized);
      if (previous == null) names.set(normalized,i);
      else issues.push({
        path:[key,i,"name"],
        message:"Так уже называется "+(key === "criteria" ? "критерий" : "вариант")+" "+(previous+1)+". Уточните название.",
      });
    });
  }
  checkNames("criteria",d.criteria);
  let count = 0;
  if (d.criteria.length < 2)
    issues.push({
      path: ["criteria"],
      message: "Добавьте минимум два критерия.",
    });
  d.criteria.forEach((c, i) => {
    if (!c.name.trim())
      issues.push({
        path: ["criteria", i, "name"],
        message: "Укажите название.",
      });
    if (d.pendingDirections?.includes(c.id))
      issues.push({
        path: ["criteria", i, "direction"],
        message: "Выберите, какое значение предпочтительнее.",
      });
    const issue = scaleIssue(c);
    if (issue) issues.push({path:["criteria",i,"input",issue.field],message:issue.message});
  });
  checkNames("alternatives",d.rows);
  const alternatives = d.rows.map(({ id, name, cells }, i) => {
    if (!name.trim())
      issues.push({
        path: ["alternatives", i, "name"],
        message: "Укажите название варианта.",
      });
    const scores: Alternative["scores"] = {};
    for (const c of d.criteria) {
      const cell = cells[c.id] ?? blank();
      const result = readScore(cell, c);
      if ("message" in result) {
        issues.push({path:["alternatives",i,"scores",c.id,result.field],message:result.message});
      } else {
        scores[c.id] = result.value;
        if (c.input?.confirmed !== false) count++;
      }
    }
    return { id, name: name.trim(), scores };
  });
  return { alternatives, issues, count };
}
