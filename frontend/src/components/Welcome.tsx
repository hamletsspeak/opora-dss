import { useContext, useRef, useState, type ReactNode } from "react";
import { exampleScenarios } from "../exampleScenarios";
import { MotionPaused } from "../motionPreference";
import { isPromptTooLong } from "../promptLimit";
import { PromptField } from "./PromptField";
import { DecisionArt } from "./DecisionArt";
import { TemplateIcon } from "./TemplateIcon";
import { InterfaceIcon } from "./InterfaceIcon";
import { Modal } from "./Modal";

const templates = [
  {
    icon: "box",
    title: "Выбрать поставщика",
    description: "Цена, сроки, брак",
    text: "Выбираю поставщика. Цена примерно 450–500 рублей. Важнее всего цена и срок поставки. Также учитываю процент брака. Минимальная партия менее важна.",
  },
  {
    icon: "briefcase",
    title: "Выбрать работу",
    description: "Доход, задачи, дорога",
    text: "Сравниваю предложения о работе. Важны зарплата в рублях, интересные задачи, возможность работать удалённо и время на дорогу в минутах.",
  },
  {
    icon: "laptop",
    title: "Подобрать ноутбук",
    description: "Цена, вес, батарея",
    text: "Выбираю ноутбук для работы. Важны цена в рублях, производительность, вес в кг и время работы от батареи в часах.",
  },
] as const;

const supplierPrompts = exampleScenarios.map(({ priority }) => {
  if (priority === "both") return templates[0].text;
  const priceFirst = priority === "price";
  const main = priceFirst ? "цена в рублях" : "срок поставки";
  const other = priceFirst ? "срок поставки" : "цену в рублях";
  return `Выбираю поставщика. Главный критерий — ${main}. Также учитываю ${other} и процент брака. Минимальная партия менее важна.`;
});

