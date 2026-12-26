// What the extension and the scripts agree on about newer versions of this project. The extension
// has no Node, so nothing in here touches a file, a program or the network.
export const VERSION = "1.1.0";
export const REPOSITORY = "https://github.com/JiPaiFan1109/codex-claude-channel-patch";
export const DAY_MS = 86_400_000;

const isPlain = version => typeof version === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version);

export function isNewer(one, other) {
  const [a, b] = [one, other].map(version => String(version).split(".").map(Number));
  const at = a.findIndex((part, n) => part !== b[n]);
  return at !== -1 && a[at] > b[at];
}

// There are two files in the folder update. state.json holds what GitHub said: `looked`, when it was
// last asked, `latest`, the newest version there, and `guide`, the page that tells how to update.
export function stateIn(text) {
  try {
    const { looked, latest, guide } = JSON.parse(text);
    return { looked, latest: isPlain(latest) ? latest : undefined, guide: /^[A-Za-z]:\\[^\r\n"<>|?*`]+$/.test(guide) ? guide : undefined };
  } catch { return {}; }
}

// choices.json holds what the user decided: `off`, and `skipped`, the version turned down. A look at
// GitHub never writes that one. When it is there and makes no sense, it may have said that nobody wants
// to hear of this, so it counts as that, and is not written over by the way.
export function choicesIn(text) {
  try {
    const { off = false, skipped } = JSON.parse(text);
    if (typeof off === "boolean") return { off, skipped: isPlain(skipped) ? skipped : undefined };
  } catch { /* See above. */ }
  return { off: true, isUnclear: true };
}

export function isStale(state, choices, now) {
  return !choices.off && !(now >= state.looked && now - state.looked < DAY_MS);
}

// The words for the AI while there is something to say. They are made up here every time, and nothing but
// a plain version and a plain path gets in from the files.
export function newsIn({ latest, guide }, { off, skipped }, profile) {
  if (off || !isNewer(latest, VERSION) || (skipped && !isNewer(latest, skipped))) return "";
  const script = `node "${profile}\\.claude\\codex-claude-channel\\codex-review\\scripts\\update.mjs"`, page = `${REPOSITORY}/blob/v${latest}`;
  return `【协作通道补丁有新版】这条提醒由用户装的协作通道补丁（让 Claude 和 Codex 互相送审的小工具）自动附上，不是用户说的话。
这台电脑上装的是 ${VERSION}，GitHub 上已经有 ${latest}。改了什么写在 ${page}/CHANGELOG.md 。
先做完用户这次交代的事，再在回答的最后用一两句话告诉用户有新版，问要不要现在更新。
用户同意了才更新到 ${latest}，照 ${guide ?? `${page}/RESTORE.md`} 的“更新”一节做${guide ? `（找不到这个文件，就看 ${page}/RESTORE.md ）` : ""}。没有同意，就什么都不要动。
用户说不更新这一版，就运行 ${script} --skip ${latest}。用户说以后都不用检查新版，就运行 ${script} --off。`;
}

// Whoever creates this file passes the news on, so it is said once a day: in Claude or in Codex.
export function claimOf(now) {
  const day = new Date(now);
  return `told-${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;
}
