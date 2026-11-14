// Info bars under the toolbar (ARCHITECTURE §11.4): non-modal, one per topic (`id`), each with its
// actions and a close button. External change, large file, lossy decoding, restored document, save
// errors and fidelity warnings use them.

import { label, plain } from "../strings/index.ts";

export type BarAction = { key: string; run: () => void | Promise<void> };

export class Bars {
  constructor(private readonly host: HTMLElement) {}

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
      b.textContent = label(a.key).text;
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

  has(id: string): boolean {
    return !!this.host.querySelector(`[data-bar="${CSS.escape(id)}"]`);
  }
}
