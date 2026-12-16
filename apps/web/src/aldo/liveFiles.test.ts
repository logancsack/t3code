// @effect-diagnostics nodeBuiltinImport:off - reads real source files on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

// A file here that nothing reaches is a second copy of a screen that looks live: agents edit
// it, and the user never sees the change (AldoFinished.tsx stayed this way for weeks). Delete
// it with its test, or import it.
const SRC = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

const everything = NodeFS.readdirSync(SRC, { recursive: true }).map(String);
const files = everything.filter(
  (file) =>
    /\.(tsx?|css)$/.test(file) &&
    !/\.(test|browser\.test|dom\.test)\.tsx?$|\.test-fixtures\.ts$/.test(file),
);
const exists = new Set(files);

const specifiers = (file: string) =>
  [
    ...NodeFS.readFileSync(NodePath.join(SRC, file), "utf8").matchAll(
      /["'](\.{1,2}\/[^"'\n]+|~\/[^"'\n]+)["']/g,
    ),
  ].map((m) => m[1]!);

function resolve(from: string, specifier: string): string | undefined {
  const base = specifier.startsWith("~/")
    ? specifier.slice(2)
    : NodePath.posix.join(NodePath.posix.dirname(from), specifier);
  return EXTENSIONS.map((ext) => `${base.replace(/\?.*$/, "")}${ext}`).find((path) =>
    exists.has(path),
  );
}

// Everything outside aldo/ is a root, as are the files Vite's Aldo plugins name in vite.config.ts
// and the stand-ins the deferred-modules plugin swaps in.
const ROOTS_IN_ALDO =
  /^aldo\/(bootstrap\.ts|bootError\.ts|historyPreload\.ts|gtEnglish\.tsx|fonts\.css|deferred\/)/;

it("every Aldo source file is reached from the app", () => {
  const reached = new Set(
    files.filter((file) => !file.startsWith("aldo/") || ROOTS_IN_ALDO.test(file)),
  );
  const queue = [...reached];
  for (let file = queue.pop(); file; file = queue.pop()) {
    for (const specifier of specifiers(file)) {
      const target = resolve(file, specifier);
      if (target && !reached.has(target)) {
        reached.add(target);
        queue.push(target);
      }
    }
  }
  expect(
    files.filter(
      (file) => file.startsWith("aldo/") && !reached.has(file) && !file.endsWith(".d.ts"),
    ),
  ).toEqual([]);
});

it("README.md names only files that exist", () => {
  const readme = NodeFS.readFileSync(NodePath.join(SRC, "aldo/README.md"), "utf8");
  const named = [...readme.matchAll(/`([\w./-]+\.tsx?)`/g)].map((m) => m[1]!);
  const missing = named.filter(
    (name) =>
      !everything.some((file) => file === name || file.endsWith(`/${name}`)) &&
      !NodeFS.existsSync(NodePath.join(SRC, "..", name)),
  );
  expect(missing).toEqual([]);
});
