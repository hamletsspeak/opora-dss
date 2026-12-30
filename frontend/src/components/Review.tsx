import type { Criterion, SessionState } from "../contracts";
import { unit } from "../alternativeDraft";
import { InterfaceIcon } from "./InterfaceIcon";

const format = (n: number) => n.toLocaleString("ru-RU", { maximumSignificantDigits: 12 });

function scoreText(value: number | [number, number] | undefined) {
  if (value == null) return "—";
  return Array.isArray(value) ? value.map(format).join("–") : format(value);
}

const importance = {
  high: "Высокая важность",
  medium: "Средняя важность",
  low: "Низкая важность",
  unknown: "Важность не задана",
};

function Preference({ criterion: c }: { criterion: Criterion }) {
  const weight =
    c.weight != null && !c.weightUncertain
      ? "Вес " + format(c.weight * 100) + "%"
      : importance[c.importance];
  return (
    <small>
      {c.direction === "min" ? "Лучше меньше" : "Лучше больше"} · {weight}
    </small>
  );
}

export function Review({ session, edit }: { session: SessionState; edit: () => void }) {
  const { criteria, alternatives } = session;
  // A wide comparison reads across options. On phones keep the labels with each value.
  return (
    <div className="review">
      <div className="review-heading">
        <h3>Проверьте данные</h3>
        <button type="button" className="alt-toggle" onClick={edit}>
          <InterfaceIcon name="edit" size={16} /> Изменить данные
        </button>
      </div>
      <div className={alternatives.length <= 4 ? "review-list compact" : "review-list"}>
        {alternatives.map((a) => (
          <section key={a.id}>
            <h4>{a.name}</h4>
            <dl>
              {criteria.map((c) => {
                return (
                  <div key={c.id}>
                    <dt>{c.name}</dt>
                    <dd>
                      {scoreText(a.scores[c.id])} {unit(c)}
                    </dd>
                    <dd>
                      <Preference criterion={c} />
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))}
      </div>
      {alternatives.length <= 4 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Критерий</th>
              {alternatives.map((a) => (
                <th key={a.id} scope="col">
                  {a.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {criteria.map((c) => (
              <tr key={c.id}>
                <th scope="row">
                  {c.name} {unit(c)}
                  <Preference criterion={c} />
                </th>
                {alternatives.map((a) => (
                  <td key={a.id}>{scoreText(a.scores[c.id])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
