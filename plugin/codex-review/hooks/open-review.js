// scripts/ask-claude.mjs writes one request file per review Codex asks for, in a folder
// only this Windows user can write. Every running desktop conversation loads this module;
// the first to claim a request opens the project's review conversation, or hands the
// message to the one it already has. The claiming conversation itself is left alone.
//
// It also sees to it that the user hears of a newer version of this project, see newsFor.
import { VERSION, choicesIn, claimOf, isStale, newsIn, stateIn } from "../scripts/update-state.mjs";

import { registerSend, onPrompt, watchOutbox } from "./resend.mjs";

const POLL_MS = 1_500;
const YIELD_MS = 4_000; // a conversation in auto mode goes first: its review needs no clicks
const STALE_MS = 90_000; // ask-claude.mjs has withdrawn an unclaimed request by then
const HOUR_MS = 3_600_000;
const OPENS_PER_HOUR = 6; // a runaway loop must not drain the quota
// Reserving and settling each launch take two writes. Permit a reader to
// outlast a full burst of those revisions, without retrying malformed data.
const MAX_REVISIONS = OPENS_PER_HOUR * 4;
const REQUEST = /^(([0-9a-f-]{36})\.\d(?:\.section[234]?)?)\.request\.json$/;
const SESSIONS = "mcp__ccd_session_mgmt__";
const SIDEBAR = "mcp__ccd_sidebar__";
const SECTION = "协作复核";
const LOCAL_ID = /\blocal_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/ig;

async function call($, tool, args) {
  const answer = await $.tool.call({ tool, ...args });
  if (answer.deny !== undefined || answer.isError) {
    const detail = String(answer.deny ?? answer.text);
    const cause = new Error(detail.slice(0, 600));
    cause.receipt = detail;
    cause.denied = answer.deny !== undefined;
    cause.reported = answer.isError === true;
    throw cause;
  }
  return String(answer.text);
}

async function sessionOf($, id) {
  try { return JSON.parse(await call($, `${SESSIONS}get_session`, { session_id: id })); } catch { return undefined; }
}

async function reviewSection($) {
  const rows = JSON.parse(await call($, `${SIDEBAR}list_sections`, {}));
  if (!Array.isArray(rows)) return { state: "unknown" };
  const matches = rows.filter(row => row?.kind === "manual" && row.name === SECTION && typeof row.id === "string" && row.id);
  if (matches.length !== 1) return { state: matches.length ? "ambiguous" : "missing" };
  const row = matches[0];
  return row.shown === true ? { state: "visible", id: row.id, count: row.session_count } : { state: "hidden" };
}

// Never touch the sending session or re-file an old session the user moved.
// A successful tool invocation can still mean "skipped", e.g. a nested child.
async function fileReview($, id, title, expired) {
  const target = await reviewSection($);
  if (target.state !== "visible") return target.state;
  if (expired()) return "unknown";
  const row = await sessionOf($, id);
  if (row?.sessionId !== id || row.isArchived || row.isRemote || row.sideChat || row.pinned || row.scheduledTaskId) return "skipped";
  if (row.group?.id === target.id) return "filed";
  if (row.group || row.title !== title || row.nestedUnder || expired()) return "skipped";
  await call($, `${SIDEBAR}move_sessions`, { session_ids: [id], section_id: target.id });
  if (expired()) return "unknown";
  const check = await sessionOf($, id);
  return check?.sessionId === id && check.group?.id === target.id ? "filed" : "unverified";
}

// Bound optional sidebar work. A late tool answer cannot initiate a new move.
async function optional($, work, fallback, timeout = 6_000) {
  let timer, expired = false;
  const limit = new Promise(resolve => {
    timer = $.clock.after(timeout, () => { expired = true; resolve(fallback); });
  });
  try { return await Promise.race([work(() => expired), limit]); }
  catch { return fallback; }
  finally { timer?.cancel(); }
}

