import { useLayoutEffect, useId, useRef, type ReactNode } from "react";
import { InterfaceIcon } from "./InterfaceIcon";

export function Modal({
  title,
  children,
  onDismiss,
}: {
  title: string;
  children: ReactNode;
  onDismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <dialog
      className="modal"
      ref={ref}
      aria-labelledby={heading}
      onCancel={onDismiss}
      onClick={(e) => {
        if (e.currentTarget === e.target) onDismiss();
      }}
    >
      <div className="modal-content">
        <header>
          <h2 id={heading}>{title}</h2>
          <button
            type="button"
            className="icon-button"
            onClick={onDismiss}
            aria-label="Закрыть"
          >
            <InterfaceIcon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
