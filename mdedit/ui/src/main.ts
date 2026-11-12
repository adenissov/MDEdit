// MDEdit webview entry (ARCHITECTURE §7.1). Skeleton only (milestone 0).
import { mount } from "svelte";
import App from "./App.svelte";

const target = document.getElementById("app");
if (!target) throw new Error("#app missing");
export default mount(App, { target });
