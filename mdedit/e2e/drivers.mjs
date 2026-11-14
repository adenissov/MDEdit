// The two WebDriver programs the end-to-end tests need (ARCHITECTURE §13.5).
//
// - tauri-driver: `cargo install tauri-driver --locked` (2.1.0 tested), or MDEDIT_TAURI_DRIVER.
// - Microsoft Edge WebDriver of exactly the installed WebView2 runtime's version, or MSEDGEDRIVER;
//   downloaded once into e2e/.drivers/<version>/ from Microsoft's download site.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

export function tauriDriver() {
  if (process.env.MDEDIT_TAURI_DRIVER) return process.env.MDEDIT_TAURI_DRIVER;
  try {
    return execFileSync("where", ["tauri-driver"], { encoding: "utf8" }).split(/\r?\n/)[0].trim();
  } catch {}
  const cargo = join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "bin", "tauri-driver.exe");
  if (existsSync(cargo)) return cargo;
  throw new Error("tauri-driver not found: run `cargo install tauri-driver --locked` or set MDEDIT_TAURI_DRIVER");
}

/** The version of the installed WebView2 runtime (the highest version folder). */
export function webView2Version() {
  const roots = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].filter(Boolean).map((p) => join(p, "Microsoft", "EdgeWebView", "Application"));
  const versions = roots.flatMap((r) => (existsSync(r) ? readdirSync(r) : [])).filter((v) => /^\d+\.\d+\.\d+\.\d+$/.test(v));
  versions.sort((a, b) => {
    const x = a.split(".").map(Number), y = b.split(".").map(Number);
    for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  });
  if (!versions.length) throw new Error("no WebView2 runtime found");
  return versions[versions.length - 1];
}

export async function edgeDriver() {
  if (process.env.MSEDGEDRIVER) return process.env.MSEDGEDRIVER;
  const version = webView2Version();
  const dir = join(HERE, ".drivers", version);
  const exe = join(dir, "msedgedriver.exe");
  if (existsSync(exe)) return exe;
  mkdirSync(dir, { recursive: true });
  const url = `https://msedgedriver.microsoft.com/${version}/edgedriver_win64.zip`;
  const reply = await fetch(url);
  if (!reply.ok) throw new Error(`could not download Edge WebDriver ${version}: HTTP ${reply.status} (${url})`);
  const zip = join(dir, "edgedriver_win64.zip");
  writeFileSync(zip, Buffer.from(await reply.arrayBuffer()));
  execFileSync("powershell", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dir}' -Force`]);
  if (!existsSync(exe)) throw new Error(`msedgedriver.exe missing in ${zip}`);
  return exe;
}
