// Find and replace (ARCHITECTURE §6.8, CMD-9): one bar for both views — find, replace, match case,
// whole word, regular expression (raw view only), previous / next, Replace, Replace All, the match
// count. Ctrl+F opens it for finding, Ctrl+H with the replace row; Enter is Next, Shift+Enter
// Previous, F3 / Shift+F3 as well, Esc closes it and returns to the editor. The query survives a view
// toggle. Matching and replacing are the editor model's own (`findRanges` / `findReplace` in formatted
// view, `rawMatches` / `findReplace` in raw view), the functions the contract runner uses.

import { isAccessKey, keyText } from "./keys.ts";
import { label, plain, t } from "../strings/index.ts";
import { renderLabel } from "./menu.ts";

export type Query = { find: string; with: string; matchCase: boolean; wholeWord: boolean; regex: boolean };
export type Range = { from: number; to: number };

/** The active view, as the bar sees it. */
export interface FindTarget {
  /** The matches in document order; `null` when the regular expression is not valid. */
  matches(q: Query): Range[] | null;
  /** The caret (where the search starts). */
  caret(): number;
  /** Highlights the matches, the current one apart. */
  show(ranges: Range[], current: number): void;
  /** Selects a match and scrolls it into view (the focus stays in the bar). */
  select(r: Range): void;
  /** Replaces the match at `at` (Replace) or every match (Replace All): one undo entry. */
  replace(q: Query, at: Range | null): boolean;
  /** Regular expressions are offered (raw view). */
  readonly regex: boolean;
}

export class FindBar {
  private readonly el: HTMLElement;
  private readonly find: HTMLInputElement;
  private readonly repl: HTMLInputElement;
  private readonly replRow: HTMLElement;
  private readonly count: HTMLElement;
  private readonly toggles: Record<"matchCase" | "wholeWord" | "regex", HTMLButtonElement>;
  private ranges: Range[] = [];
  private current = -1;
  private returnTo: HTMLElement | null = null;
  readonly query: Query = { find: "", with: "", matchCase: false, wholeWord: false, regex: false };

  constructor(
    host: HTMLElement,
    private readonly target: () => FindTarget,
    private readonly onClose: () => void,
  ) {
    this.el = host;
    host.className = "findbar chrome";
    host.hidden = true;
    host.setAttribute("role", "search");
    host.setAttribute("aria-label", plain("find.name"));
    const row = (cls: string) => {
      const r = document.createElement("div");
      r.className = `find-row ${cls}`;
      host.append(r);
      return r;
    };
    const findRow = row("find");
    this.replRow = row("replace");
    this.find = this.input(findRow, "find.find");
    this.toggles = {
      matchCase: this.toggle(findRow, "find.matchCase", "Aa"),
      wholeWord: this.toggle(findRow, "find.wholeWord", "ab"),
      regex: this.toggle(findRow, "find.regex", ".*"),
    };
    this.count = document.createElement("span");
    this.count.className = "find-count";
    this.count.setAttribute("aria-live", "polite");
    findRow.append(this.count);
    this.button(findRow, "find.previous", () => this.step(-1));
    this.button(findRow, "find.next", () => this.step(1));
    this.button(findRow, "find.close", () => this.close(), "close");
    this.repl = this.input(this.replRow, "find.with");
    this.button(this.replRow, "find.replace", () => this.replaceOne());
    this.button(this.replRow, "find.replaceAll", () => this.replaceAll());
    this.find.addEventListener("input", () => {
      this.query.find = this.find.value;
      this.update(true);
    });
    this.repl.addEventListener("input", () => (this.query.with = this.repl.value));
    host.addEventListener("keydown", (e) => this.onKey(e));
  }

  private input(row: HTMLElement, key: string): HTMLInputElement {
    const i = document.createElement("input");
    i.type = "text";
    i.spellcheck = false;
    i.placeholder = plain(key);
    i.setAttribute("aria-label", plain(key));
    row.append(i);
    return i;
  }

