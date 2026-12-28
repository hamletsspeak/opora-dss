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
export function score(
  cell: Cell,
  c: Criterion,
): Alternative["scores"][string] | undefined {
  const lo = parseNumber(cell.lo),
    hi = parseNumber(cell.hi);
  if (
    cell.mode === "unknown" ||
    lo == null ||
    (cell.mode === "range" && (hi == null || hi < lo))
  )
    return;
  const v = c.input;
  const onStep = (n: number) => {
    if (!v?.step) return true;
    const steps = (n - (v.min ?? 0)) / v.step;
    return Math.abs(steps - Math.round(steps)) <= 1e-7;
  };
  const valid = (n: number) =>
    onStep(n) &&
    n >= (v?.min ?? -Infinity) &&
    n <= (v?.max ?? Infinity) &&
    (!v?.options || v.options.some((o) => o.value === n));
  if (!valid(lo)) return;
  return cell.mode === "range" && hi != null
    ? valid(hi)
      ? [lo, hi]
      : undefined
    : lo;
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
  return { criteria, rows };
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
    if (c.input?.confirmed === false)
      issues.push({
        path: ["criteria", i, "input"],
        message: "Подтвердите единицу или шкалу.",
      });
  });
  const alternatives = d.rows.map(({ id, name, cells }, i) => {
    if (!name.trim())
      issues.push({
        path: ["alternatives", i, "name"],
        message: "Укажите название варианта.",
      });
    const scores: Alternative["scores"] = {};
    for (const c of d.criteria) {
      const cell = cells[c.id] ?? blank();
      const value = score(cell, c);
      if (value == null) {
        const message = [cell.lo, cell.hi].some((s) => /,\d{3}$/.test(s))
          ? "Разделите тысячи пробелом или поставьте десятичную точку."
          : cell.mode === "range"
            ? "Укажите обе границы по шкале, от меньшей к большей."
            : "Введите число в пределах шкалы.";
        issues.push({ path: ["alternatives", i, "scores", c.id], message });
      } else {
        scores[c.id] = value;
        if (c.input?.confirmed !== false) count++;
      }
    }
    return { id, name: name.trim(), scores };
  });
  return { alternatives, issues, count };
}
