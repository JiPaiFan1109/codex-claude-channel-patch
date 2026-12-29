// A conversation here can finish while Codex is closed. The bridge then answers that nothing
// was sent, and keeps nothing. This module keeps the message in a file and sends it to the
// same Codex chat once Codex is open again. Every running desktop conversation looks after
// the files; the one that wrote a message goes first, so that Codex sees the usual sender.
//
// A file says waiting until its message is sent, refused, of unknown outcome or too old. The
// conversation that wrote it then hears so, and the file goes.
export const SEND = "mcp__plugin_multi-agent-bridge_multi-agent-bridge__send";
const TICK_MS = 3_000;
const SETTLE_MS = 15_000; // Codex registers its bridge while its window is still starting up
const YIELD_MS = 15_000; // another conversation steps in when the one that wrote it is not running
const RETRY_MS = [15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000];
const MAX_REFUSALS = 5;
const LOST_MS = 300_000; // whoever began sending this long ago is gone
const DAY_MS = 86_400_000;
const EXPIRE_DAYS = 7;
const CLEAN_DAYS = 30;
const MAX_BYTES = 65_536; // the bridge's limit for one message
// Codex was closed, starting up or busy. Any other refusal needs a person or another message.
const WAITS = new Set(["route_unavailable", "route_unverified", "desktop_listing_failed", "deadline", "server_busy", "state_busy", "target_busy", "caller_unverified", "target_unverified"]);

const two = n => String(n).padStart(2, "0");
const timeOf = at => {
  const day = new Date(at);
  return `${day.getMonth() + 1} 月 ${day.getDate()} 日 ${two(day.getHours())}:${two(day.getMinutes())}`;
};
const timesOf = items => items.map(item => timeOf(item.at)).join("、");
const claimOf = path => path.replace(/json$/, "sending");

