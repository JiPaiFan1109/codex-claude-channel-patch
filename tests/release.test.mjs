import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { VERSION } from "../plugin/codex-review/scripts/update-state.mjs";
import { checkRelease, pairedProject } from "./release.mjs";

const root = resolve(".");
test("a standalone checkout checks its own release and a paired one checks both", () => {
  assert.equal(checkRelease(root), "v" + VERSION);
  assert.equal(checkRelease(root, pairedProject(root)), "v" + VERSION);
});

test("paired releases catch stale versions and shared code, leaving private settings alone", () => {
  mkdirSync("work/tmp", { recursive: true });
  const local = mkdtempSync(resolve("work/tmp/pair-"));
  assert.equal(pairedProject(local), undefined);
  assert.throws(() => pairedProject(local, true), /paired-project/);
  const plugin = join(local, "codex-review");
  for (const dir of ["codex-review/.claude-plugin", "codex-review/hooks", "deploy"]) mkdirSync(join(local, dir), { recursive: true });
  const manifest = v => writeFileSync(join(plugin, ".claude-plugin/plugin.json"), JSON.stringify({ name: "codex-review", version: v, description: "private" }));
  const hook = v => writeFileSync(join(plugin, "hooks/open-review.js"), 'const VERSION = "' + v + '";\n');
  const previous = VERSION === "0.0.1" ? "0.0.0" : "0.0.1";
  manifest(previous);
  assert.throws(() => checkRelease(root, local), /自用版.*不一致/);
  manifest(VERSION);
  hook(previous);
  assert.throws(() => checkRelease(root, local), /open-review/);
  hook(VERSION);
  writeFileSync(join(plugin, "README.md"), "# codex-review " + VERSION);
  const resend = join(plugin, "hooks/resend.mjs");
  writeFileSync(resend, "stale");
  assert.throws(() => checkRelease(root, local), /resend/);
  for (const name of ["resend.mjs", "hooks.json"]) {
    const contents = readFileSync(join("plugin/codex-review/hooks", name), "utf8");
    writeFileSync(join(plugin, "hooks", name), contents.replace(/\r?\n/g, "\r\n"));
  }
  writeFileSync(join(local, "deploy/companion-section.mjs"), readFileSync("section/companion-section.mjs"));
  assert.equal(checkRelease(root, local), "v" + VERSION);
  assert.match(readFileSync(join(plugin, ".claude-plugin/plugin.json"), "utf8"), /private/);
});
