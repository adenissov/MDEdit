# Driver protocol `mdedit-driver/1`

The runner (`mdedit-test-runner`) drives an implementation of the MDEdit document core and editor model through a **driver**: a child process that speaks JSON Lines on stdin/stdout. The protocol is language-neutral; a driver may be written in Rust, TypeScript on Node, or anything else. It knows nothing of the cases' expectations: it receives inputs and steps, and reports what the implementation did.

## Transport

- The runner starts the driver with the command line given by `--driver "<command line>"` (split on whitespace; double quotes group). The working directory is the runner's.
- Each request is one line of UTF-8 JSON on the driver's **stdin**. The driver answers each request with exactly **one** line of JSON on **stdout**, in order. Nothing else may be written to stdout (use stderr for logs; the runner keeps the stderr of each case in the report, last 4,000 characters).
- Blank lines are ignored. Field order does not matter. Unknown fields are ignored by the runner, so a driver may add its own (for example `"debug"`).

## Session

```
runner                                    driver
------                                    ------
start process
{"type":"hello","protocol":"mdedit-driver/1"}  ->  {"type":"hello","protocol":"mdedit-driver/1","name":"coder-1","version":"0.1"}
                    for every case:
{"type":"reset"}            (not before the first case after hello)  ->  {"type":"reset_ok"}
{"type":"open", ...}                                                 ->  {"type":"opened", ...}
{"type":"step","index":0,"step":{...}}                               ->  {"type":"step_result","index":0, ...}
{"type":"read_disk"}        (only where a file_unchanged check needs it)  ->  {"type":"disk", ...}
{"type":"step","index":1,"step":{...}}                               ->  ...
                    at the end:
{"type":"shutdown"}         (no reply; the process is killed after 500 ms)
```

`reset` must discard everything of the previous case: the document, both undo histories, the simulated file, pending questions.

**One process per run.** The runner restarts the driver only after a failure that leaves its state unknown (see Errors).

## Messages

### `hello`

Request: `{"type":"hello","protocol":"mdedit-driver/1"}`
Reply: `{"type":"hello","protocol":"mdedit-driver/1","name":"<driver name>","version":"<free text>"}`. A different `protocol` value stops the run of that driver (every case fails).

### `open`

Request, an existing file:

```json
{"type":"open","input":{"kind":"file","file_name":"doc.md","base64":"IyBOb3Rlcw0K"},"system_ansi":"windows-1252"}
```

Request, a new untitled document (`{"new": true}` in the case):

```json
{"type":"open","input":{"kind":"new"},"system_ansi":"windows-1252"}
```

- `base64` holds the file's exact bytes (BOM included). The driver treats them as the file on disk at a path whose name is `file_name` (`.md`, `.markdown` or `.txt`, B21). Whether it writes a real temporary file is up to the driver.
- `system_ansi` is the system code page the driver must simulate, as a WHATWG label (contract §4); `utf-8` means code page 65001.

Reply:

```json
{"type":"opened","ok":true,
 "detected":{"encoding":"windows-1252","bom":false,"eol":"CRLF","mixed_eol":false,"lossy":false,"view":"formatted"},
 "blocks":["heading:1","paragraph","list:bullet"]}
```

- `detected`: the open result (contract §6 `detected`): `encoding` (a WHATWG label; any label of the same encoding counts, e.g. `UTF-16LE` or `utf-16le`), `bom`, `eol` (dominant: `LF`, `CRLF`, `CR`), `mixed_eol`, `lossy`, `view` (`formatted` or `raw`). For a new document the fields describe the new document.
- `blocks`: the top-level outline in the vocabulary of contract §6 (`front_matter`, `heading:N`, `paragraph`, `quote`, `alert:<type>`, `list:bullet`, `list:ordered`, `list:task`, `code[:language]`, `math`, `diagram`, `html`, `table`, `hr`, `link_definitions`, `footnote_definition`).
- Failure: `{"type":"opened","ok":false,"error":"<message>"}`. Every check of the case then fails with that message.

### `step`

Request:

```json
{"type":"step","index":0,"step":{"op":"replace","select":"brown","with":"red"}}
```

`step` is the case's step object **verbatim** (contract §5, all ops of v1.2: formatted-view, raw-view and session steps, including `save`, `save_as`, `answer`, `undo`, `switch_view`, `reopen_with_encoding`). The driver interprets it. `index` is the 0-based position in the case's `steps`.

Reply:

```json
{"type":"step_result","index":0,"ok":true,"save":null,"fidelity_warnings":[]}
```

A step that produces a save result (`save`, `save_as`, an `answer` with `utf8` or `overwrite`), and any step that writes the file, carries `save`:

