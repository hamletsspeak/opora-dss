import { useEffect } from "react";

// The intro begins before the bundle loads. Only wait for the remaining frames.
export function useLaunch() {
  useEffect(() => {
    const launch = document.getElementById("launch");
    if (!launch) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.dataset.still) {
      launch.remove();
      return;
    }

    let active = true;
    const dismiss = () => {
      active = false;
      window.removeEventListener("keydown", dismiss);
      launch.remove();
    };
    const fade = () => {
      if (!active) return;
      launch.classList.add("leaving");
      const exit = launch.getAnimations?.()[0];
      if (exit) void exit.finished.then(dismiss, dismiss);
      else dismiss();
    };

    window.addEventListener("keydown", dismiss, { once: true });
    const plate = launch.querySelector(".launch-mark > .plate");
    const entry = plate?.getAnimations?.()[0];
    if (entry) void entry.finished.then(fade, fade);
    else fade();
    return () => {
      active = false;
      window.removeEventListener("keydown", dismiss);
    };
  }, []);
}
