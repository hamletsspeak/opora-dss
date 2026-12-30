import { useLayoutEffect, useRef, type RefObject } from "react";

// The cursor lives with the conversation, so returning from results never replays it.
export function useChatMotion(
  log: RefObject<HTMLDivElement | null>,
  count: number,
) {
  const seen = useRef(0);
  useLayoutEffect(() => {
    const first = seen.current;
    seen.current = count;
    const container = log.current;
    if (
      !container ||
      !container.clientWidth ||
      first >= count ||
      container.closest('[data-paused="true"]') ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;

    for (let i = first; i < count; i++) {
      const row = container.children[i];
      if (!row?.animate) continue;
      const outgoing = row.classList.contains("user");
      row.animate(
        outgoing
          ? [
              {
                opacity: 0,
                transform: "translate(-6px, 20px) scale(.94)",
                transformOrigin: "right bottom",
              },
              {
                opacity: 1,
                transform: "translateY(-2px) scale(1.005)",
                offset: 0.75,
                transformOrigin: "right bottom",
              },
              { transform: "none", transformOrigin: "right bottom" },
            ]
          : [
              { opacity: 0, transform: "translateY(8px)" },
              { opacity: 1, transform: "none" },
            ],
        {
          duration: outgoing ? 360 : 240,
          easing: "cubic-bezier(.2,.74,.32,1)",
        },
      );

      if (outgoing) continue;
      row
        .querySelector(".message-avatar img")
        ?.animate(
          [
            { transform: "translateY(6px) scale(.65) rotate(-15deg)" },
            {
              transform: "translateY(-2px) scale(1.1) rotate(4deg)",
              offset: 0.68,
            },
            { transform: "none" },
          ],
          { duration: 420, easing: "ease-out" },
        );
      row.querySelectorAll(".bubble span").forEach((part, index) => {
        part.animate(
          [
            { opacity: 0, color: "var(--accent)" },
            { opacity: 1, color: "var(--ink)" },
          ],
          {
            duration: 270,
            delay: 75 + 24 * index,
            fill: "backwards",
            easing: "ease-out",
          },
        );
      });
    }
  }, [log, count]);
}