function bytesOf(text) {
  let count = 0;
  for (const letter of text) {
    const code = letter.codePointAt(0);
    count += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return count;
}

// The bridge ends every answer with its outcome as JSON, a success being JSON as a whole.
function outcomeOf(answer) {
  if (answer.deny !== undefined) return { delivered: false, reason: "denied" };
  const text = String(answer.text ?? "");
  for (const part of [text, text.slice(text.lastIndexOf("\n{") + 1)]) {
    try {
      const { outcome } = JSON.parse(part);
      if (outcome) return outcome;
    } catch { /* This part is prose. */ }
  }
  return { delivered: "unknown" };
}

// Repeating a message_id with other text is refused, so the text depends on the record alone.
function textFor({ items, session }, isMine) {
  const build = (kept, left) => {
    const isOne = kept.length === 1;
    const head = [
      `自动补发：${isOne ? "这条" : `下面 ${kept.length} 条`}写于 ${timesOf(kept)}，当时没能送到 Codex。`,
      !isOne && "几条说法不同时，以最后一条为准。",
      left && `更早的 ${left} 条太长，没有放进来，请到原来的 Claude 对话里看。`,
      "里面有提交号时请先核对，代码在那之后改过的话，这个结论就不再有效。",
      !isMine && `原来的 Claude 对话现在没有打开，这条由另一个对话代发。要回复时请发给原来的对话 ${session}，不要发给代发的对话。`,
    ].filter(Boolean).join("");
    const body = isOne ? kept[0].text : kept.map((item, n) => `【第 ${n + 1} 条，${timeOf(item.at)}】\n${item.text}`).join("\n\n");
    return `（${head}）\n\n${body}`;
  };
  for (let left = 0; left < items.length; left++) {
    const text = build(items.slice(left), left);
    if (bytesOf(text) <= MAX_BYTES) return { message: text, omitted: left };
  }
  return { message: items.at(-1).text, omitted: items.length - 1 };
}

// Only the owning conversation sees the result in its next prompt. Keep the file
// until then: an idle session's append buffer goes away when the app closes.
const validId = id => typeof id === "string" && /^[a-z0-9_-]{1,80}$/i.test(id);
const fileOf = (session, target) => `${session}.${target}.json`;
const validName = /^[a-z0-9_-]{1,80}\.[a-z0-9_-]{1,80}\.(json|sending)$/i;
const states = new Set(["waiting", "sent", "unsure", "refused", "expired", "superseded", "paused"]);
const hasItems = items => Array.isArray(items) && items.length > 0 && items.every(item =>
  typeof item.text === "string" && item.text.length && Number.isFinite(item.at));
const allItems = r => [...r.items, ...(r.later ?? [])];
const hasText = (r, text) => allItems(r).some(item => item.text === text);
const historyOf = r => !r ? [] : r.state === "waiting" ? r.history ?? [] : [...(r.history ?? []), withoutHistory(r)];
function withoutHistory({ history, ...record }) { return record; }

// An unreadable timestamp is not evidence that Codex started.
async function stampOf($, state) {
  try { return (await $.fs.stat(`${state.bridge}/codex-host.json`)).mtimeMs; } catch { return undefined; }
}

async function load($, path, listed = false) {
  if (!listed && !await $.fs.exists(path)) return { version: 0 };
  const { version, mtimeMs, isLink } = await $.fs.stat(path);
  if (isLink) throw new Error("Unexpected link in outbox");
  const raw = await $.fs.read(path);
  try {
    const r = JSON.parse(raw);
    if (states.has(r.state) && validId(r.session) && validId(r.target_id) && validId(r.message_id) &&
        path.endsWith("/" + fileOf(r.session, r.target_id)) && [undefined, "desktop", "auto"].includes(r.transport) &&
        hasItems(r.items) && (!r.later || hasItems(r.later)) &&
        (!r.history || (Array.isArray(r.history) && r.history.every(h => states.has(h.state) && h.state !== "waiting" && hasItems(h.items)))) &&
        (r.state !== "waiting" || (Number.isFinite(r.next) && Number.isInteger(r.tries) && r.tries >= 0)))
      return { version, mtimeMs, record: r };
  } catch { /* A reader can meet a file half written. */ }
  return { version, mtimeMs, raw };
}

async function save($, path, version, record) {
  return (await $.fs.write(path, JSON.stringify(record), { ifVersion: version })).isSet;
}

async function again($, times, step) {
  for (let i = 0; i < times; i++) {
    try {
      const result = await step(i);
      if (result !== undefined) return result;
    } catch { /* A file can be busy for a moment. */ }
    await $.clock.sleep(200);
  }
}

async function take($, claim, mark) {
  try { return (await $.fs.write(claim, mark, { ifVersion: 0 })).isSet; } catch { return false; }
}

async function drop($, claim, mark) {
  await again($, 4, async () => {
    if (!await $.fs.exists(claim)) return true;
    const { version } = await $.fs.stat(claim);
    return await $.fs.read(claim) !== mark || (await $.fs.remove(claim, { ifVersion: version })).isDeleted || undefined;
  });
}

async function show($, text) {
  const sent = (await $.ui.notify(text, { title: "Claude 与 Codex 协作" }).catch(() => undefined))?.isSent;
  if (!sent) $.ui.toast(text, { timeoutMs: 10_000 });
}

// Keep a damaged copy out of the queue. Do not overwrite it or clean it up as a receipt.
async function isolate($, path, found) {
  const copy = `${path}.${crypto.randomUUID()}.damaged`;
  if (!(await $.fs.write(copy, found.raw, { ifVersion: 0 })).isSet) return;
  if (!(await $.fs.remove(path, { ifVersion: found.version })).isDeleted) {
    const { version } = await $.fs.stat(copy);
    await $.fs.remove(copy, { ifVersion: version });
    return;
  }
  const note = `有一份待补发记录损坏，无法确认是否送到。请核对原聊天。损坏的副本保留在 ${copy}`;
  await show($, note);
  return note;
}

function waiting({ session, target_id, transport }, items, host, now, history = []) {
  return { state: "waiting", session, target_id, ...(transport && { transport }),
    message_id: crypto.randomUUID(), items, host: host ?? 0, tries: 0, refusals: 0,
    next: now + RETRY_MS[0], ...(history.length && { history }) };
}

const tooLong = "这条超过桥接的 65,536 字节上限，不能自动补发。请缩短内容后再发。";
const notKept = "没有存下这条内容，无法自动补发。请告诉用户并检查本机的待发文件夹。";

// A different message that arrives while the bridge is busy belongs to the
// next batch. Never change the text or id of an attempt that may have arrived.
async function keep($, path, found, event, info, inFlight) {
  const { version, record } = found, { written, host, session, now } = info;
  if (bytesOf(event.message) > MAX_BYTES) return tooLong;
  const current = record?.state === "waiting" ? record : undefined;
  const earlier = current ? allItems(current) : [];
  const extra = current && hasText(current, event.message) ? [] : [{ at: written, text: event.message }];
  const items = [...earlier, ...extra].sort((a, b) => a.at - b.at);
  const next = inFlight && current
    ? { ...current, later: [...(current.later ?? []), ...extra] }
    : waiting({ ...event, session }, items, host, now, historyOf(record));
  if (extra.length && !await save($, path, version, next)) return;
  return (inFlight ? "之前的内容正在补发。这条已经存下，会接着自动补发" :
    "Codex 现在没有打开，或者还没准备好，这条没有送到。它已经存下，Codex 打开后会自动补发到同一个聊天") +
    `${items.length > 1 ? `（共 ${items.length} 段）` : ""}，所以不要重发，也不用请用户回来点重发。` +
    "请告诉用户，打开 Codex 后通常约一分钟送到。停在空白页时点开任意一个聊天，Claude 的 Code 页要有一个对话开着。" +
    `用户说不用补发时，先核对这个待发文件再取消：${path}`;
}

function wordsFor({ state, items, reason, ended: at, omitted = 0 }) {
  const written = timesOf(items.slice(omitted)), ended = timeOf(at);
  const omittedNote = omitted ? `最早的 ${omitted} 段（${timesOf(items.slice(0, omitted))}）太长，没有发出，请缩短后单独发。` : "";
  const check = "请先核对原来的 Codex 聊天。找不到时先恢复它，或请用户指定新的聊天。";
  const [note, line] = {
    sent: [`之前没送到 Codex 的内容（写于 ${written}）已在 ${ended} 自动补发到原来的 Codex 聊天，不用再发。`,
      `${written} 没送到的内容，已自动补发给 Codex。`],
    unsure: [`写于 ${written} 的内容在 ${ended} 补发时没有得到确认，可能到了，也可能没到。不会再自动发。${check}`,
      `${written} 的内容不确定到了没有，已停止自动补发。${check}`],
    refused: [`写于 ${written} 的内容未能补发，原因代码为 ${reason}。已停止自动补发，请查明原因并告诉用户。`,
      `${written} 的内容没能补发成功，请检查权限和原来的聊天。`],
    expired: [`写于 ${written} 的内容等了 ${EXPIRE_DAYS} 天，已停止自动补发。需要时请先核对结论是否还有效。`,
      `${written} 的内容等了 ${EXPIRE_DAYS} 天，已停止自动补发。`],
    superseded: [`写于 ${written} 的旧内容不再单独补发，因为后来的消息已经送到。里面如果有这次没说到的，请现在补上。`, ""],
    paused: [`这次手动发送可能到了，也可能没到。为免顺序颠倒，写于 ${written} 的旧内容不再单独补发。${check}`,
      `手动发送的结果不明，已停止补发 ${written} 的旧内容。${check}`],
  }[state];
  return [note + omittedNote, line + omittedNote];
}

// A toast is not a receipt. The outcome survives even if the writer is idle,
// closes without another turn, or somebody else sent the message.
async function announce($, path, record) {
  const line = wordsFor(record)[1];
  if (!line) return;
  if (record.state === "sent" && !record.omitted) return $.ui.toast(line, { timeoutMs: 10_000 });
  await show($, line + `原来的 Claude 对话打不开时，可让 Claude 核对本机记录 ${path}`);
}

// Both hooks are necessary. Only tool.run has the approved arguments, and
// only tool.call passes additional context back to the model.
export function registerSend(on, state) {
  const notes = new Map();
  on("tool.call", { tool: SEND }, async ($, event, next) => {
    const id = event.tool_use_id;
    notes.set(id, "");
    try {
      const answer = await next(event), note = notes.get(id);
      return note ? { ...answer, context: [...(answer.context ?? []), note] } : answer;
    } finally { notes.delete(id); }
  });
  on("tool.run", { tool: SEND }, async ($, event, next) => {
    const id = event.tool_use_id;
    const answer = await onSend($, event, next, state, note => { if (notes.has(id)) notes.set(id, note); });
    return answer;
  });
}

export async function onSend($, event, next, state, tell) {
  if (!state.home || event.app !== "codex" || event.agentId || !validId(event.target_id) ||
      typeof event.message !== "string" || !event.message || state.active.has(event.message_id) ||
      ![undefined, "auto", "desktop"].includes(event.transport)) return next(event);
  const session = await $.session.id();
  if (!validId(session)) return next(event);
  const path = `${state.home}/outbox/${fileOf(session, event.target_id)}`, claim = claimOf(path);
  const mark = `${session} by hand ${crypto.randomUUID()}`;
  const written = await $.clock.now(), host = await stampOf($, state);
  let holder = false, warning = "";
  const withNote = (answer, note) => {
    if (!note && !warning) return answer;
    const text = warning + (note ?? "");
    if (tell) { tell(text); return answer; }
    return { ...answer, context: [...(answer.context ?? []), text] };
  };
  try {
    // Never run next twice, even if writing the answer to disk fails.
    if (await $.fs.exists(path)) {
      for (let i = 0; i < 10 && !holder; i++) {
        holder = await take($, claim, mark);
        if (!holder) await $.clock.sleep(500);
      }
      const stopped = await again($, 8, async round => {
        const found = await load($, path), r = found.record;
        if (!r) {
          if (!found.version) return false;
          if (round < 4) return;
          const note = await isolate($, path, found);
          if (!note) return;
          warning = note;
          return false;
        }
        const same = historyOf(r).find(h => ["sent", "unsure"].includes(h.state) &&
          h.items.slice(h.omitted ?? 0).some(item => item.text === event.message));
        if (same) return wordsFor(same)[0] + "这次没有重复发送。确需再发时请先让用户确认。";
        if (holder || r.state !== "waiting") return false;
        const held = await $.fs.read(claim);
        if (!held.endsWith(" " + r.message_id)) return;
        if (hasText(r, event.message)) return "同样的内容正在自动补发，不用再发。";
        return keep($, path, found, event, { session, written, host, now: await $.clock.now() }, true);
      });
      if (stopped !== false) return { deny: stopped ?? "无法确认上次发送的进度，这条没有发出。请核对后再试。" };
    }
    const answer = await next(event);
    const { delivered, reason } = outcomeOf(answer);
    if (delivered === false && !WAITS.has(reason)) return answer;
    const now = await $.clock.now();
    const note = await again($, 8, async round => {
      const found = await load($, path), r = found.record;
      if (found.version && !r) {
        if (round < 4) return;
        const note = await isolate($, path, found);
        if (!note) return;
        warning = note;
        return;
      }
      if (delivered === false) {
        const held = !holder && r?.state === "waiting" && await $.fs.exists(claim) && (await $.fs.read(claim)).endsWith(" " + r.message_id);
        return keep($, path, found, event, { session, written, host, now }, held);
      }
      if (r?.state !== "waiting") return "";
      // Don't cancel a newer batch which started while this call was out.
      if (allItems(r).some(item => item.at > written)) return "";
      if (delivered === true && !r.history?.length && allItems(r).every(item => item.text === event.message))
        return (await $.fs.remove(path, { ifVersion: found.version })).isDeleted ? "" : undefined;
      const result = { ...r, state: delivered === true ? "superseded" : "paused", items: allItems(r), later: undefined, ended: now, isShown: true };
      if (!await save($, path, found.version, result)) return;
      if (result.state === "paused") await announce($, path, result);
      return wordsFor(result)[0];
    });
    return withNote(answer, note ?? (delivered === false ? notKept : "待发记录暂时无法核对，请检查原聊天和待发文件。"));
  } finally {
    if (holder) await drop($, claim, mark);
  }
}

// Keep the same id for a missing reply. Once a write might have happened,
// even a subsequent "offline" answer cannot make a fresh id safe.
async function attempt($, state, record, isMine) {
  const { message, omitted } = textFor(record, isMine);
  const input = { tool: SEND, app: "codex", target_id: record.target_id, ...(record.transport && { transport: record.transport }),
    message, message_id: record.message_id, include_message: false };
  // A mod can invoke a tool without the normal interactive prompt. Respect a
  // current deny rule even when the original send was explicitly allowed.
  const ask = async () => {
    const { tool, ...args } = input;
    const verdict = await $.tool.check({ tool, input: args }).catch(() => null);
    if (!verdict) return { delivered: false, reason: "permission_check_failed" };
    if (verdict.decision === "deny") return { delivered: false, reason: "denied" };
    return $.tool.call(input).then(outcomeOf, () => ({ delivered: "unknown" }));
  };
  state.active.add(record.message_id);
  try {
    const first = await ask();
    if (first.delivered === true || (first.reason && first.reason !== "in_flight")) return { ...first, omitted };
    await $.clock.sleep(RETRY_MS[0]);
    const last = await ask();
    return last.delivered === true ? { ...last, omitted } : { delivered: "unknown", omitted };
  } finally { state.active.delete(record.message_id); }
}

// The claim identifies the immutable part of a batch. Re-read after the
// network call so late additions and acknowledgements survive the write.
async function settle($, path, original, result, now, host) {
  return again($, 8, async () => {
    const { version, record } = await load($, path);
    if (version && !record) return;
    if (record?.state !== "waiting" || record.message_id !== original.message_id) return true;
    const rest = record.later ?? [];
    const done = result.state !== "waiting";
    const receipt = { ...withoutHistory(result), later: undefined, isShown: true };
    let next;
    if (done && rest.length) next = waiting(record, rest, host, now, [...historyOf(record), receipt]);
    else if (done) next = { ...receipt, history: record.history };
    else next = { ...result, items: allItems(record), later: undefined, history: record.history };
    if (!await save($, path, version, next)) return;
    if (done) await announce($, path, receipt);
    return true;
  });
}

async function look($, state, path, { now, session, host, claimedAt }) {
  const found = await load($, path, true), { version, record } = found;
  if (!record) {
    if (version && now - found.mtimeMs > LOST_MS) await isolate($, path, found);
    return;
  }
  const isMine = record.session === session, patience = isMine ? 0 : YIELD_MS;
  if (record.state !== "waiting") {
    if (!record.isShown) {
      if (await save($, path, version, { ...record, isShown: true })) await announce($, path, record);
    } else if (now - found.mtimeMs > CLEAN_DAYS * DAY_MS) await $.fs.remove(path, { ifVersion: version });
    else state.done.set(path, { at: now, stamp: found.mtimeMs });
    return;
  }
  const claim = claimOf(path), mark = `${session} ${record.message_id}`;
  if (claimedAt !== undefined && now - claimedAt > LOST_MS + patience) {
    const held = await $.fs.read(claim);
    if (held !== mark) {
      const mightHaveArrived = held.endsWith(" " + record.message_id) || held.includes(" by hand");
      if (!mightHaveArrived || await settle($, path, record, { ...record, state: "unsure", ended: now }, now, host)) await drop($, claim, held);
      return;
    }
  }
  const expired = now - record.items[0].at > EXPIRE_DAYS * DAY_MS + patience;
  if (host !== undefined && host !== record.host && state.opened.get(path)?.host !== record.host)
    state.opened.set(path, { host: record.host, at: now });
  const opened = state.opened.get(path)?.host === record.host && state.opened.get(path);
  const due = opened ? Math.min(record.next, opened.at + SETTLE_MS) : record.next;
  if (!expired && (now < due + patience || !(await $.tool.list()).some(tool => tool.name === SEND))) return;
  const acquired = await take($, claim, mark);
  if (!acquired && await $.fs.read(claim) !== mark) return;
  if ((await load($, path)).version === version) {
    let result;
    if (expired) {
      // A newer message must not extend the lifetime of older ones.
      const old = record.items.filter(item => now - item.at > EXPIRE_DAYS * DAY_MS);
      const rest = [...record.items.slice(old.length), ...(record.later ?? [])];
      const receipt = { ...withoutHistory(record), state: acquired ? "expired" : "unsure", ended: now,
        items: acquired ? old : record.items, later: undefined, isShown: true };
      const remaining = acquired ? rest : record.later ?? [];
      const next = remaining.length ? waiting(record, remaining, host, now, [...historyOf(record), receipt]) : { ...receipt, history: record.history };
      if (await save($, path, version, next)) await announce($, path, receipt);
    } else {
      const { delivered, reason, omitted } = await attempt($, state, record, isMine);
      const ended = await $.clock.now(), tries = opened ? 1 : record.tries + 1;
      const refusals = WAITS.has(reason) ? 0 : (record.refusals ?? 0) + 1;
      state.opened.delete(path);
      const stop = ["access_denied", "denied", "cancelled", "caller_changed", "target_changed"].includes(reason);
      if (delivered !== false || stop || refusals >= MAX_REFUSALS) {
        result = { ...record, state: delivered === true ? "sent" : delivered === false ? "refused" : "unsure", reason, ended, omitted };
      } else {
        result = { ...record, message_id: crypto.randomUUID(), host: host ?? record.host, tries, refusals,
          next: ended + RETRY_MS[Math.min(tries, RETRY_MS.length) - 1] };
      }
      if (!await settle($, path, record, result, ended, host)) return;
    }
  }
  await drop($, claim, mark);
}

async function tick($, state) {
  const folder = `${state.home}/outbox`;
  if (!await $.fs.exists(folder)) return;
  const entries = (await $.fs.list(folder)).filter(e => !e.isLink && validName.test(e.name));
  if (!entries.length) return;
  const now = await $.clock.now(), session = await $.session.id(), host = await stampOf($, state);
  const times = new Map(entries.map(entry => [entry.name, entry.mtimeMs]));
  for (const path of state.done.keys()) if (!times.has(path.split('/').at(-1))) state.done.delete(path);
  for (const { name, mtimeMs } of entries) {
    const path = `${folder}/${name}`;
    try {
      const seen = state.done.get(path);
      if (seen?.stamp === mtimeMs && now - seen.at < LOST_MS) continue;
      state.done.delete(path);
      if (name.endsWith(".json")) await look($, state, path, { now, session, host, claimedAt: times.get(claimOf(name)) });
      else if (now - mtimeMs > LOST_MS && !times.has(name.replace(/sending$/, "json"))) {
        const stat = await $.fs.stat(path);
        if (stat.mtimeMs === mtimeMs && !await $.fs.exists(path.replace(/sending$/, "json"))) await $.fs.remove(path, { ifVersion: stat.version });
      }
    } catch { /* The next tick tries again. */ }
  }
}

async function receipts($, state) {
  const folder = `${state.home}/outbox`, found = [];
  if (!await $.fs.exists(folder)) return found;
  const session = await $.session.id();
  const entries = (await $.fs.list(folder)).filter(({ name, isLink }) =>
    !isLink && name.startsWith(session + ".") && name.endsWith(".json") && validName.test(name));
  const rows = await Promise.all(entries.map(async ({ name }) => {
    const path = `${folder}/${name}`, { version, record } = await load($, path, true);
    if (record?.session !== session) return;
    const notes = historyOf(record).map(r => `Codex 聊天 ${record.target_id}，${wordsFor(r)[0]}`);
    if (notes.length) return { path, version, record, notes };
  }));
  return rows.filter(Boolean);
}

export async function onPrompt($, event, next, state) {
  if (!state.home || event.isMeta || event.command || event.agentId) return next(event);
  let timer, found;
  try {
    const limit = new Promise(resolve => { timer = $.clock.after(2000, () => resolve([])); });
    found = await Promise.race([receipts($, state), limit]);
  } catch { found = []; } finally { timer?.cancel(); }
  if (!found.length) return next(event);
  const answer = await next({ ...event, context: [...(event.context ?? []), ...found.flatMap(f => f.notes)] });
  if (answer?.drop === undefined) {
    for (const { path, version, record } of found) {
      try {
        if (record.state === "waiting") await save($, path, version, withoutHistory(record));
        else await $.fs.remove(path, { ifVersion: version });
      } catch { /* A repeat notice is preferable to a lost one. */ }
    }
  }
  return answer;
}

export function watchOutbox($, state, profile) {
  Object.assign(state, { home: `${profile}/.local/share/codex-review`, bridge: `${profile}/.local/share/multi-agent-bridge`,
    opened: new Map(), done: new Map(), active: new Set(), isBusy: false });
  $.clock.every(TICK_MS, async () => {
    if (state.isBusy) return;
    state.isBusy = true;
    try { await tick($, state); } catch { /* The next tick tries again. */ } finally { state.isBusy = false; }
  });
}
