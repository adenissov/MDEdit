// Info bars under the toolbar (ARCHITECTURE §11.4): non-modal, one per topic (`id`), each with its
// actions and a close button. External change, large file, lossy decoding, restored document, save
// errors and fidelity warnings use them.

import { label, plain } from "../strings/index.ts";
import { isAccessKey } from "./keys.ts";
import { renderLabel } from "./menu.ts";

export type BarAction = { key: string; run: () => void | Promise<void> };

export class Bars {
  constructor(private readonly host: HTMLElement) {
    // A bar's actions have access keys (with or without Alt while the focus is in the bar; F6 gets
    // there; review F10).
    host.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.key.length !== 1 && !e.altKey) return;
      const bar = (e.target as HTMLElement).closest?.(".bar");
      const hit = bar && [...bar.querySelectorAll<HTMLButtonElement>("button.action")].find((b) => isAccessKey(e, label(b.dataset.action!).key));
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      hit.click();
    });
  }

  show(id: string, text: string, actions: BarAction[] = [], kind: "info" | "warning" = "info"): void {
    this.hide(id);
    const bar = document.createElement("div");
    bar.className = `bar ${kind}`;
    bar.dataset.bar = id;
    bar.setAttribute("role", kind === "warning" ? "alert" : "status");
    const span = document.createElement("span");
    span.textContent = text;
    bar.append(span);
    for (const a of actions) {
      const b = document.createElement("button");
      renderLabel(b, label(a.key));
      b.className = "action";
      b.dataset.action = a.key;
      b.onclick = () => {
        this.hide(id);
        void a.run();
      };
      bar.append(b);
    }
    const close = document.createElement("button");
    close.className = "close";
    close.textContent = "×";
    close.title = plain("bar.close");
    close.setAttribute("aria-label", plain("bar.close"));
    close.onclick = () => this.hide(id);
    bar.append(close);
    this.host.append(bar);
  }

  hide(id: string): void {
    this.host.querySelector(`[data-bar="${CSS.escape(id)}"]`)?.remove();
  }

  /** Changes the text of bar `id` in place, if it is shown: its place, buttons and focus stay. */
  setText(id: string, text: string): void {
    const span = this.host.querySelector(`[data-bar="${CSS.escape(id)}"] > span`);
    if (span && span.textContent !== text) span.textContent = text;
  }

    has(id: string): boolean {
    return !!this.host.querySelector(`[data-bar="${CSS.escape(id)}"]`);
  }
}
