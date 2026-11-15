// A small Chrome DevTools Protocol client for the page of a WebDriver session (milestone 10).
// Edge WebDriver attaches to WebView2 through a debugging port and reports it in the session's
// capabilities (`ms:edgeOptions.debuggerAddress`); this connects a second client to the same page.
// Used for what WebDriver cannot do: media emulation (`forced-colors`, ARCHITECTURE §11.6) and the
// renderer's heap metrics. Emulation is per page and ends with the session: nothing of Windows'
// own settings (contrast theme, colours) is read or changed (BRIEF §4).

export class Cdp {
  static async attach(app) {
    const address = app.browser.capabilities?.["ms:edgeOptions"]?.debuggerAddress;
    if (!address) throw new Error("the WebDriver session reports no debugger address");
    let target;
    for (let i = 0; i < 50 && !target; i++) {
      try {
        const list = await (await fetch(`http://${address}/json`)).json();
        target = list.find((t) => t.type === "page" && /tauri\.localhost/.test(t.url));
      } catch {}
      if (!target) await new Promise((r) => setTimeout(r, 100));
    }
    if (!target) throw new Error(`no page target at ${address}`);
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    return new Cdp(ws);
  }

  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      const p = msg.id && this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    };
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Emulated media features, e.g. `[{ name: "forced-colors", value: "active" }]`; `[]` ends the emulation. */
  media(features) {
    return this.send("Emulation.setEmulatedMedia", { media: "", features });
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}
