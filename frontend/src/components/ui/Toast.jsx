import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { CheckCircle2, Info, X, XCircle } from "lucide-react";

const ToastContext = createContext(null);
let nextId = 1;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback((id) => setToasts((list) => list.filter((toast) => toast.id !== id)), []);
  const push = useCallback((type, message) => {
    const id = nextId++;
    setToasts((list) => [...list.slice(-3), { id, type, message }]);
    window.setTimeout(() => dismiss(id), type === "error" ? 7000 : 4000);
  }, [dismiss]);

  const api = useMemo(() => ({
    success: (message) => push("success", message),
    error: (message) => push("error", message),
    info: (message) => push("info", message)
  }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((toast) => {
          const Icon = toast.type === "success" ? CheckCircle2 : toast.type === "error" ? XCircle : Info;
          return (
            <div key={toast.id} className={`toast ${toast.type}`} role={toast.type === "error" ? "alert" : "status"}>
              <Icon size={16} aria-hidden="true" style={{ flex: "none", marginTop: 1 }} />
              <span>{toast.message}</span>
              <button onClick={() => dismiss(toast.id)} aria-label="Cerrar notificación"><X size={14} /></button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast debe utilizarse dentro de ToastProvider");
  return context;
}
