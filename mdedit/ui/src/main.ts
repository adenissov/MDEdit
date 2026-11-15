// MDEdit webview entry (ARCHITECTURE §7.1).
import { mount } from "svelte";
import "github-markdown-css/github-markdown.css";
import "prosemirror-gapcursor/style/gapcursor.css";
import "./pm/formatted.css";
import "./app/window.css";
import App from "./App.svelte";
import { setAlertTitles, setTaskLabel } from "./pm/schema.ts";
import { plain } from "./strings/index.ts";

setAlertTitles((kind) => plain(`alert.${kind}`));
setTaskLabel(plain("task.checkbox"));

const target = document.getElementById("app");
if (!target) throw new Error("#app missing");
export default mount(App, { target });
