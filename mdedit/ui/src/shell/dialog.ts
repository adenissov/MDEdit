// Modal dialogs in the webview (ARCHITECTURE §11.4): the save prompt, encoding questions, the recovery
// list. `role="dialog"`, focus kept inside, Esc is the cancel button, access keys work with or
// without Alt, the focus goes back where it was. One dialog at a time; while one is open the editor
// takes no keys (`dialogOpen`).

import { isAccessKey } from "./keys.ts";
import { label } from "../strings/index.ts";

export type Button = { id: string; key: string; primary?: boolean };

export type AskOptions = {
  title: string;
  text: string;
  buttons: Button[];
  /** The button Esc means. */
  cancel: string;
  /** Extra content under the text (the recovery list, a form). */
  body?: HTMLElement;
  /** What takes the focus first (default: the primary button). */
  focus?: HTMLElement;
  /** Called with the chosen button before the dialog closes; false keeps it open (a form check). */
  check?: (choice: string) => boolean;
};

let open = 0;
let queue: Promise<unknown> = Promise.resolve();

export function dialogOpen(): boolean {
  return open > 0;
}

/** Shows a dialog and resolves with the id of the button chosen. */
export function ask(o: AskOptions): Promise<string> {
  const run = queue.then(() => show(o));
  queue = run.catch(() => undefined);
  return run;
}

/** A button's label with its access key underlined; the access key. */
export function withAccessKey(el: HTMLElement, key: string): string | null {
  const l = label(key);
  if (!l.key) {
    el.textContent = l.text;
    return null;
  }
  const i = l.text.toLowerCase().indexOf(l.key);
  const u = document.createElement("u");
  u.textContent = l.text[i];
  el.replaceChildren(l.text.slice(0, i), u, l.text.slice(i + 1));
  return l.key;
}

let seq = 0;

function show(o: AskOptions): Promise<string> {
  return new Promise((resolve) => {
    open++;
    const before = document.activeElement as HTMLElement | null;
    const id = `dlg-${++seq}`;
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    const box = document.createElement("div");
    box.className = "dialog chrome";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", `${id}-t`);
    box.setAttribute("aria-describedby", `${id}-d`);
    const title = document.createElement("h2");
    title.id = `${id}-t`;
    title.textContent = o.title;
    const text = document.createElement("p");
    text.id = `${id}-d`;
    text.textContent = o.text;
    const row = document.createElement("div");
    row.className = "buttons";
    const keys = new Map<string, HTMLButtonElement>();
    const done = (choice: string) => {
      if (o.check && choice !== o.cancel && !o.check(choice)) return;
      backdrop.remove();
      open--;
      document.removeEventListener("keydown", onKey, true);
      before?.focus?.();
      resolve(choice);
    };
    for (const b of o.buttons) {
      const btn = document.createElement("button");
      const k = withAccessKey(btn, b.key);
      if (k) keys.set(k, btn);
      btn.dataset.id = b.id;
      if (b.primary) btn.className = "primary";
      btn.onclick = () => done(b.id);
      row.append(btn);
    }
    box.append(title, text);
    if (o.body) box.append(o.body);
    box.append(row);
    backdrop.append(box);
    document.body.append(backdrop);
    const focusables = () => [...box.querySelectorAll<HTMLElement>("button, input, select, [tabindex='0']")].filter((e) => !(e as HTMLButtonElement).disabled && !e.closest("[hidden]"));
    function onKey(e: KeyboardEvent) {
      if (!document.body.contains(box)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        done(o.cancel);
        return;
      }
      if (e.key === "Tab") {
        const f = focusables();
        const i = f.indexOf(document.activeElement as HTMLElement);
        f[(i + (e.shiftKey ? f.length - 1 : 1) + f.length) % f.length]?.focus();
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const k = e.key.toLowerCase();
      // In a text field a letter is typed; there the access keys need Alt.
      const inField = (e.target as HTMLElement | null)?.matches?.("input[type=text], input[type=number], input:not([type]), textarea, select") ?? false;
      if (inField && !e.altKey) {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") {
          e.preventDefault();
          e.stopPropagation();
          (row.querySelector<HTMLButtonElement>(".primary") ?? row.querySelector<HTMLButtonElement>("button"))?.click();
        } else e.stopPropagation();
        return;
      }
      const hit = e.ctrlKey ? undefined : [...keys.entries()].find(([key]) => isAccessKey(e, key));
      if (hit) {
        e.preventDefault();
        e.stopPropagation();
        hit[1].click();
        return;
      }
      // Nothing else reaches the editor underneath (Enter and Space press the focused button).
      const control = (e.target as HTMLElement | null)?.matches?.("input, select") ?? false;
      if (e.key !== "Enter" && e.key !== " " && !e.key.startsWith("Arrow") && !control) {
        e.preventDefault();
        // Alt+letter may still be a field's access key (the form handles it).
        if (!e.altKey) e.stopPropagation();
      }
    }
    document.addEventListener("keydown", onKey, true);
    (o.focus ?? row.querySelector<HTMLElement>(".primary") ?? row.querySelector<HTMLElement>("button"))?.focus();
    if (o.focus instanceof HTMLInputElement) o.focus.select();
  });
}
