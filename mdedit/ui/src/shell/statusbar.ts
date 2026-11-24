// The status bar (ARCHITECTURE §11.2, UI-3): a notice, line and column (raw view) or the word count
// (formatted view), the encoding (click: Save / Reopen with Encoding), the line endings (click:
// convert), the raw view's language (V-10), the view mode (click: switch views) and the zoom (click:
// back to 100 %).

import { plain, t } from "../strings/index.ts";

export type StatusParts = { position: HTMLElement; encoding: HTMLButtonElement; eol: HTMLButtonElement; language: HTMLElement; mode: HTMLButtonElement; zoom: HTMLButtonElement; notice: HTMLElement };

export class StatusBar {
  readonly parts: StatusParts;
  private noticeTimer?: ReturnType<typeof setTimeout>;

  constructor(readonly host: HTMLElement) {
    host.classList.add("status", "chrome");
    // A landmark (the <footer>, contentinfo), not a live region: the word count and the caret position
    // change with every key and must not be announced (milestone 10); the notice alone is polite.
    host.setAttribute("aria-label", plain("status.name"));
    const span = (cls: string) => {
      const s = document.createElement("span");
      s.className = cls;
      host.append(s);
      return s;
    };
    const button = (cls: string, title: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.title = plain(title);
      host.append(b);
      return b;
    };
    this.parts = {
      notice: span("notice"),

      position: span("position"),
      encoding: button("encoding", "status.encoding.title"),
      eol: button("eol", "status.eol.title"),
      language: span("language"),
      mode: button("mode", "status.mode.title"),
      zoom: button("zoom", "status.zoom.title"),
    };
    this.parts.notice.setAttribute("role", "status");
    this.parts.language.title = plain("status.language.title");
    this.parts.language.hidden = true;
    this.parts.encoding.setAttribute("aria-haspopup", "menu");
    this.parts.eol.setAttribute("aria-haspopup", "menu");
  }

  /** A transient message (the fidelity warning of a save, a copied link …). */
  notice(text: string, ms = 6000): void {
    this.parts.notice.textContent = text;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => (this.parts.notice.textContent = ""), ms);
  }

  /**
   * The raw view's language (V-10), or none (formatted view). A screen reader reads "Language: Python"
   * (review of M14, N1); the prefix is not shown.
   */
  language(name: string | null): void {
    const el = this.parts.language;
    el.hidden = name === null;
    if (name === null || el.dataset.name === name) return;
    el.dataset.name = name;
    const label = document.createElement("span");
    label.className = "visually-hidden";
    label.textContent = `${plain("status.language.label")} `;
    const shown = document.createElement("span");
    shown.className = "name";
    shown.textContent = name;
    el.replaceChildren(label, shown);
  }

  position(text: string): void {
    this.parts.position.textContent = text;
  }

  zoom(factor: number): void {
    this.parts.zoom.textContent = t("status.zoom", { percent: Math.round(factor * 100) });
  }
}

/** Words of the visible text (letters or digits, with inner apostrophes and hyphens). */
export function countWords(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}
