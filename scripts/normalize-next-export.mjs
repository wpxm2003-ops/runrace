import { constants, copyFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const out = fileURLToPath(new URL("../frontend/out/", import.meta.url));

// The Next.js client flattens segment keys into dotted filenames on every OS.
// The Windows exporter can leave backslash-separated parts as nested files.
let copied = 0;
for (const entry of readdirSync(out, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith(".txt")) continue;
  const source = path.join(entry.parentPath, entry.name);
  const parts = path.relative(out, source).split(path.sep);
  const segment = parts.findIndex((part) => part.startsWith("__next."));
  if (segment < 0 || segment === parts.length - 1) continue;

  const target = path.join(out, ...parts.slice(0, segment), parts.slice(segment).join("."));
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  copied += 1;
}
console.log(`normalize-next-export: emitted ${copied} flat segment files`);