```json
{"type":"step_result","index":3,"ok":true,
 "save":{"status":"saved","written":"<base64 of the complete file bytes>","encoding":"utf-16le","bom":true},
 "fidelity_warnings":["heading level 3 cannot hold a line break"]}
```

```json
{"type":"step_result","index":1,"ok":true,
 "save":{"status":"needs-encoding-choice","chars":["→","Ω"],"written":null}}
```

| Field | Meaning |
|---|---|
| `save.status` | `saved`, `needs-encoding-choice` or `needs-lossy-confirm` (contract §6 `status`). |
| `save.chars` | For `needs-encoding-choice`: the unrepresentable characters, one-character strings, in order of first occurrence. |
| `save.written` | The **complete** bytes this step wrote to the file (BOM included), base64; `null` when nothing was written. |
| `save.encoding`, `save.bom` | The encoding (WHATWG label) and BOM of the written file as the implementation sees them. Required whenever `written` is not null. |
| `fidelity_warnings` | Fidelity warnings (B6) raised by this step, as strings. May appear on any step. |

Failure: `{"type":"step_result","index":0,"ok":false,"error":"<message>"}` (for example an op the implementation does not support yet, or a reference that matches nothing). The case stops there: later steps are not sent, checks on later states fail with the message, checks on earlier saves are still evaluated.

### `read_disk`

Request: `{"type":"read_disk"}`, sent right after the step that a `file_unchanged` check names (or after the last step, or right after `open` when the case has no steps).
Reply: `{"type":"disk","exists":true,"base64":"<bytes of the file at the document's path now>"}`, or `{"type":"disk","exists":false}` when no file exists there (a new document that was never saved).

### `reset`, `shutdown`

`{"type":"reset"}` → `{"type":"reset_ok"}`. `{"type":"shutdown"}` has no reply; the driver exits.

## Errors and time limits

| Event | Effect |
|---|---|
| `ok: false` | The case fails at that point (a clean failure); the session continues with `reset`. |
| Reply that is not JSON, has the wrong `type` or `index`, or malformed fields | Protocol error: the case fails, the process is killed and a new one is started for the next case. |
| The process exits or closes stdout | Crash: the case fails with the exit status, a new process is started for the next case. |
| No reply before the case's deadline | Timeout: the case fails, the process is killed, a new one is started. |

The deadline is per case (`--timeout-ms`, default 30,000 ms) and covers `reset`, `open`, every step and every `read_disk`. The first `hello` of a process has its own limit (`--startup-timeout-ms`, default 60,000 ms).

## What the runner computes itself

The driver reports bytes and facts; the runner draws every conclusion of contract §6 itself and trusts the driver's report only where the bytes cannot tell:

- **Decoding.** Content checks (`bytes` with `text`, `contains`, `not_contains`, `matches`, `equivalent_to`, `line_endings`, the output side of `unchanged_except`) decode the written bytes in the encoding the contract prescribes for that save: the case's own `output_encoding` check if it has one, else B9: the original encoding and BOM (detected by the runner's reference B9 with the case's `system_ansi`), Save As `E`, `answer: utf8` → UTF-8 without BOM, a new document → UTF-8 without BOM, `reopen_with_encoding E` → `E`. A BOM is removed before decoding. `bytes` with `text` encodes the text the same way and adds that BOM.
- **`output_encoding`.** The BOM is read from the bytes. The encoding is the BOM's when there is one, otherwise the driver's `save.encoding` (and, if the driver gave none, B9 detection of the written bytes). A report that contradicts the bytes is noted in the report.
- **`file_unchanged`.** Passes only when the driver's `read_disk` answer holds the input bytes (or `exists: false` for a new document) **and** no `written` reported up to that step replaced them (the runner keeps its own ledger of the writes the driver reported).
- **`fidelity_warning`.** True when the save step, or any step since the previous save, reported a warning.
- **`detected`, `blocks`, `status`.** Taken from the replies, compared exactly as the contract says (encodings compared as encodings, not as label strings).

## A minimal driver

`mdedit/drivers/stub/` answers every `open` and `step` with `ok: false, "not implemented"`; it is the smallest correct driver and a template. In TypeScript:

```ts
import * as readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (m: unknown) => process.stdout.write(JSON.stringify(m) + "\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  switch (m.type) {
    case "hello": return send({ type: "hello", protocol: "mdedit-driver/1", name: "my-driver", version: "0" });
    case "reset": return send({ type: "reset_ok" });
    case "open": return send({ type: "opened", ok: false, error: "not implemented" });
    case "step": return send({ type: "step_result", index: m.index, ok: false, error: "not implemented" });
    case "read_disk": return send({ type: "disk", exists: false });
    case "shutdown": return process.exit(0);
  }
});
```