export function Welcome({
  children,
  onExample,
  draft,
  busy = false,
}: {
  draft: string;
  children: ReactNode;
  onExample: (text: string) => void;
  busy?: boolean;
}) {
  const [replacement, setReplacement] = useState<string>();
  const inserted = supplierPrompts.includes(draft)
    ? templates[0]
    : templates.find((template) => draft === template.text);
  function insert(text: string) {
    if (draft.trim() && text !== draft) setReplacement(text);
    else onExample(text);
  }
  return (
    <main className="welcome">
      <div className="welcome-body">
        <DecisionArt />
        <h1>Что будем сравнивать?</h1>
        <p className="welcome-subtitle">
          Можно указать примерные цифры. Klar покажет, какой вариант чаще выигрывает и почему.
        </p>
        {children}
        <section className="templates" aria-label="Шаблоны задач">
          <h2>Или вставьте шаблон</h2>
          <div className="template-grid">
            {templates.map((template) => (
              <button
                type="button"
                className="template-card"
                key={template.icon}
                data-inserted={template === inserted}
                aria-description={template === inserted ? "Шаблон вставлен" : undefined}
                disabled={busy}
                onClick={() => insert(template === inserted ? draft : template.text)}
              >
                <span className={"template-icon " + template.icon}>
                  <TemplateIcon name={template.icon} />
                </span>
                <strong>{template.title}</strong>
                <span className="template-copy">{template.description}</span>
                <InterfaceIcon name={template === inserted ? "check" : "plus"} size={17} />
              </button>
            ))}
          </div>
        </section>
      </div>
      {replacement && (
        <Modal title="Заменить ваш текст?" onDismiss={() => setReplacement(undefined)}>
          <p className="muted">{replacement}</p>
          <div className="account-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setReplacement(undefined)}
            >
              Оставить мой текст
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setReplacement(undefined);
                requestAnimationFrame(() => onExample(replacement));
              }}
            >
              Вставить шаблон
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

function ExampleResult({
  close,
  useTemplate,
}: {
  close: () => void;
  useTemplate?: (index: number) => void;
}) {
  const [{ selected, previous }, setChoice] = useState({ selected: 0, previous: 0 });
  const scenario = exampleScenarios[selected];
  const paused = useContext(MotionPaused);
  return (
    <Modal title="Пример результата" onDismiss={close}>
      <div className="example-result">
        <h3>Что важнее при выборе поставщика?</h3>
        <div className="preview-switch" role="group" aria-label="Главный критерий">
          {exampleScenarios.map((example, i) => (
            <button
              type="button"
              key={example.priority}
              aria-pressed={i === selected}
              onClick={(event) => {
                if (i !== selected) {
                  setChoice({ selected: i, previous: event.detail && !paused ? selected : i });
                }
              }}
            >
              {example.title}
            </button>
          ))}
        </div>
        <p className="example-label">Доля побед в 2 000 сценариях</p>
        <ol className="rank-group">
          {scenario.ranking.map(([name, percent], i) => {
            // Keep each track in place. Only its label arrives from the prior rank.
            const from = exampleScenarios[previous].ranking.findIndex(
              ([title]) => title === name,
            );
            return (
              <li key={i} className={i === 0 ? "is-lead" : undefined}>
                <span className="rank-n" aria-hidden="true">
                  {i + 1}
                </span>
                <div className="rank-body">
                  <div
                    className="rank-top"
                    key={name}
                    data-shift={from === i ? undefined : from > i ? "up" : "down"}
                  >
                    <span>{name}</span>
                    <span className="rank-pct">
                      {percent.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} %
                    </span>
                  </div>
                  <div className="rank-bar" aria-hidden="true">
                    <i style={{ transform: `scaleX(${percent / 100})` }} />
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        <p className="muted" role="status">
          {scenario.explanation}
        </p>
        <button
          className="btn-primary"
          type="button"
          onClick={useTemplate ? () => useTemplate(selected) : close}
        >
          {useTemplate ? "Вставить шаблон" : "Вернуться к задаче"}
          <InterfaceIcon name="arrow" size={18} />
        </button>
      </div>
    </Modal>
  );
}

export function Showcase({
  draft,
  onDraft,
  onLogin,
}: {
  draft: string;
  onDraft: (value: string) => void;
  onLogin: () => void;
}) {
  const [example, setExample] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  return (
    <>
      <Welcome
        draft={draft}
        onExample={(value) => {
          onDraft(value);
          input.current?.focus();
        }}
      >
        <form
          className="composer public-composer"
          onSubmit={(event) => {
            event.preventDefault();
            if (isPromptTooLong(draft)) {
              input.current?.focus();
              return;
            }
            onLogin();
          }}
        >
          <PromptField
            ref={input}
            aria-label="Описание задачи"
            placeholder="Опишите, что вы выбираете и что для вас важно…"
            rows={2}
            value={draft}
            onChange={(event) => onDraft(event.target.value)}
          />
          <button
            type="button"
            className="demo-button"
            aria-haspopup="dialog"
            onClick={() => setExample(true)}
          >
            <InterfaceIcon name="chart" size={19} /> Пример результата
          </button>
          <button
            type="submit"
            className="btn-primary send"
            aria-haspopup="dialog"
            disabled={isPromptTooLong(draft)}
          >
            Начать бесплатно <InterfaceIcon name="arrow" size={20} />
          </button>
        </form>
        <p className="welcome-tip">
          <InterfaceIcon name="lock" size={15} />
          Для сравнения нужен вход. Черновик сохранится.
        </p>
      </Welcome>
      {example && (
        <ExampleResult
          close={() => setExample(false)}
          useTemplate={
            draft.trim()
              ? undefined
              : (index) => {
                  setExample(false);
                  onDraft(supplierPrompts[index]);
                  requestAnimationFrame(() => input.current?.focus());
                }
          }
        />
      )}
    </>
  );
}
