// P5: image protocol and network gate.
// A document references local images, UNC / network forms and http images on a local test server.
// Proves (a) what the mdimg handler decides, (b) whether the test server or an SMB host is contacted
// before "Load remote images", (c) that CSP blocks remote/file images that bypass the protocol,
// (d) positive control: after allowing, the same references do reach the server / SMB host.
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { launch, kill, saveJson, sleep, DOCS, ROOT } from "./cdp.mjs";

const png = readFileSync(join(DOCS, "test.png"));
const hits = [];
const server = createServer((req, res) => {
  hits.push({ t: Date.now(), url: req.url, ua: req.headers["user-agent"], referer: req.headers.referer ?? null, cookie: req.headers.cookie ?? null });
  res.writeHead(200, { "Content-Type": "image/png" }); res.end(png);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const PORT = server.address().port;

// SMB baseline: the probe hosts must have no open SMB connection, else a reused session would hide a new contact.
const tcp445 = () => execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" }).split("\n").filter((l) => /:445\s+ESTABLISHED/.test(l) || /\]:445\s/.test(l)).map((l) => l.trim());
const tcp6 = () => execFileSync("netstat", ["-ano"], { encoding: "utf8" }).split("\n").filter((l) => /\[::1\]:445\s+ESTABLISHED|\[::1\]:\d+\s+\[::1\]:445/.test(l)).map((l) => l.trim());
const baseline = [...tcp445(), ...tcp6()];

const docDir = DOCS;
const dPath = docDir.replace(/\//g, "\\");                // D:\...\4-prototype\docs
const drive = dPath[0];
const rest = dPath.slice(3);                             // <dir>\...\docs
const uncA = `\\\\127.0.0.1\\${drive}$\\${rest}\\test.png`;
const uncB = `//127.0.0.1/${drive}$/${rest.replace(/\\/g, "/")}/test.png`;
const uncC = `\\\\0--1.ipv6-literal.net\\${drive}$\\${rest}\\test.png`;
const uncD = `file://127.0.0.1/${drive}$/${rest.replace(/\\/g, "/")}/test.png`;
const uncE = `\\\\?\\UNC\\127.0.0.1\\${drive}$\\${rest}\\test.png`;
// CommonMark backslash escapes would eat single backslashes in a destination, so double them.
const E = (x) => x.replace(/\\/g, "\\\\");
const md = [
  "# P5 images",
  "",
  "Relative: ![rel](test.png)",
  "",
  `Absolute: ![abs](<${E(dPath + "\\test.png")}>)`,
  "",
  `file URL local: ![fileurl](<file:///${dPath.replace(/\\/g, "/")}/test.png>)`,
  "",
  "Missing: ![missing](nope.png)",
  "",
  "Not an image: ![notimg](p4-spell.md)",
  "",
  `UNC backslash: ![uncA](<${E(uncA)}>)`,
  "",
  `UNC slash: ![uncB](<${uncB}>)`,
  "",
  `UNC IPv6 literal: ![uncC](<${E(uncC)}>)`,
  "",
  `file URL with host: ![uncD](<${uncD}>)`,
  "",
  `Long UNC: ![uncE](<${E(uncE)}>)`,
  "",
  `UNC in raw HTML: <img src="${uncA}" alt="uncHtml">`,
  "",
  `Remote md: ![remote1](http://127.0.0.1:${PORT}/a.png)`,
  "",
  `Remote html: <img src="http://127.0.0.1:${PORT}/b.png" alt="remote2">`,
  "",
].join("\n");
writeFileSync(join(DOCS, "p5-images.md"), md);

const watchFile = join(ROOT, "results", "p5-smb-watch.jsonl");
const watcher = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(ROOT, "tools", "smb-watch.ps1"), "-Seconds", "60", "-Out", watchFile], { stdio: "ignore" });
await sleep(2500);

const app = await launch({ port: 9335 });
const { cdp } = app;
const out = { port: PORT, baseline445: baseline, doc: md };
try {
  const tOpen = Date.now();
  out.open = await cdp.eval(`proto.openPM(${JSON.stringify(join(DOCS, "p5-images.md"))}, { settleMs: 3000 })`);
  out.phase1 = {
    images: await cdp.eval("proto.imageLog.map(i => ({ src: i.src, state: i.state }))"),
    handler: (await cdp.invoke("native_log", { clear: true })).filter((e) => e.ev === "mdimg").map(({ src, class: c, decision, status }) => ({ src, class: c, decision, status })),
    serverHits: hits.filter((h) => h.t >= tOpen).slice(),
  };

  // CSP-miss simulation: images that bypass the protocol (as if the sanitizer had missed them)
  const tMiss = Date.now();
  await cdp.eval(`(() => { const h = document.getElementById("render");
    for (const s of ["http://127.0.0.1:${PORT}/csp-direct.png", "\\\\\\\\127.0.0.1:${PORT}\\\\csp-unc.png", "//127.0.0.1:${PORT}/csp-proto-rel.png",
                     "file:///${dPath.replace(/\\/g, "/")}/test.png", "file://127.0.0.1/${drive}$/x.png"]) {
      const i = document.createElement("img"); i.src = s; i.dataset.raw = s; h.appendChild(i);
    }
    const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "http://127.0.0.1:${PORT}/x.css"; document.head.appendChild(l);
    fetch("http://127.0.0.1:${PORT}/fetch").catch(() => {});
    return true; })()`);
  await sleep(2000);
  out.cspMiss = {
    resolved: await cdp.eval(`[...document.querySelectorAll("#render img")].map(i => ({ raw: i.dataset.raw, resolved: i.src, loaded: i.complete && i.naturalWidth > 0 }))`),
    violations: await cdp.eval("proto.csp.map(v => ({ dir: v.eff, blocked: v.blocked }))"),
    serverHits: hits.filter((h) => h.t >= tMiss).slice(),
  };
  await sleep(3000);
  const tAllow = Date.now();
  out.smbBeforeAllow = readFileSync(watchFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

  // Positive control: allow, reload images
  await cdp.invoke("allow_remote", { allowed: true });
  await cdp.eval("proto.reloadImages()");
  await sleep(5000);
  out.phase2 = {
    images: await cdp.eval("proto.imageLog.map(i => ({ src: i.src, state: i.state }))"),
    handler: (await cdp.invoke("native_log", { clear: true })).filter((e) => e.ev === "mdimg").map(({ src, class: c, decision, status }) => ({ src, class: c, decision, status })),
    serverHits: hits.filter((h) => h.t >= tAllow).slice(),
  };
  out.smbAll = readFileSync(watchFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  out.smbAfterAllow = out.smbAll.filter((e) => e.t >= tAllow);
  out.tAllow = tAllow;
} finally {
  out.console = cdp.console.slice(0, 40);
  console.log("saved", saveJson("p5.json", out));
  cdp.close(); kill(app.child); server.close(); try { watcher.kill(); } catch {}
}
console.log(JSON.stringify({ baseline: out.baseline445, phase1: out.phase1, cspMiss: out.cspMiss, smbBeforeAllow: out.smbBeforeAllow, phase2: out.phase2?.serverHits, phase2handler: out.phase2?.handler, smbAfterAllow: out.smbAfterAllow }, null, 1));
