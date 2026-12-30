import {
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
} from "react";
import { MotionPaused } from "../motionPreference";
import { isPromptTooLong, promptLimit } from "../promptLimit";
import { useMediaQuery } from "../useMediaQuery";

const prompts = [
  "снять студию у метро или двушку на 15 000 ₽ дешевле?",
  "стоит ли ездить час ради прибавки в 30 000 ₽?",
  "какой рюкзак взять в поход? Важны вес и цена.",
  "ехать в Казань ночным поездом или лететь утром?",
  "платить 8 000 ₽ за печать завтра или ждать скидки?",
];

const plural = new Intl.PluralRules("ru-RU");

function limitMessage(excess: number) {
  const form = plural.select(excess);
  const unit = form === "one" ? "символ" : form === "few" ? "символа" : "символов";
  return `Уберите ${excess.toLocaleString("ru-RU")} ${unit}. Лимит — ${promptLimit.toLocaleString("ru-RU")}.`;
}

function TypingHint() {
  const paused = useContext(MotionPaused);
  const reduce = useMediaQuery("(prefers-reduced-motion: reduce)");
  const hint = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const node = hint.current;
    if (!node || paused || reduce) return;
    let index = 0;
    let position = prompts[0].indexOf(" ");
    let timer: number;
    function tick() {
      if (!node || document.hidden) return;
      const text = prompts[index];
      node.classList.remove("is-leaving");
      node.textContent = text.slice(0, position);
      if (position === text.length) {
        index = (index + 1) % prompts.length;
        position = 1;
        timer = window.setTimeout(() => {
          node.classList.add("is-leaving");
          timer = window.setTimeout(tick, 180);
        }, 4200);
      } else {
        const char = text[position - 1];
        position++;
        timer = window.setTimeout(
          tick,
          /[.,?]/.test(char) ? 135 : char === " " ? 65 : 42,
        );
      }
    }
    function visibility() {
      window.clearTimeout(timer);
      if (!document.hidden) tick();
    }
    function start() {
      tick();
      document.addEventListener("visibilitychange", visibility);
    }
    if (document.getElementById("launch")) {
      window.addEventListener("klar-ready", start, { once: true });
    } else start();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("klar-ready", start);
      document.removeEventListener("visibilitychange", visibility);
      node.classList.remove("is-leaving");
      node.textContent = prompts[0];
    };
  }, [paused, reduce]);

  return (
    <span aria-hidden="true" className="typing-hint">
      Например,{" "}
      <span ref={hint}>
        {paused || reduce ? prompts[0] : prompts[0].split(" ")[0]}
      </span>
    </span>
  );
}

export function PromptField({
  ref,
  value,
  showExamples = true,
  ...props
}: ComponentPropsWithRef<"textarea"> & { value: string; showExamples?: boolean }) {
  const limitId = useId();
  const tooLong = isPromptTooLong(value);
  const input = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => input.current!, []);
  useLayoutEffect(() => {
    if (!showExamples || CSS.supports("field-sizing", "content")) return;
    const field = input.current!;
    const size = () => {
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
    };
    size();
    window.addEventListener("resize", size);
    return () => window.removeEventListener("resize", size);
  }, [value, showExamples]);
  const [focused, setFocused] = useState(false);
  const field = (
    <textarea
      {...props}
      ref={input}
      value={value}
      aria-invalid={tooLong || undefined}
      aria-describedby={tooLong ? limitId : undefined}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    />
  );
  return (
    <>
      {showExamples ? (
        <div className="prompt-field">
          {field}
          {!value && !focused && <TypingHint />}
        </div>
      ) : field}
      {tooLong && (
        <p id={limitId} className="prompt-limit" role="status">
          {limitMessage(value.length - promptLimit)}
        </p>
      )}
    </>
  );
}
