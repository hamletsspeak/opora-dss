import { useEffect, useRef, useState, type ReactNode } from "react";
import { DecisionArt } from "./DecisionArt";
import { InterfaceIcon } from "./InterfaceIcon";
import { Modal } from "./Modal";

const templates = [
  {
    icon: "box",
    title: "Выбрать поставщика",
    description: "Цена, сроки и качество",
    text: "Я выбираю поставщика. Есть цена, срок поставки, процент брака и минимальная партия. По цене точно сказать не могу — примерно 450–500 рублей. Цена и срок для меня наиболее важны, но насколько именно — не знаю.",
  },
  {
    icon: "briefcase",
    title: "Выбрать работу",
    description: "Зарплата, график и условия",
    text: "Хочу сравнить предложения о работе. Для меня важны зарплата, интересные задачи, возможность работать удалённо и время на дорогу. Помоги определить критерии — затем добавлю предложения.",
  },
  {
    icon: "laptop",
    title: "Подобрать ноутбук",
    description: "Бюджет и характеристики",
    text: "Выбираю ноутбук для работы. Важны цена, производительность, вес и время работы от батареи. Помоги структурировать выбор — модели и их характеристики добавлю сам.",
  },
] as const;

export function Welcome({ children, onExample, busy = false }: {
  children: ReactNode;
  onExample: (text: string) => void;
  busy?: boolean;
}) {
  return (
    <main className="welcome">
      <div className="welcome-body">
        <DecisionArt />
        <h1>Что будем сравнивать?</h1>
        <p className="welcome-subtitle">
          Klar поможет оценить варианты и найти лучший по вашим критериям.
        </p>
        {children}
        <section className="templates" aria-label="Примеры задач">
          <h2>Или начните с примера</h2>
          <div className="template-grid">
            {templates.map((template) => (
              <button
                type="button"
                className="template-card"
                key={template.icon}
                disabled={busy}
                onClick={() => onExample(template.text)}
              >
                <span className={"template-icon " + template.icon}>
                  <InterfaceIcon name={template.icon} size={22} />
                </span>
                <strong>{template.title}</strong>
                <span className="template-copy">{template.description}</span>
                <InterfaceIcon name="external" size={18} />
              </button>
            ))}
          </div>
        </section>
        <p className="welcome-tip">
          <InterfaceIcon name="bulb" size={17} />
          Можно указывать примерные значения и диапазоны
        </p>
      </div>
    </main>
  );
}

// Precomputed locally with the supplier example and 2,000 simulations.
const suppliers = [
  ["Дельта Партнёр", 33],
  ["Гамма Трейд", 27],
  ["ИП Бета Логистик", 21],
  ["ООО «АльфаСнаб»", 19],
] as const;

function ExampleResult({ close }: { close: () => void }) {
  return (
    <Modal title="Пример результата" onDismiss={close}>
      <div className="example-result">
        <h3>Выбор поставщика</h3>
        <p className="muted">
          4 критерия: цена, срок поставки, процент брака и минимальная партия.
          В этом примере важнее всего цена и срок.
        </p>
        <p className="example-label">Частота первого места · 2 000 симуляций</p>
        <ol className="rank-group">
          {suppliers.map(([name, percent], i) => (
            <li key={name} className={i === 0 ? "is-lead" : undefined}>
              <span className="rank-n" aria-hidden="true">{i + 1}</span>
              <div className="rank-body">
                <div className="rank-top">
                  <span>{name}</span>
                  <span className="rank-pct">{percent}%</span>
                </div>
                <div className="rank-bar" aria-hidden="true">
                  <i style={{ width: `${percent}%` }} />
                </div>
              </div>
            </li>
          ))}
        </ol>
        <p className="muted">
          Дельта Партнёр лидирует примерно в трети симуляций. При других ценах
          или сроках первым может оказаться другой поставщик.
        </p>
      </div>
    </Modal>
  );
}

export function Showcase({ draft, onDraft, onLogin }: {
  draft: string;
  onDraft: (value: string) => void;
  onLogin: () => void;
}) {
  const [example, setExample] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [draft]);
  return (
    <>
      <Welcome onExample={(value) => {
        onDraft(value);
        input.current?.focus();
      }}>
        <form className="composer public-composer" onSubmit={(event) => {
          event.preventDefault();
          onLogin();
        }}>
          <textarea
            ref={input}
            aria-label="Описание задачи"
            placeholder="Опишите, что вы выбираете и что для вас важно…"
            maxLength={8000}
            rows={2}
            value={draft}
            onChange={(event) => onDraft(event.target.value)}
          />
          <button type="button" className="demo-button" aria-haspopup="dialog" onClick={() => setExample(true)}>
            <InterfaceIcon name="chart" size={18} /> Пример результата
          </button>
          <button type="submit" className="btn-primary send" aria-haspopup="dialog">
            Попробовать бесплатно <InterfaceIcon name="arrow" size={20} />
          </button>
        </form>
      </Welcome>
      {example && <ExampleResult close={() => setExample(false)} />}
    </>
  );
}
