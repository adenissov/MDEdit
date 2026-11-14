// Where the end-to-end tests find the application.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const EXE = process.env.MDEDIT_E2E_EXE ?? join(ROOT, "target", "e2e", "release", "mdedit.exe");
