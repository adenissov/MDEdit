<script lang="ts">
  // The document window (ARCHITECTURE §11): a File menu, info bars, the two views, the status bar.
  // The full menu bar and the toolbar come with milestone 6.
  import { onMount } from "svelte";
  import { AppEditor } from "./app/editor";
  import { FileOps } from "./app/files";
  import { TauriCore } from "./ipc-tauri";
  import { openMenu } from "./shell/menu";
  import type { MenuItem } from "./shell/menu";
  import { errorText, label, plain, t } from "./strings/index";

  let pmHost: HTMLElement;
  let cmHost: HTMLElement;
  let mode: HTMLElement;
  let encoding: HTMLElement;
  let eol: HTMLElement;
  let bars: HTMLElement;
  let fileMenu: HTMLElement;
  let files: FileOps | undefined;
  let core: TauriCore | undefined;

  const fileLabel = label("menu.file");

  async function showFileMenu() {
    if (!files || !core) return;
    const f = files;
    const c = core;
    const recent = await f.recentItems();
    const items: MenuItem[] = [
      { key: "menu.file.new", shortcut: "Ctrl+N", run: () => c.newWindow() },
      { key: "menu.file.open", shortcut: "Ctrl+O", run: () => f.open() },
      { key: "menu.file.recent", run: () => openMenu(fileMenu, recent, { name: plain("menu.file.recent") }) },
      { separator: true },
      { key: "menu.file.save", shortcut: "Ctrl+S", run: () => void f.save() },
      { key: "menu.file.saveAs", shortcut: "Ctrl+Shift+S", run: () => void f.saveAs() },
      { key: "menu.file.saveWithEncoding", run: () => f.encodingMenu(encoding) },
      { separator: true },
      { key: "menu.file.close", shortcut: "Alt+F4", run: () => f.closeRequested() },
      { key: "menu.file.exit", run: () => c.exit() },
    ];
    openMenu(fileMenu, items, { name: fileLabel.text });
  }

  onMount(() => {
    core = new TauriCore();
    const c = core;
    (async () => {
      try {
        const info = await c.sessionInit();
        const opened = await c.payload();
        const editor = await AppEditor.create(c, opened, { pmHost, cmHost, mode, encoding, eol, bars, fileMenu });
        files = editor.files = new FileOps(editor, c, editor.bars, info);
        editor.showStatus();
        if (info.error) editor.message(errorText(info.error));
        if (info.rawReason === "large") editor.bars.show("large", plain("bar.large"));
        if (info.file.lossy) editor.bars.show("lossy", t("bar.lossy", { name: info.file.name, encoding: info.file.encoding }));
        await files.applyRestored(info);
        // For the end-to-end tests and for diagnosis; holds no capability the page does not have.
        (window as unknown as { mdedit: AppEditor }).mdedit = editor;
        await c.windowReady();
        await files.recoveryDialog(info.recoveryOffers);
      } catch (e) {
        bars.textContent = t("error.start", { detail: errorText(e) });
        bars.className = "bars bar warning";
        await c.windowReady();
      }
    })();
  });
</script>

<div class="window">
  <div class="menubar" role="menubar" aria-label="Menu">
    <button role="menuitem" aria-haspopup="menu" aria-expanded="false" bind:this={fileMenu} on:click={showFileMenu}
      >{fileLabel.text.slice(0, fileLabel.text.toLowerCase().indexOf(fileLabel.key ?? ""))}<u>{fileLabel.key ? fileLabel.text[fileLabel.text.toLowerCase().indexOf(fileLabel.key)] : ""}</u>{fileLabel.text.slice(fileLabel.text.toLowerCase().indexOf(fileLabel.key ?? "") + 1)}</button
    >
  </div>
  <div class="bars" bind:this={bars}></div>
  <div class="views">
    <div class="pm-host" bind:this={pmHost}></div>
    <div class="cm-host" hidden bind:this={cmHost}></div>
  </div>
  <footer class="status">
    <button class="encoding" aria-haspopup="menu" title={plain("status.encoding.title")} bind:this={encoding}></button>
    <button class="eol" aria-haspopup="menu" title={plain("status.eol.title")} bind:this={eol}></button>
    <button class="mode" bind:this={mode}>{plain("status.mode.formatted")}</button>
  </footer>
</div>
