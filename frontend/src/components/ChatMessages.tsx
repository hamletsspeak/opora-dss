import { memo } from "react";
import type { ChatMessage } from "../contracts";
import "./chat-motion.css";

const activities = {
  chat: "Готовлю ответ",
  demo: "Загружаю пример",
  alternatives: "Проверяю варианты",
  confirm: "Проверяю данные",
  analysis: "Сравниваю варианты",
};

export type Activity = keyof typeof activities;

// Keep real whitespace and line wrapping. Even a long reply has at most 24 groups.
function fragments(text: string) {
  const words = text.match(/\s+|\S+\s*/g);
  if (!words) return [text];
  const chunk = Math.ceil(words.length / 24);
  const parts = [];
  for (let i = 0; i < words.length; i += chunk) {
    parts.push(words.slice(i, i + chunk).join(""));
  }
  return parts;
}

export const MessageRow = memo(function MessageRow({
  message,
}: {
  message: ChatMessage;
}) {
  const { role, content } = message;
  return (
    <div className={`message-row ${role}`}>
      {role === "assistant" && (
        <span className="message-avatar">
          <img src="/favicon.svg" height="24" width="24" alt="" />
        </span>
      )}
      <div className="message-content">
        <span className="message-author">
          {role === "user" ? "Вы" : "Klar"}
        </span>
        <div className={`bubble ${role}`}>
          {role === "assistant"
            ? fragments(content).map((part, i) => <span key={i}>{part}</span>)
            : content}
        </div>
      </div>
    </div>
  );
});

export function ChatActivity({ activity }: { activity: Activity }) {
  return (
    <div className="chat-activity">
      <span className="activity-wave" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="activity-text">{activities[activity]}…</span>
    </div>
  );
}