async function readRegistryOnce($, path) {
  // Absence is normal on first use. Read errors and invalid content do not
  // authorize discarding other project mappings or resetting the hourly limit.
  try {
    if (!await $.fs.exists(path)) return { version: 0, data: { projects: {}, opened: [], opening: {} } };
    // stat must precede read. All writes to this registry use ifVersion.
    const { version, isLink, kind } = await $.fs.stat(path);
    if (kind !== "file" || !Number.isInteger(version) || version <= 0 || isLink) return null;
    const raw = await $.fs.read(path);
    const after = await $.fs.stat(path);
    if (after.kind !== "file" || after.isLink) return null;
    if (after.version !== version) return { changed: true };
    const stored = JSON.parse(raw);
    if (!stored?.projects || typeof stored.projects !== "object" || Array.isArray(stored.projects) ||
        !Array.isArray(stored.opened) || !stored.opened.every(n => Number.isFinite(n) && n >= 0) ||
        !Object.values(stored.projects).every(id => typeof id === "string" && id.match(LOCAL_ID)?.[0] === id)) return null;
    if (stored.opening === undefined) stored.opening = {};
    const valid = x => x && typeof x.ticket === "string" && x.ticket.length && Number.isFinite(x.at) &&
      x.at >= 0 && (x.phase === "starting" || x.phase === "uncertain");
    if (!stored.opening || typeof stored.opening !== "object" || Array.isArray(stored.opening) ||
        !Object.values(stored.opening).every(x => valid(x) &&
          (x.previous === undefined || (valid(x.previous) && x.previous.previous === undefined)))) return null;
    return { version, data: stored };
  } catch { return null; }
}

async function readRegistry($, path) {
  // A concurrent conditional write can briefly expose an incomplete read.
  // Retry reads only. Never treat a malformed file as a blank registry.
  let badReads = 0;
  for (let n = 0; n < MAX_REVISIONS; n++) {
    const held = await readRegistryOnce($, path);
    if (held?.changed) continue;
    if (held) return held;
    if (++badReads === 3) return null;
    await $.clock.sleep(25 * badReads);
  }
  return null;
}

// A reservation counts against the limit before the irreversible start. A
// missing receipt retains that charge. Never retry a tool call inside this loop.
async function editRegistry($, path, change) {
  for (let i = 0; i < MAX_REVISIONS; i++) {
    const held = await readRegistry($, path);
    if (!held) return { status: "registry_error" };
    const decision = change(held.data);
    if (decision) return decision;
    try {
      const answer = await $.fs.write(path, JSON.stringify(held.data, null, 2), { ifVersion: held.version });
      if (answer?.isSet === true) return { status: "written" };
      if (answer?.isSet !== false) return { status: "registry_error" };
    } catch { return { status: "registry_error" }; }
  }
  return { status: "registry_error" };
}

function reservationState(registry, project, now, isNew) {
  const held = registry.opening[project];
  if (!held || now - held.at >= HOUR_MS) return;
  if (held.phase === "starting" && now - held.at < STALE_MS) return { status: "project_busy" };
  if (!isNew) return { status: "previous_unconfirmed" };
}

async function finishOpen($, path, project, ticket, outcome, id) {
  const saved = await editRegistry($, path, registry => {
    const held = registry.opening[project];
    // A late answer must not replace a newer explicit --new choice.
    if (!held || held.ticket !== ticket) return { status: "replaced" };
    if (outcome === "uncertain") {
      held.phase = "uncertain";
      return;
    }
    if (outcome === "cancelled") {
      const n = registry.opened.indexOf(held.at);
      if (n !== -1) registry.opened.splice(n, 1);
      if (held.previous) {
        registry.opening[project] = held.previous;
        return;
      }
    } else registry.projects[project] = id;
    delete registry.opening[project];
  });
  return saved.status === "written";
}

function refused(error) {
  return error?.denied || /permission denied|user (?:declined|denied|rejected|refused)|(?:denied|rejected) by (?:the )?user|not allowed/i.test(error?.message ?? "");
}

