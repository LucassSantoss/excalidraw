import fs from "fs";
import os from "os";
import path from "path";

/**
 * macOS (and Windows) file systems don't tell upper and lower case apart, so
 * `notes/NoteLinks.tsx` next to `notes/noteLinks.ts` made the import
 * `"./NoteLinks"` open `noteLinks.ts` there and broke `yarn desktop:package`.
 * Linux (and so CI) never sees it, so this test looks for such pairs.
 */

const ROOT = path.resolve(__dirname, "../..");
const SOURCE_DIRS = ["excalidraw-app", "packages", "desktop/src", "scripts"];
const SKIPPED_DIRS = new Set(["node_modules", "build", "dist", "coverage"]);
// extensions an import may leave out (`import x from "./NoteLinks"`)
const MODULE_EXTENSIONS = [
  ".d.ts",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
];

/** the names an import or a path can use for this entry */
const namesOf = (entry: fs.Dirent) => {
  const names = [entry.name];
  if (entry.isFile()) {
    const extension = MODULE_EXTENSIONS.find((ext) => entry.name.endsWith(ext));
    if (extension) {
      names.push(entry.name.slice(0, -extension.length));
    }
  }
  return names;
};

/** pairs of entries in one folder whose names differ only in casing */
const findCasingCollisions = (dir: string): string[][] => {
  const collisions: string[][] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const byName = new Map<string, Map<string, string>>();

  for (const entry of entries) {
    for (const name of namesOf(entry)) {
      const key = name.toLowerCase();
      const spellings = byName.get(key) ?? new Map<string, string>();
      if (!spellings.has(name)) {
        spellings.set(name, entry.name);
      }
      byName.set(key, spellings);
    }
  }
  for (const spellings of byName.values()) {
    if (spellings.size > 1) {
      collisions.push(
        [...new Set(spellings.values())].map((name) =>
          path.relative(ROOT, path.join(dir, name)),
        ),
      );
    }
  }

  for (const entry of entries) {
    if (
      entry.isDirectory() &&
      !SKIPPED_DIRS.has(entry.name) &&
      !entry.name.startsWith(".")
    ) {
      collisions.push(...findCasingCollisions(path.join(dir, entry.name)));
    }
  }
  return collisions;
};

describe("file names", () => {
  it("finds names that differ only in casing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "casing-"));
    try {
      fs.writeFileSync(path.join(dir, "NoteLinks.tsx"), "");
      fs.writeFileSync(path.join(dir, "noteLinks.ts"), "");
      fs.writeFileSync(path.join(dir, "QRCode.tsx"), "");
      fs.writeFileSync(path.join(dir, "qrcode.chunk.ts"), "");
      fs.writeFileSync(path.join(dir, "Stats.scss"), "");
      fs.writeFileSync(path.join(dir, "stats.test.tsx"), "");

      expect(
        findCasingCollisions(dir).map((pair) =>
          pair.map((file) => path.basename(file)).sort(),
        ),
      ).toEqual([["NoteLinks.tsx", "noteLinks.ts"]]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("has no names that differ only in casing (they break the macOS build)", () => {
    const collisions = SOURCE_DIRS.map((dir) => path.join(ROOT, dir))
      .filter((dir) => fs.existsSync(dir))
      .flatMap((dir) => findCasingCollisions(dir));

    expect(collisions).toEqual([]);
  });
});
