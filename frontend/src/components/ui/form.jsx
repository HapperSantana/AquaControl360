import { useCallback, useRef, useState } from "react";
import { z } from "zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client.js";
import { useToast } from "./Toast.jsx";
import { Alert } from "./core.jsx";

/* ------------------------------------------------------------------ */
/* Esquemas Zod para formularios (entradas de texto → tipos del API)   */
/* Reflejan las restricciones de los esquemas del backend.             */
/* ------------------------------------------------------------------ */
const emptyToNull = (value) => (value === "" || value === undefined ? null : value);
const trimText = (value) => (typeof value === "string" ? value.trim() : value);

export const f = {
  /** Texto obligatorio. */
  text: (min = 1, max = 255, label = "Este campo") => z.preprocess(trimText, z.string({ required_error: `${label} es obligatorio.` })
    .min(min, min <= 1 ? `${label} es obligatorio.` : `Debe tener al menos ${min} caracteres.`)
    .max(max, `Máximo ${max} caracteres.`)),
  /** Texto opcional: vacío → null. */
  optText: (max = 255) => z.preprocess((v) => emptyToNull(trimText(v)), z.string().max(max, `Máximo ${max} caracteres.`).nullable()),
  email: () => z.preprocess((v) => emptyToNull(trimText(v)), z.string().email("Correo electrónico inválido.").max(190).nullable()),
  /** Número opcional ≥ min: vacío → null. */
  optNumber: (min = 0, max = 999999999999.99) => z.preprocess(emptyToNull, z.coerce.number({ invalid_type_error: "Número inválido." })
    .finite("Número inválido.").min(min, `Debe ser mayor o igual a ${min}.`).max(max, `Máximo ${max}.`).nullable()),
  /** Número obligatorio ≥ min. */
  number: (min = 0, max = 999999999999.99) => z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number({ required_error: "Este campo es obligatorio.", invalid_type_error: "Número inválido." })
    .finite("Número inválido.").min(min, `Debe ser mayor o igual a ${min}.`).max(max, `Máximo ${max}.`)),
  /** Número obligatorio > 0. */
  positive: (max = 999999999999.99) => z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number({ required_error: "Este campo es obligatorio.", invalid_type_error: "Número inválido." })
    .finite("Número inválido.").positive("Debe ser mayor que cero.").max(max, `Máximo ${max}.`)),
  optPositive: (max = 999999999999.99) => z.preprocess(emptyToNull, z.coerce.number({ invalid_type_error: "Número inválido." }).finite().positive("Debe ser mayor que cero.").max(max).nullable()),
  id: (label = "Selecciona una opción") => z.preprocess((v) => (v === "" || v == null ? undefined : v), z.coerce.number({ required_error: label, invalid_type_error: label }).int().positive(label)),
  optId: () => z.preprocess(emptyToNull, z.coerce.number().int().positive().nullable()),
  date: (label = "La fecha") => z.preprocess(trimText, z.string({ required_error: `${label} es obligatoria.` }).regex(/^\d{4}-\d{2}-\d{2}$/, `${label} es obligatoria.`)),
  optDate: () => z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida.").nullable()),
  /** datetime-local → "YYYY-MM-DD HH:mm" (formato aceptado por el backend). */
  optDateTime: () => z.preprocess((v) => (emptyToNull(v) ? String(v).replace("T", " ").slice(0, 16) : null),
    z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, "Fecha y hora inválidas.").nullable()),
  optTime: () => z.preprocess(emptyToNull, z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida (HH:mm).").nullable())
};

/** Elimina claves con valor null/undefined (para campos opcionales no nulos en el backend). */
export function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined));
}

/** Devuelve solo las claves cuyo valor cambió respecto al original (para PATCH). */
export function diff(next, original, normalize = (v) => v) {
  return Object.fromEntries(Object.entries(next).filter(([key, value]) => normalize(original?.[key] ?? null) !== normalize(value ?? null)));
}

