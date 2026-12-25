// What the extension and the scripts agree on about newer versions of this project. The extension
// has no Node, so nothing in here touches a file, a program or the network.
export const VERSION = "1.1.0";
export const DAY_MS = 86_400_000;

// `state` is what update.mjs keeps in update/state.json: when GitHub was last asked, and the words
// for the AI while there is something to say.
export function isStale(state, now) {
  return state.off !== true && !(now >= state.looked && now - state.looked < DAY_MS);
}

// Words written by another version are from before an update.
export function newsIn(state) {
  return state.from === VERSION && typeof state.text === "string" ? state.text : "";
}

// Whoever creates this file passes the news on, so it is said once a day: in Claude or in Codex.
export function claimOf(now) {
  const day = new Date(now);
  return `told-${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;
}