// Only the final delivery stamp is authoritative. Do not echo arbitrary tool
// output (which can contain paths or private reasons) to the caller.
function delivery(text, id, title, reportedError) {
  const uncertain = { status: "unconfirmed", title };
  const end = /\(delivery:\s*([a-z]+);\s*message_id:\s*[^)\r\n]+\)\s*$/i.exec(text);
  const state = end?.[1].toLowerCase();
  if (!reportedError && (state === "delivered" || state === "queued")) return { status: "sent", title };
  if (state !== "undelivered") return uncertain;
  const detail = text.slice(0, end.index).trim();
  const addressed = /^Message not delivered(?: to session |:\s*session )(local_[0-9a-f-]+)(?=[\s:,]|$)(.*)$/is.exec(detail);
  if (addressed && addressed[1].toLowerCase() !== id.toLowerCase()) return uncertain;
  const unavailable = { status: "undelivered", title, reason: "unavailable" };
  let reason = addressed ? addressed[2].trim().replace(/^:\s*/, "") : detail;
  // The desktop app quotes title and reason with JSON.stringify. Titles may
  // contain quotes, parentheses and words like "cloud" or "is archived".
  if (addressed && reason.startsWith("(")) {
    const titled = /^\("(?:[^"\\]|\\.)*"\)\s*:\s*(.*)$/s.exec(reason);
    if (!titled) return unavailable;
    reason = titled[1];
  }
  if (reason.startsWith('"')) {
    try { reason = JSON.parse(reason.replace(/\.$/,"")); }
    catch { return unavailable; }
  }
  if (refused({ message: reason })) return { status: "blocked" };
  if (addressed && /^(?:is archived\b|(?:was )?not found[.!]?$|no longer exists[.!]?$)/i.test(reason)) return undefined;
  if (/still starting|starting up|not yet ready/i.test(reason)) return { status: "undelivered", title, reason: "starting" };
  if (/(?:folder|directory|cwd).{0,120}(?:no longer exists|not found|does not exist|missing)/i.test(reason)) return { status: "undelivered", title, reason: "folder" };
  if (/crash|paused|restart/i.test(reason)) return { status: "undelivered", title, reason: "paused" };
  if (/cloud|moving|transferr/i.test(reason)) return { status: "undelivered", title, reason: "moving" };
  return unavailable;
}

// Time out reads independently from delivery. A late lookup must never initiate
// a send. Only a definitive missing/archived answer permits a replacement.
async function locate($, id, expired) {
  const missing = { status: "lookup_failed" };
  let target;
  try { target = JSON.parse(await call($, `${SESSIONS}get_session`, { session_id: id })); }
  catch (err) {
    if (refused(err)) return { status: "blocked" };
    const absent = /^Session (?:(local_[a-f0-9-]+) )?(?:not found|no longer exists)\.?$/i.exec(err.message);
    if (err.reported && absent && (!absent[1] || absent[1].toLowerCase() === id.toLowerCase())) return undefined;
    return missing;
  }
  if (target?.sessionId !== id || expired()) return missing;
  if (target.isArchived === true) return undefined;
  try {
    const self = JSON.parse(await call($, `${SESSIONS}get_session`, { session_id: "self" }));
    if (!self?.sessionId) return missing;
    return { target, here: self.sessionId === id };
  } catch (err) { return refused(err) ? { status: "blocked" } : missing; }
}

