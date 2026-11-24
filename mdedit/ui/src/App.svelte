<script lang="ts">
  // The document window (ARCHITECTURE §11): menu bar, toolbar, find bar, info bars, the two views and
  // the status bar. The shell (`shell/shell.ts`) builds the chrome inside these hosts.
  import { onMount } from "svelte";
  import { AppEditor } from "./app/editor";
  import { FileOps } from "./app/files";
  import { TauriCore } from "./ipc-tauri";
  import { Shell } from "./shell/shell";
  import { errorText, plain, t } from "./strings/index";
  import { sanitize } from "./render/sanitize";

  let menubar: HTMLElement;
  let toolbar: HTMLElement;
  let findbar: HTMLElement;
  let bars: HTMLElement;
  let views: HTMLElement;
  let pmHost: HTMLElement;
  let cmHost: HTMLElement;
  let status: HTMLElement;

  onMount(() => {
    const c = new TauriCore();
    // Set once the page listens for close requests (review CF7).
    let listening = false;
    (async () => {
      try {
        const info = await c.sessionInit();
        const opened = await c.payload();
        const editor = await AppEditor.create(c, opened, { pmHost, cmHost, bars }, info.file.path);
        const files = (editor.files = new FileOps(editor, c, editor.bars, info));
        listening = true;
        const shell = new Shell(editor, files, c, info, { menubar, toolbar, findbar, status, views });
        editor.shell = shell;
        editor.showStatus();
        if (info.error) editor.message(errorText(info.error));
        if (info.settingsNotice) editor.bars.show("settings", t(`bar.settings.${info.settingsNotice.kind}`, { path: info.settingsNotice.path }), [], "warning");
        if (info.portableNotice) editor.bars.show("portable", t(`bar.settings.portable.${info.portableNotice.reason}`, { path: info.portableNotice.path }), [], "warning");
        // The file types are registered for another copy of MDEdit (W-2).
        if (info.registration?.status === "stale") files.offerRepair(info.registration);
        if (info.rawReason === "large") editor.bars.show("large", plain("bar.large"));
        if (info.file.lossy) editor.bars.show("lossy", t("bar.lossy", { name: info.file.name, encoding: info.file.encoding }));
        // UTF-8 with stray bytes (F-3, contract B9a): Convert to UTF-8 or Keep as is.
        files.offerStrayConversion(info.file);
        await files.applyRestored(info);
        // Deleted or renamed outside before a reload (review DI-5): still unsaved, the bar again.
        if (info.fileGone) files.fileChanged(info.fileGone);
        // For the end-to-end tests only (an e2e build; review F12); holds no capability the page does not have.
        if (import.meta.env.VITE_MDEDIT_E2E === "1") {
          (window as unknown as { mdedit: AppEditor }).mdedit = editor;
          // Milestone 8: the view's sanitizer, so the tests compare it with the export's.
          (window as unknown as { mdeditSanitize: (h: string) => string }).mdeditSanitize = sanitize;
        }
        await c.windowReady();
        await files.recoveryDialog(info.recoveryOffers);
      } catch (e) {
        bars.textContent = t("error.start", { detail: errorText(e) });
        bars.className = "bars bar warning";
        // A page that failed before it listens for close requests: Rust closes the window by itself,
        // and the recovery offers wait for the next window (review CF7).
        await c.windowReady(listening, false);
      }
    })();
  });
</script>

<div class="window">
  <!-- The chrome above the document is the window's banner landmark (milestone 10 review F6). -->
  <header class="top">
    <div class="menubar chrome" bind:this={menubar}></div>
    <div class="toolbar chrome" bind:this={toolbar}></div>
    <div bind:this={findbar}></div>
    <div class="bars chrome" bind:this={bars}></div>
  </header>
  <main class="views" bind:this={views}>
    <div class="pm-host" bind:this={pmHost}></div>
    <div class="cm-host" hidden bind:this={cmHost}></div>
  </main>
  <footer bind:this={status}></footer>
</div>
