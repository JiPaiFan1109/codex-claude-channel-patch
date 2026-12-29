// Maintainer checks only. Neither the installer nor an installed plugin reads the other checkout.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url);
const root = dirname(dirname(script));
const text = file => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const manifest = folder => JSON.parse(text(join(folder, ".claude-plugin/plugin.json")));

export function checkRelease(publicRoot, localRoot) {
  const plugin = join(publicRoot, "plugin/codex-review");
  const { name, version } = manifest(plugin);
  if (name !== "codex-review" || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) throw Error("公开版扩展名或版本号无效");
  const match = (folder, file, pattern) => {
    if (pattern.exec(text(join(folder, file)))?.[1] !== version) throw Error(file + " 与公开版 " + version + " 版本号不一致");
  };
  match(plugin, "scripts/update-state.mjs", /^export const VERSION = "([^"]+)";/m);
  match(publicRoot, "check-channel.ps1", /Key = \$Opener; Version = '([^']+)'/);
  match(publicRoot, "CHANGELOG.md", /^## (\S+)/m);
  match(publicRoot, "RESTORE.md", /Claude 复核扩展 ([\d.]+)，/);
  match(publicRoot, "RESTORE.md", / -Update -To ([\d.]+)$/m);
  match(publicRoot, "README.md", /clone --quiet --branch v([\d.]+) /);
  if (localRoot !== undefined) {
    if (!isAbsolute(localRoot)) throw Error("请写明自用版项目的完整路径");
    const other = join(localRoot, "codex-review");
    const local = manifest(other);
    if (local.name !== name || local.version !== version) throw Error("自用版 " + local.version + " 与公开版 " + version + " 不一致");
    match(other, "hooks/open-review.js", /^const VERSION = "([^"]+)";/m);
    match(other, "README.md", /^# codex-review (\S+)/m);
    // Only shared files belong here. The two packages have different installers and update policies.
    for (const [a, b] of [
      ["plugin/codex-review/hooks/resend.mjs", "codex-review/hooks/resend.mjs"],
      ["plugin/codex-review/hooks/hooks.json", "codex-review/hooks/hooks.json"],
      ["section/companion-section.mjs", "deploy/companion-section.mjs"],
    ]) {
      if (text(join(publicRoot, a)) !== text(join(localRoot, b))) throw Error(a + " 没有同步到两版");
    }
  }
  return "v" + version;
}

export function pairedProject(publicRoot, required = false) {
  const file = join(publicRoot, "work/paired-project.txt");
  if (!existsSync(file) && !required) return undefined;
  if (!existsSync(file)) throw Error("缺少 work/paired-project.txt，请写入自用版项目的完整路径");
  return text(file).trim();
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(script)) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 1 || args[0] !== "--paired")) throw Error("用法 node tests/release.mjs [--paired]");
    console.log(checkRelease(root, pairedProject(root, args.length === 1)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
