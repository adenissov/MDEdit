// UI strings (ARCHITECTURE §11.8, TC-7): every text the window shows comes from `en.json`. `&` marks
// an access key; `{name}` is a placeholder. Errors from Rust are `{code, params}` (§7.3) and are
// formatted here.

import en from "./en.json";

const table: Record<string, string> = en;

/** The string for `key` with its placeholders filled in (the key itself when it is missing). */
export function t(key: string, params: Record<string, unknown> = {}): string {
  let s = table[key] ?? key;
  for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v ?? ""));
  return s;
}

/** The string without its access-key marker, and the access key (lower case). */
export function label(key: string, params: Record<string, unknown> = {}): { text: string; key: string | null } {
  const s = t(key, params);
  const i = s.search(/&[^&]/);
  return { text: s.replace(/&([^&])/, "$1").replace(/&&/g, "&"), key: i >= 0 ? s[i + 1].toLowerCase() : null };
}

/** The string without its access-key marker. */
export function plain(key: string, params: Record<string, unknown> = {}): string {
  return label(key, params).text;
}

export type CoreError = { code: string; params?: Record<string, unknown> };

export function isCoreError(e: unknown): e is CoreError {
  return typeof e === "object" && e !== null && typeof (e as CoreError).code === "string";
}

/** The message for an error: a `{code, params}` from Rust, an exception, or a string. */
export function errorText(e: unknown): string {
  if (isCoreError(e)) return t(`error.${e.code}`, e.params ?? {});
  if (e instanceof Error) return e.message;
  return String(e);
}
