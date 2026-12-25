// Local adaptation for openai/codex-plugin-cc 1.0.6, 2026-12-23.
// Called only by startThread, never by resume, import, or a normal Codex chat.
// The app-server section UUID differs from the desktop sidebar's display UUID.
export async function fileNewCompanionTask(client, thread, options, budgetMs = 2500) {
  const name = "协作复核";
  if (options.ephemeral !== false || thread.ephemeral !== false ||
      thread.originator !== "Claude Code" || thread.section !== null ||
      thread.parentThreadId || thread.attachedToThreadId || thread.forkedFromId ||
      !thread.id || !/^Codex Companion Task(?:: |$)/.test(options.threadName ?? "")) return "skipped";

  let expired = false, timer;
  const timeLimit = new Promise(resolve => {
    timer = setTimeout(() => { expired = true; resolve("timeout"); }, budgetMs);
  });
  const send = (method, params) => {
    if (expired) throw new Error("section request expired");
    return client.request(method, params);
  };
  async function place() {
    // Only an unambiguous section. A removed/renamed section is a user choice.
    // Never create duplicate sections or select by partial name.
    const matches = [];
    const seen = new Set();
    let cursor = null;
    do {
      if (seen.has(cursor) || seen.size === 10) return "ambiguous";
      seen.add(cursor);
      const page = await send("threadSection/list", { cursor, limit: 100 });
      matches.push(...page.data.filter(s => s?.name === name && s.id));
      cursor = page.nextCursor;
    } while (cursor);
    if (matches.length !== 1) return matches.length ? "ambiguous" : "missing";
    const sectionId = matches[0].id;
    // All accounts on this computer share the section, and the sidebar shows the tasks of
    // every one of them. So the first row counts, also when it belongs to another account.
    const rows = await send("thread/list", {
      sectionId, limit: 1, sortKey: "section_position", sortDirection: "asc",
      archived: false, modelProviders: [], sourceKinds: [], useStateDbOnly: true
    });
    const beforeThreadId = rows.data[0]?.id;
    const threadId = thread.id;
    if (beforeThreadId === threadId) return "present";
    await send("thread/section/move", { threadId, sectionId, ...(beforeThreadId && {beforeThreadId}) });
    const read = await send("thread/read", { threadId, includeTurns: false });
    return read.thread?.id === threadId && read.thread?.section?.id === sectionId ? "filed" : "unverified";
  }
  // Sidebar maintenance must not make the plugin retry, fall back to another
  // transport or re-run a review. No request is retried on a lost receipt.
  try { return await Promise.race([place(), timeLimit]); }
  catch { return "unavailable"; }
  finally { clearTimeout(timer); }
}