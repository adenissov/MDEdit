// V-10 (v0.12, CR-009): the raw view's language from the file name and the first line.
import { describe, expect, it } from "vitest";
import { FIRST_LINE_LIMIT, firstLine, languageOfFile } from "./cm/filelang";
import type { FileLanguage } from "./cm/filelang";
import en from "./strings/en.json";

const EXTENSIONS: [string, FileLanguage][] = [
  ["md", "markdown"],
  ["markdown", "markdown"],
  ["json", "json"],
  ["yaml", "yaml"],
  ["yml", "yaml"],
  ["sql", "sql"],
  ["js", "javascript"],
  ["mjs", "javascript"],
  ["cjs", "javascript"],
  ["xml", "xml"],
  ["xsd", "xml"],
  ["xsl", "xml"],
  ["xslt", "xml"],
  ["svg", "xml"],
  ["py", "python"],
  ["pyw", "python"],
  ["rs", "rust"],
];

describe("the raw view's language (V-10)", () => {
  it("is taken from every extension of V-10, in lower, upper and mixed case", () => {
    for (const [ext, lang] of EXTENSIONS) {
      expect(languageOfFile(`notes.${ext}`, "plain text")).toBe(lang);
      expect(languageOfFile(`NOTES.${ext.toUpperCase()}`, "plain text")).toBe(lang);
      const mixed = ext.charAt(0).toUpperCase() + ext.slice(1);
      expect(languageOfFile(`Notes.${mixed}`, "")).toBe(lang);
    }
  });

  it("uses the last extension of the name, and only the name (not the folder)", () => {
    expect(languageOfFile("data.backup.json", "")).toBe("json");
    expect(languageOfFile("notes.json.md", "")).toBe("markdown");
    expect(languageOfFile("C:\\work.py\\notes", "")).toBe("markdown");
    expect(languageOfFile("C:\\folder.sql\\query.rs", "")).toBe("rust");
    expect(languageOfFile("D:/made-up/folder.xml/config.yml", "")).toBe("yaml");
  });

  it("is Markdown for another extension or none, without a sign in the first line", () => {
    for (const name of ["notes.txt", "README", "Makefile", "page.html", "style.css", "notes.", "archive.tar.gz", "script.ts", "main.c"]) expect(languageOfFile(name, "Some plain text.\nMore.")).toBe("markdown");
    expect(languageOfFile("notes.txt", "")).toBe("markdown");
  });

  it("a .txt file is Markdown unless its first line names the language", () => {
    expect(languageOfFile("notes.txt", "# A heading\n\nText.")).toBe("markdown");
    expect(languageOfFile("notes.txt", "#!/usr/bin/env python3\nprint(1)")).toBe("python");
    expect(languageOfFile("notes.txt", '<?xml version="1.0"?>\n<a/>')).toBe("xml");
  });

  it("an untitled document is Markdown, whatever its first line", () => {
    expect(languageOfFile(null, "#!/usr/bin/env python3\n")).toBe("markdown");
    expect(languageOfFile(undefined, '<?xml version="1.0"?>')).toBe("markdown");
    expect(languageOfFile(null, "")).toBe("markdown");
  });

  it("no extension: a #! line naming python", () => {
    for (const line of ["#!/usr/bin/python", "#!/usr/bin/python3", "#!/usr/bin/python3.12", "#!/usr/bin/env python", "#!/usr/bin/env python3", "#! /usr/bin/env python3", "#!/usr/local/bin/python3 -u", "#!/usr/bin/env -S python3 -u", "#!/usr/bin/env PYTHONPATH=. python3", "#!python", "#!C:\\Python312\\python.exe", "#!/usr/bin/python\r"]) {
      expect(languageOfFile("tool", `${line}\nprint("made-up")\n`), line).toBe("python");
    }
  });

  it("no extension: a #! line naming node", () => {
    for (const line of ["#!/usr/bin/node", "#!/usr/bin/env node", "#!/usr/bin/env nodejs", "#!/usr/bin/env -S node --no-warnings", "#!/usr/local/bin/node"]) {
      expect(languageOfFile("tool", `${line}\nconsole.log(1);\n`), line).toBe("javascript");
    }
  });

  it("a #! line naming something else is not taken", () => {
    for (const line of ["#!/bin/sh", "#!/bin/bash", "#!/usr/bin/env bash", "#!/usr/bin/env ruby", "#!/usr/bin/perl", "#!/usr/bin/env pythonista", "#!/usr/bin/env nodemon", "#!/opt/python/bin/ruby", "#!/opt/node/bin/deno", "#!/usr/bin/env", "#!", "#!/usr/bin/env -S", "# !/usr/bin/python", " #!/usr/bin/python", "#!/usr/bin/env bash python", "Text #!/usr/bin/python"]) {
      expect(languageOfFile("tool", `${line}\n`), line).toBe("markdown");
    }
  });

  it("the sign is looked for only in the first line", () => {
    expect(languageOfFile("tool", "Plain first line.\n#!/usr/bin/python\n")).toBe("markdown");
    expect(languageOfFile("tool", '\n<?xml version="1.0"?>\n')).toBe("markdown");
  });

  it("no extension: an <?xml declaration, also after a byte order mark", () => {
    expect(languageOfFile("data", '<?xml version="1.0" encoding="UTF-8"?>\n<a/>')).toBe("xml");
    expect(languageOfFile("data", "<?xml version='1.0'?>")).toBe("xml");
    expect(languageOfFile("data", "<?xml?>")).toBe("xml");
    expect(languageOfFile("data", '\uFEFF<?xml version="1.0"?>\n<a/>')).toBe("xml");
    expect(languageOfFile("data", "\uFEFF#!/usr/bin/env node\n")).toBe("javascript");
    // Not a declaration.
    for (const head of ["<?xml-stylesheet href='a.xsl'?>", " <?xml version='1.0'?>", "<?XML version='1.0'?>", "<note>made-up</note>", "<?php echo 1; ?>", "<?xmlfoo?>"]) expect(languageOfFile("data", head), head).toBe("markdown");
  });

  it("the extension wins over the first line", () => {
    expect(languageOfFile("notes.md", "#!/usr/bin/env python3\n")).toBe("markdown");
    expect(languageOfFile("data.json", '<?xml version="1.0"?>')).toBe("json");
    expect(languageOfFile("page.svg", "#!/usr/bin/env node")).toBe("xml");
  });

  it("follows the current name: after Save As with another extension the language changes", () => {
    const text = "# made-up\nx = 1\n";
    expect(languageOfFile("notes.md", text)).toBe("markdown");
    expect(languageOfFile("notes.py", text)).toBe("python");
    expect(languageOfFile("notes.yaml", text)).toBe("yaml");
    expect(languageOfFile("notes.txt", text)).toBe("markdown");
  });

  it("reads only the first line, up to a length limit", () => {
    expect(firstLine("abc\ndef")).toBe("abc");
    expect(firstLine("abc\r\ndef")).toBe("abc");
    expect(firstLine("\uFEFFabc")).toBe("abc");
    expect(firstLine("x".repeat(10_000)).length).toBe(FIRST_LINE_LIMIT);
    expect(FIRST_LINE_LIMIT).toBeLessThanOrEqual(1024);
    // A python name past the limit is not seen.
    expect(languageOfFile("tool", `#!/usr/bin/env ${"-".repeat(FIRST_LINE_LIMIT)} python3`)).toBe("markdown");
  });

  it("every language has a status-bar name (TC-7)", () => {
    for (const lang of new Set(EXTENSIONS.map(([, l]) => l))) expect(Object.keys(en)).toContain(`language.${lang}`);
  });
});