async function handOver($, id, text) {
  const found = await optional($, expired => locate($, id, expired), { status: "lookup_failed" }, 5_000);
  if (!found?.target) return found;
  const { target, here } = found;
  const uncertain = { status: "unconfirmed", title: target.title };
  if (here) {
    // wait:false can still wait for the running turn. Bound our wait, not the
    // submission. A late result must not trigger a second submit or receipt.
    return optional($, async () => {
      try {
        const result = await $.prompt.submit({ text, wait: false });
        return typeof result?.text === "string" && result.drop === undefined
          ? { status: "sent", title: target.title } : uncertain;
      } catch (error) { return refused(error) ? { status: "blocked" } : uncertain; }
    }, { status: "pending", title: target.title }, 4_000);
  }
  return optional($, async () => {
    try {
      const sent = await call($, `${SESSIONS}send_message`, { session_id: id, message: text });
      return delivery(sent, id, target.title, false);
    } catch (err) {
      if (err.denied) return { status: "blocked" };
      if (err.reported && /\(delivery:/i.test(err.receipt)) return delivery(err.receipt, id, target.title, true);
      return refused(err) ? { status: "blocked" } : uncertain;
    }
    // The app can spend 20 seconds starting a cold peer, plus local transport.
  }, uncertain, 25_000);
}

async function open($, home, request, mode, ticket) {
  if (request.isPing && !request.checkSection) return { status: "ready" };
  const path = `${home}/registry.json`;
  const held = await readRegistry($, path);
  if (!held) return { status: "registry_error" };
  if (request.isPing) {
    const { state, count } = await optional($, () => reviewSection($), { state: "unknown" });
    return { status: "ready", version: VERSION, section: state, ...(Number.isInteger(count) && { count }) };
  }
  const project = request.folder.toLowerCase();
  const pending = reservationState(held.data, project, await $.clock.now(), request.isNew);
  if (pending) return pending;
  const known = request.isNew ? undefined : held.data.projects[project];
  const handed = known && await handOver($, known, request.text);
  if (handed) return handed;

  const now = await $.clock.now();
  const recent = at => now - at < HOUR_MS;
  const reserve = await editRegistry($, path, registry => {
    const busy = reservationState(registry, project, now, request.isNew);
    if (busy) return busy;
    if (!request.isNew && registry.projects[project] !== known) return { status: "project_busy" };
    registry.opened = registry.opened.filter(recent);
    if (registry.opened.length >= OPENS_PER_HOUR) return { status: "failed", reason: "limit" };
    for (const [key, slot] of Object.entries(registry.opening)) {
      if (!recent(slot.at)) delete registry.opening[key];
    }
    const earlier = registry.opening[project];
    const previous = earlier && { ticket: earlier.ticket, at: earlier.at, phase: "uncertain" };
    registry.opening[project] = { ticket, at: now, phase: "starting", ...(previous && { previous }) };
    registry.opened.push(now);
  });
  if (reserve.status !== "written") return reserve;
  const unknown = { status: "unconfirmed", title: request.title };
  const reply = await optional($, () => startReserved($, request, mode, path, project, ticket), unknown, 45_000);
  if (reply === unknown) await finishOpen($, path, project, ticket, "uncertain");
  return reply;
}

// Only classify actual desktop error receipts. Network exceptions may hide
// successful starts. A user decision always takes precedence over the wording.
function startFailure(error) {
  if (refused(error)) return { status: "blocked" };
  if (!error?.reported) return;
  const detail = String(error.receipt ?? "").trim();
  if (/^(?:Starting (?:new )?sessions|Session creation|start_session) is (?:not enabled|unavailable|not available)(?: here)?\.?$/i.test(detail) ||
      /^Starting sessions is not supported for this session\.?$/i.test(detail)) {
    return { status: "failed", reason: "此 Claude 对话不支持开启新会话" };
  }
  if (/^This session was archived meanwhile;\s*nothing started\.?$/i.test(detail)) {
    return { status: "failed", reason: "接单的 Claude 对话已归档" };
  }
  // Do not route around an interaction, login, or trust requirement.
  const action = reason => ({ status: "failed", actionRequired: true, reason });
  if (/^Start sessions only on the user's own words to you here\b/i.test(detail)) {
    return action("Claude 要求用户在本机对话中直接提出开启请求");
  }
  if (/^Starting sessions requires a user at the keyboard\b/i.test(detail)) {
    return action("Claude 要求用户在电脑前确认开启请求");
  }
  if (!/(?:^|[;.!?:]\s+|\bso\s+)(?:nothing|no session) started(?:[.!:;]|$)/i.test(detail)) return;
  if (/\bcancel(?:led|ed)\b/i.test(detail)) return { status: "blocked" };
  if (/not a trusted workspace|trust dialog|not been opened and trusted/i.test(detail)) {
    return action("请在 Claude 中核对项目路径和信任提示");
  }
  if (/no sign-in|not signed in/i.test(detail)) return action("请先检查 Claude 登录状态");
  return action("请先在 Claude 中核对启动条件");
}

async function startReserved($, request, mode, path, project, ticket) {
  let started;
  try {
    started = await call($, "mcp__ccd_session__start_session", {
      initiation: "user_asked", context: "fresh", title: request.title, prompt: request.text,
      background: request.background, cwd: request.cwd, use_worktree: false, effort: "high",
      ...mode === "bypassPermissions" && { permission_mode: "auto" }
    });
  } catch (error) {
    const failure = startFailure(error);
    await finishOpen($, path, project, ticket, failure ? "cancelled" : "uncertain");
    return failure ?? { status: "unconfirmed", title: request.title };
  }
  const ids = [...new Set(started.match(LOCAL_ID) ?? [])];
  if (ids.length !== 1) {
    await finishOpen($, path, project, ticket, "uncertain");
    return { status: "unconfirmed", title: request.title };
  }
  const id = ids[0];
  const result = { status: "opened", title: request.title, isAuto: isAuto(mode) };
  // The side effect has happened. Neither bookkeeping nor filing is a reason to launch twice.
  if (!await finishOpen($, path, project, ticket, "opened", id)) result.registryWarning = true;
  // Otherwise this conversation would be woken each time the review ends a turn.
  result.section = await optional($, async expired => {
    await call($, `${SESSIONS}detach_session`, { session_id: id });
    if (expired()) return "unknown";
    return fileReview($, id, request.title, expired);
  }, "unknown").catch(() => "unknown");
  return result;
}

const isAuto = mode => mode === "auto" || mode === "bypassPermissions";

async function poll($, state) {
  const folder = `${state.home}/requests`;
  if (!await $.fs.exists(folder)) return;
  const now = await $.clock.now();
  const entries = await $.fs.list(folder);
  const names = new Set(entries.map(entry => entry.name));
  for (const entry of entries) {
    const [, name, id] = REQUEST.exec(entry.name) ?? [];
    const age = now - entry.mtimeMs;
    if (!id || names.has(`${name}.claimed.json`) || state.failed.has(id) || age > STALE_MS) continue;
    const { value: mode } = await $.state.get({ plugin: "engine", key: "mode" });
    if (!isAuto(mode) && age < YIELD_MS) continue;
    // Creating a file has one winner. Renaming the request has not: on Windows several
    // conversations can succeed at the same moment, and each would ask for the review.
    const claim = await $.fs.write(`${folder}/${name}.claimed.json`, "{}", { ifVersion: 0 }).catch(() => undefined);
    if (!claim?.isSet) continue;
    let result;
    try { result = await open($, state.home, JSON.parse(await $.fs.read(`${folder}/${entry.name}`)), mode, name); }
    catch { result = { status: "unconfirmed", title: "本次复核" }; }
    // The script posts a failed request once more, for a conversation that may do better.
    if (result.status === "failed") state.failed.add(id);
    await $.fs.write(`${folder}/${name}.result.json`, JSON.stringify(result));
  }
}

// What GitHub said last, and what the user decided. When that cannot be read, nobody is asked or told.
async function updateState($, home) {
  const skipped = `${home}/update/skipped.json`, state = await $.fs.read(`${home}/update/state.json`).catch(() => "");
  return [stateIn(state), choicesIn(await $.fs.exists(`${home}/update/off.json`), await $.fs.exists(skipped) ? await $.fs.read(skipped) : undefined)];
}

// GitHub is asked once a day, by a script and beside everything else here.
async function lookForUpdate($, state) {
  const now = await $.clock.now();
  if (now < state.nextLook) return;
  state.nextLook = now + HOUR_MS;
  if (!isStale(...await updateState($, state.home), now)) return;
  await $.process.run(["node", `${$.plugin.root}/scripts/update.mjs`, "--look"], { timeoutMs: 60_000 });
}

// The first conversation the user writes in that day gets the news, next to what the user wrote.
async function newsFor($, { home, profile }, expired) {
  const text = newsIn(...await updateState($, home), profile);
  if (!text || expired()) return "";
  const turn = `${home}/update/${claimOf(await $.clock.now())}`, claim = await $.fs.write(turn, "{}", { ifVersion: 0 });
  if (claim?.isSet && expired()) await $.fs.remove(turn); // Too late for this message, so the next one gets it.
  return claim?.isSet ? text : "";
}

// Typed on this computer or sent from a phone. Nobody may be reading along where a program writes,
// as in the reviews opened here. A command takes no words beside it.
function isFromUser(event) {
  return ["composer", "bridge"].includes(event.origin?.kind) && !event.command && !event.isMeta;
}

export function register(on) {
  const outbox = {};
  const state = { home: "", profile: "", timer: null, isPolling: false, failed: new Set(), nextLook: 0 };
  on("session.start", async ($, event, next) => {
    const result = await next(event);
    const profile = await $.env.get("USERPROFILE");
    if (state.timer || !profile || await $.env.get("CLAUDE_CODE_ENTRYPOINT") !== "claude-desktop") return result;
    state.profile = profile;
    state.home = `${profile}/.local/share/codex-review`;
    state.timer = $.clock.every(POLL_MS, async () => {
      void lookForUpdate($, state).catch(() => { /* It looks again in an hour. */ });
      if (state.isPolling) return;
      state.isPolling = true;
      try { await poll($, state); } catch { /* The next poll tries again. */ } finally { state.isPolling = false; }
    });
    watchOutbox($, outbox, profile);
    return result;
  });
  registerSend(on, outbox);
  on("prompt.submit", async ($, event, next) => {
    const news = state.home && isFromUser(event) ? await optional($, expired => newsFor($, state, expired), "", 1_000) : "";
    return onPrompt($, news ? { ...event, context: [...(event.context ?? []), news] } : event, next, outbox);
  });
}
