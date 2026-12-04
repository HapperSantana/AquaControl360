import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "./core.jsx";

export function Modal({ open, title, description, onClose, children, footer, size, busy }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === "Escape" && !busy) onClose?.(); };
    document.addEventListener("keydown", onKey);
    const previous = document.activeElement;
    const first = ref.current?.querySelector("input, select, textarea, button:not([data-close])");
    first?.focus();
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      previous?.focus?.();
    };
  }, [open, onClose, busy]);

  if (!open) return null;
  return createPortal(
    <div className="modal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose?.(); }}>
      <div className={`modal${size ? ` ${size}` : ""}`} role="dialog" aria-modal="true" aria-labelledby="modal-title" ref={ref}>
        <div className="modal-header">
          <div>
            <h2 id="modal-title">{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <Button variant="ghost" size="sm" icon={X} onClick={onClose} disabled={busy} aria-label="Cerrar" data-close />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

/** Confirmación antes de operaciones importantes. */
export function ConfirmDialog({ open, title, message, confirmLabel = "Confirmar", tone = "primary", onConfirm, onClose, busy, children }) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      busy={busy}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button variant={tone} onClick={onConfirm} loading={busy}>{confirmLabel}</Button>
        </>
      )}
    >
      <div className="stack">
        {typeof message === "string" ? <p>{message}</p> : message}
        {children}
      </div>
    </Modal>
  );
}
