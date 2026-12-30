import { useEffect } from "react";

// The intro begins before the bundle loads. Only wait for the remaining frames.
export function useLaunch() {
  useEffect(() => {
    const launch = document.getElementById("launch");
    if (!launch) return;
    const finish = () => {
      launch.remove();
      window.dispatchEvent(new Event("klar-ready"));
    };
    let returning = false;
    try {
      returning = sessionStorage.getItem("klar-intro") === "seen";
    } catch { /* Storage is optional. */ }
    if (returning || window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        document.documentElement.dataset.still) {
      finish();
      return;
    }

    let active = true;
    const dismiss = () => {
      if (!active) return;
      try { sessionStorage.setItem("klar-intro", "seen"); } catch { /* Optional. */ }
      active = false;
      window.removeEventListener("keydown", dismiss);
      launch.removeEventListener("click", dismiss);
      finish();
    };
    const fade = () => {
      if (!active) return;
      launch.classList.add("leaving");
      const exit = launch.getAnimations?.()[0];
      if (exit) void exit.finished.then(dismiss, dismiss);
      else dismiss();
    };

    window.addEventListener("keydown", dismiss, { once: true });
    launch.addEventListener("click", dismiss, { once: true });
    const plate = launch.querySelector(".launch-mark > .plate");
    const entry = plate?.getAnimations?.()[0];
    if (entry) void entry.finished.then(fade, fade);
    else fade();
    return () => {
      active = false;
      window.removeEventListener("keydown", dismiss);
      launch.removeEventListener("click", dismiss);
    };
  }, []);
}
