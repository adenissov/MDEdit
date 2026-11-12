// Command registry (ARCHITECTURE §6.6, §11). Skeleton only.

/** Window title: file name and a dirty marker, or "Untitled". */
export function appTitle(fileName: string | null, dirty = false): string {
  return `${dirty ? "*" : ""}${fileName ?? "Untitled"} - MDEdit`;
}