/* ------------------------------------------------------------------ */
/* Estado de formularios                                               */
/* ------------------------------------------------------------------ */
export function useForm(initialValues) {
  const [values, setValues] = useState(initialValues);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const initialRef = useRef(initialValues);

  const set = useCallback((name, value) => {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => (current[name] ? { ...current, [name]: undefined } : current));
  }, []);

  const setMany = useCallback((patch) => setValues((current) => ({ ...current, ...patch })), []);

  const reset = useCallback((next = initialRef.current) => {
    initialRef.current = next;
    setValues(next);
    setErrors({});
    setFormError(null);
  }, []);

  const bind = useCallback((name, { type } = {}) => ({
    id: `f-${name}`,
    name,
    value: type === "checkbox" ? undefined : values[name] ?? "",
    checked: type === "checkbox" ? Boolean(values[name]) : undefined,
    "aria-invalid": errors[name] ? "true" : undefined,
    onChange: (event) => set(name, type === "checkbox" ? event.target.checked : event.target.value)
  }), [values, errors, set]);

  /** Valida con Zod; devuelve los datos parseados o null (y marca los errores). */
  const validate = useCallback((schema) => {
    const result = schema.safeParse(values);
    if (result.success) {
      setErrors({});
      setFormError(null);
      return result.data;
    }
    const fieldErrors = {};
    for (const issue of result.error.issues) {
      const key = issue.path[0] ?? "_form";
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    setErrors(fieldErrors);
    setFormError(fieldErrors._form || "Revisa los campos marcados.");
    return null;
  }, [values]);

  /** Aplica los errores de validación devueltos por el backend (Zod flatten). */
  const applyServerError = useCallback((error) => {
    if (!(error instanceof ApiError)) {
      setFormError(error?.message || "Ocurrió un error inesperado.");
      return;
    }
    const mapped = {};
    Object.entries(error.fieldErrors || {}).forEach(([key, messages]) => { mapped[key] = messages?.[0]; });
    setErrors(mapped);
    const extra = error.formErrors?.length ? ` ${error.formErrors.join(" ")}` : "";
    setFormError(`${error.message}${extra}`);
  }, []);

  return { values, errors, formError, set, setMany, reset, bind, validate, applyServerError, setErrors, setFormError };
}

/* ------------------------------------------------------------------ */
/* Mutaciones con toasts, invalidación de caché y bloqueo de doble envío */
/* ------------------------------------------------------------------ */
export function useApiMutation(mutationFn, { success, invalidate = [], onSuccess, onError, silentError } = {}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn,
    onSuccess: async (data, variables) => {
      await Promise.all(invalidate.map((key) => queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] })));
      const message = typeof success === "function" ? success(data, variables) : success || data?.message;
      if (message) toast.success(message);
      onSuccess?.(data, variables);
    },
    onError: (error, variables) => {
      if (!silentError) toast.error(error?.message || "No fue posible completar la operación.");
      onError?.(error, variables);
    }
  });
}

/**
 * Enlaza un formulario con una mutación: valida con Zod, transforma, envía
 * una sola vez (el botón queda bloqueado mientras isPending) y mapea errores.
 */
export function useFormSubmit(form, schema, mutation, transform = (data) => data) {
  return (event) => {
    event?.preventDefault?.();
    if (mutation.isPending) return;
    const data = form.validate(typeof schema === "function" ? schema(form.values) : schema);
    if (!data) return;
    let payload;
    try {
      payload = transform(data);
    } catch (error) {
      form.setFormError(error.message);
      return;
    }
    if (payload === undefined) return;
    mutation.mutate(payload, { onError: (error) => form.applyServerError(error) });
  };
}

/* ------------------------------------------------------------------ */
/* Componentes de campo                                                 */
/* ------------------------------------------------------------------ */
export function Field({ label, name, error, hint, required, children, className = "" }) {
  return (
    <div className={`field ${className}`}>
      {label && <label htmlFor={name ? `f-${name}` : undefined}>{label}{required && <span className="req" aria-hidden="true">*</span>}</label>}
      {children}
      {error ? <span className="error" role="alert">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function TextField({ form, name, label, hint, required, type = "text", suffix, className, ...props }) {
  const input = <input className="input" type={type} {...form.bind(name)} {...props} />;
  return (
    <Field label={label} name={name} error={form.errors[name]} hint={hint} required={required} className={className}>
      {suffix ? <div className="input-suffix">{input}<span className="suffix">{suffix}</span></div> : input}
    </Field>
  );
}

export function NumberField(props) {
  return <TextField type="number" inputMode="decimal" step="any" {...props} />;
}

export function TextAreaField({ form, name, label, hint, required, className, ...props }) {
  return (
    <Field label={label} name={name} error={form.errors[name]} hint={hint} required={required} className={className}>
      <textarea className="textarea" {...form.bind(name)} {...props} />
    </Field>
  );
}

export function SelectField({ form, name, label, hint, required, options, placeholder = "Selecciona…", className, onValueChange, ...props }) {
  const bound = form.bind(name);
  return (
    <Field label={label} name={name} error={form.errors[name]} hint={hint} required={required} className={className}>
      <select
        className="select"
        {...bound}
        onChange={(event) => { bound.onChange(event); onValueChange?.(event.target.value); }}
        {...props}
      >
        {placeholder !== null && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>
        ))}
      </select>
    </Field>
  );
}

export function CheckboxField({ form, name, label, hint }) {
  return (
    <div className="field">
      <label className="checkbox"><input type="checkbox" {...form.bind(name, { type: "checkbox" })} /> {label}</label>
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function FormError({ form }) {
  if (!form.formError) return null;
  return <Alert tone="danger">{form.formError}</Alert>;
}
