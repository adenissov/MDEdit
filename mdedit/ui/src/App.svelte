<script lang="ts">
  // The document window (ARCHITECTURE §11): error bar, the two views, status bar. Menu bar and
  // toolbar come with milestone 6.
  import { onMount } from "svelte";
  import { AppEditor } from "./app/editor";
  import { TauriCore } from "./ipc-tauri";

  let pmHost: HTMLElement;
  let cmHost: HTMLElement;
  let mode: HTMLElement;
  let bar: HTMLElement;

  onMount(() => {
    const core = new TauriCore();
    (async () => {
      try {
        const info = await core.sessionInit();
        const opened = await core.payload();
        const editor = await AppEditor.create(core, opened, { pmHost, cmHost, mode, bar });
        if (info.error) editor.message(`The file could not be opened: ${info.error}`);
        if (info.rawReason === "large") editor.message("This file is larger than 2 MB and opened in raw view. Ctrl+/ switches to the formatted view, but typing there will be slow.");
        // For the end-to-end tests and for diagnosis; holds no capability the page does not have.
        (window as unknown as { mdedit: AppEditor }).mdedit = editor;
      } catch (e) {
        bar.textContent = `MDEdit could not start: ${String((e as Error)?.message ?? e)}`;
        bar.hidden = false;
      } finally {
        await core.windowReady();
      }
    })();
  });
</script>

<div class="window">
  <div class="bar" role="alert" hidden bind:this={bar}></div>
  <div class="views">
    <div class="pm-host" bind:this={pmHost}></div>
    <div class="cm-host" hidden bind:this={cmHost}></div>
  </div>
  <footer class="status">
    <button class="mode" bind:this={mode}>Formatted</button>
  </footer>
</div>
