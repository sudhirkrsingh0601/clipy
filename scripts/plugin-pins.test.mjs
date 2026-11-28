#!/usr/bin/env node
/**
 * Every package a plugin runs through npx is pinned to an exact version, and
 * all plugins pin the same @clipy/cli. The Claude plugin directory refuses
 * unpinned npx packages, and a skill pinned to an older CLI than the Record
 * button would behave differently in the same session.
 *
 * The minimum CLI version the Record button needs (MIN_VERSION in
 * register.tsx) must match the "or later" wording in the docs, and no skill
 * may offer a feature that needs a CLI newer than the pinned npx fallback
 * without saying that the fallback lacks it.
 *
 * When a new @clipy/cli is released, bump every pin in plugins/ together.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pluginsDir = join(root, "plugins");

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules") return [];
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** Compares "1.2.3" style versions as numbers, so 0.9.0 sorts below 0.21.0. */
function compareVersions(a, b) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] - y[i];
  }
  return 0;
}

const files = walk(pluginsDir).filter((f) => /\.(md|tsx?|json|mjs|js)$/.test(f));
const versions = new Map();
const problems = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  const rel = relative(root, file);
  for (const m of text.matchAll(/npx(?:'|")?\s*,?\s*(?:'|")?(?:-y(?:'|")?\s*,?\s*(?:'|")?)?(@?[a-z0-9@/._-]+)/gi)) {
    const spec = m[1];
    const at = spec.lastIndexOf("@");
    const version = at > 0 ? spec.slice(at + 1) : "";
    if (!/^\d+\.\d+\.\d+$/.test(version)) {
      problems.push(`${rel}: npx ${spec} is not pinned to an exact version`);
      continue;
    }
    const name = spec.slice(0, at);
    if (!versions.has(name)) versions.set(name, new Set());
    versions.get(name).add(`${version} (${rel})`);
  }
}

// The minimum CLI version the Record button needs, and every place the docs
// repeat it, must agree.
const registerFile = "plugins/clipy-record/hooks/register.tsx";
const minVersion = readFileSync(join(root, registerFile), "utf8").match(
  /MIN_VERSION\s*=\s*'(\d+\.\d+\.\d+)'/,
)?.[1];
if (!minVersion) {
  problems.push(`${registerFile}: could not find MIN_VERSION`);
} else {
  const minDocs = [
    ["plugins/clipy-record/README.md", /needs version\s+(\d+\.\d+\.\d+)\s+or later/],
    ["plugins/record/skills/record/SKILL.md", /when the version is\s+(\d+\.\d+\.\d+)\s+or later/],
  ];
  for (const [rel, pattern] of minDocs) {
    const found = readFileSync(join(root, rel), "utf8").match(pattern)?.[1];
    if (found !== minVersion) {
      problems.push(
        `${rel}: says ${found ?? "no version"} or later, but MIN_VERSION in ${registerFile} is ${minVersion}`,
      );
    }
  }
}

// A skill that mentions "CLI X.Y.Z or later" for a feature newer than the
// pinned npx fallback must say, on the same line, that the fallback lacks it.
const pinnedVersions = [...new Set([...(versions.get("@clipy/cli") ?? [])].map((v) => v.split(" ")[0]))];
if (pinnedVersions.length > 0) {
  const lowestPin = pinnedVersions.sort(compareVersions)[0];
  for (const file of files) {
    const rel = relative(root, file);
    for (const line of readFileSync(file, "utf8").split("\n")) {
      for (const m of line.matchAll(/CLI (\d+\.\d+\.\d+) or later/g)) {
        if (compareVersions(m[1], lowestPin) > 0 && !/fallback/i.test(line)) {
          problems.push(
            `${rel}: mentions CLI ${m[1]} or later, but the npx fallback pins ${lowestPin}; say that the fallback lacks it`,
          );
        }
      }
    }
  }
}

assert.deepEqual(problems, [], problems.join("\n"));
const cli = [...(versions.get("@clipy/cli") ?? [])];
const distinct = new Set(cli.map((v) => v.split(" ")[0]));
assert.ok(cli.length > 0, "expected the plugins to run @clipy/cli through npx");
assert.equal(distinct.size, 1, `plugins pin different @clipy/cli versions:\n${cli.join("\n")}`);
console.log(`plugin pins: ok (@clipy/cli@${[...distinct][0]} in ${cli.length} places)`);