  private toggle(row: HTMLElement, key: string, face: string): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "find-toggle";
    // The face (Aa, ab, .*) is a picture of the option, drawn by CSS; the name is the aria-label
    // (milestone 10: axe label-content-name-mismatch).
    b.dataset.face = face;
    const l = label(key);
    b.title = l.key ? t("find.toggleTitle", { name: l.text, keys: keyText("Alt+" + l.key.toUpperCase()) }) : l.text;
    b.setAttribute("aria-label", l.text);
    b.setAttribute("aria-pressed", "false");
    b.dataset.key = l.key ?? "";
    b.onclick = () => {
      const name = (Object.keys(this.toggles) as (keyof typeof this.toggles)[]).find((k) => this.toggles[k] === b)!;
      this.query[name] = !this.query[name];
      b.setAttribute("aria-pressed", String(this.query[name]));
      this.update(true);
    };
    row.append(b);
    return b;
  }

  private button(row: HTMLElement, key: string, run: () => void, cls = ""): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    if (cls) b.className = cls;
    const l = label(key);
    if (cls === "close") {
      b.textContent = "×";
      b.title = l.text;
      b.setAttribute("aria-label", l.text);
    } else renderLabel(b, l);
    b.dataset.action = key;
    b.onclick = run;
    row.append(b);
    return b;
  }

  /** Alt+letter inside the bar that names one of its own buttons. */
  ownsKey(e: KeyboardEvent): boolean {
    if (!this.isOpen || !e.altKey || e.ctrlKey || !this.el.contains(e.target as Node)) return false;
    return [...this.el.querySelectorAll<HTMLButtonElement>("button")].some((b) => !b.closest("[hidden]") && (isAccessKey(e, b.dataset.key) || (!!b.dataset.action && isAccessKey(e, label(b.dataset.action).key))));
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  /** Ctrl+F (`replace` false) or Ctrl+H. `selected`: the editor's selected text, if any. */
  open(replace: boolean, selected: string): void {
    if (!this.isOpen) {
      const a = document.activeElement as HTMLElement | null;
      this.returnTo = a && !this.el.contains(a) ? a : null;
    }
    this.el.hidden = false;
    this.replRow.hidden = !replace;
    if (selected && !selected.includes("\n")) {
      this.find.value = this.query.find = selected;
    }
    this.find.focus();
    this.find.select();
    this.update(true);
  }

  close(): void {
    if (!this.isOpen) return;
    this.el.hidden = true;
    this.target().show([], -1);
    this.ranges = [];
    const back = this.returnTo;
    this.returnTo = null;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
    this.onClose();
  }

  /** The document or the view changed: the matches again (`fresh`: start from the caret). */
  update(fresh = false): void {
    if (!this.isOpen) return;
    const tg = this.target();
    this.toggles.regex.disabled = !tg.regex;
    const q = { ...this.query, regex: this.query.regex && tg.regex };
    const found = tg.matches(q);
    this.find.classList.toggle("invalid", found === null);
    this.ranges = found ?? [];
    if (fresh || this.current >= this.ranges.length) {
      const caret = tg.caret();
      const at = this.ranges.findIndex((r) => r.from >= caret);
      this.current = this.ranges.length === 0 ? -1 : at < 0 ? 0 : at;
    }
    tg.show(this.ranges, this.current);
    this.showCount(found === null);
  }

  private showCount(invalid: boolean): void {
    if (invalid) this.count.textContent = plain("find.invalid");
    else if (!this.query.find) this.count.textContent = "";
    else if (this.ranges.length === 0) this.count.textContent = plain("find.none");
    else this.count.textContent = t("find.count", { n: this.current + 1, total: this.ranges.length });
  }

  /** Next (1) or previous (-1) match: selected in the editor. */
  step(dir: 1 | -1): void {
    if (!this.isOpen) return;
    this.update();
    if (this.ranges.length === 0) return;
    this.current = (this.current + dir + this.ranges.length) % this.ranges.length;
    const tg = this.target();
    tg.select(this.ranges[this.current]);
    tg.show(this.ranges, this.current);
    this.showCount(false);
  }

  replaceOne(): void {
    this.update();
    const r = this.ranges[this.current];
    if (!r) return;
    const tg = this.target();
    tg.replace({ ...this.query, regex: this.query.regex && tg.regex }, r);
    // The next match after the replaced one.
    const caretAfter = r.from + 1;
    this.update();
    const at = this.ranges.findIndex((x) => x.from >= caretAfter);
    this.current = this.ranges.length === 0 ? -1 : at < 0 ? 0 : at;
    if (this.current >= 0) tg.select(this.ranges[this.current]);
    tg.show(this.ranges, this.current);
    this.showCount(false);
  }

  replaceAll(): void {
    const tg = this.target();
    tg.replace({ ...this.query, regex: this.query.regex && tg.regex }, null);
    this.update(true);
  }

  // F3 / Shift+F3 are the window's (shell.ts), in the bar too: handled here as well, one press moved
  // two matches (found with BUG-001).
  private onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") this.close();
    else if (e.key === "Enter" && e.target === this.find) this.step(e.shiftKey ? -1 : 1);
    else if (e.key === "Enter" && e.target === this.repl) this.replaceOne();
    else if (e.altKey && !e.ctrlKey) {
      const tgl = Object.values(this.toggles).find((b) => isAccessKey(e, b.dataset.key) && !b.disabled);
      const btn = [...this.el.querySelectorAll<HTMLButtonElement>("button[data-action]")].find((b) => !b.closest("[hidden]") && isAccessKey(e, label(b.dataset.action!).key));
      if (tgl) tgl.click();
      else if (btn) btn.click();
      else return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
