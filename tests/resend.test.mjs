// Several conversations look after the same kept messages, any of them can end at any moment, and
// Codex comes and goes. Whatever the order of events: nothing arrives twice, and nothing is lost
// without a word. The conversations run the real module on a simulated disk, bridge and clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as turn } from "node:timers/promises";
import { SEND, onSend, onPrompt, watchOutbox } from "../plugin/codex-review/hooks/resend.mjs";

const SECOND = 1_000, MINUTE = 60_000;
const HOST = "memory/.local/share/multi-agent-bridge/codex-host.json", OUTBOX = "memory/.local/share/codex-review/outbox";
const chance = seed => () => { // mulberry32: the same seed gives the same run
  seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};

// trouble: how often a file or the bridge fails. unlucky: how often it takes long, is busy or asks first.
function world(seed, { trouble = 0, unlucky = 0 } = {}) {
  const random = chance(seed), upTo = n => 1 + Math.floor(random() * n);
  const queue = [], disk = new Map(), locks = new Map(), ledger = new Map(), received = [], told = [], log = [];
  let now = new Date(2026, 11, 28, 18, 56).getTime(), order = 0, version = 0, isOpen = false;
  const at = (ms, run) => queue.push({ time: now + ms, order: order++, run });
  const later = (ms, session) => new Promise(resolve => at(ms, () => { if (session.isAlive) resolve(); })); // an ended conversation never hears back
  const put = (path, text) => disk.set(path, { text, at: now, version: ++version });
  const start0 = now, note = text => log.push(`${((now - start0) / SECOND).toFixed(2)} ${text}`);
  const stands = path => disk.get(path)?.version ?? 0;
  const answer = (delivered, reason) => {
    const outcome = JSON.stringify({ outcome: { delivered, retry: "inspect", reason } });
    return delivered === true ? { text: outcome } : { isError: true, text: `Message not sent.\n${outcome}` };
  };

  // The bridge: one record per sender and id, read before anything else is looked at.
  async function send(session, { target_id, message, message_id = crypto.randomUUID() }) {
    const key = `${session.id} ${message_id}`, isSlow = random() < unlucky; // the bridge gives up after 55 seconds
    await later(upTo(isSlow ? 20_000 : 200), session);
    const known = ledger.get(key);
    if (known) {
      if (known.message !== message) return answer(false, "id_conflict");
      if (known.status === "sending" && known.owner.isAlive) return answer("unknown", "in_flight");
      return known.status === "submitted" ? answer(true, "already_submitted") : answer("unknown", "prior_uncertain");
    }
    if (!isOpen) return answer(false, "route_unavailable");
    if (random() < unlucky / 2) return answer(false, "target_busy");
    if (random() < trouble) return answer(false, random() < 0.5 ? "route_unverified" : "caller_unverified");
    if (random() < trouble / 3) return answer(false, "protocol_incompatible");
    const record = { message, owner: session, status: "sending" };
    ledger.set(key, record);
    await later(upTo(isSlow ? 25_000 : 2_000), session);
    if (!isOpen) { record.status = "uncertain"; return answer("unknown", "delivery_unconfirmed"); }
    const isUnclear = random() < trouble;
    if (!isUnclear || random() < 0.5) { received.push({ target_id, message, session: session.id }); note(`arrived from ${session.id}: ${message.match(/结论\d+/g)}`); }
    await later(upTo(1_000), session);
    record.status = isUnclear ? "uncertain" : "submitted";
    return isUnclear ? answer("unknown", "delivery_unconfirmed") : answer(true, "submitted");
  }

  function start(id) {
    const session = { id, isAlive: true, turn: Promise.resolve() }, state = {}, pace = random() < 0.3 ? 500 : 20; // a busy computer
    const step = () => later(upTo(pace), session);
    const mayFail = () => { if (random() < trouble) throw Object.assign(new Error("busy"), { code: "EBUSY" }); };
    // A conditional change takes its turn; a reader can meet the file half written.
    const change = async (path, ifVersion, run) => {
      await step(); mayFail();
      while (locks.get(path)?.isAlive) await later(5, session);
      if (ifVersion !== undefined && stands(path) !== ifVersion) return false;
      locks.set(path, session);
      return new Promise(resolve => { run(() => { locks.delete(path); if (session.isAlive) resolve(true); }); });
    };
    const $ = {
      session: { id: async () => id },
      clock: { now: async () => now, after: (ms, run) => { let active = true; at(ms, () => { if (active) run(); }); return { cancel: () => { active = false; } }; }, sleep: ms => later(ms, session), every: (ms, run) => { const again = () => { if (session.isAlive) { run(); at(ms, again); } }; at(upTo(ms), again); } },
      ui: { toast() {}, notify: async () => ({ isSent: true }) },
      tool: { check: async () => ({ decision: 'allow' }), list: async () => { await step(); return [{ name: SEND }]; }, call: async input => { assert.equal(input.tool, SEND); return send(session, input); } },
      fs: {
        exists: async path => { await step(); return [...disk.keys()].some(name => name === path || name.startsWith(`${path}/`)); },
        list: async path => { await step(); return [...disk].filter(([name]) => name.startsWith(`${path}/`)).map(([name, file]) => ({ name: name.slice(path.length + 1), mtimeMs: file.at })).sort((a, b) => a.name < b.name ? -1 : 1); },
        stat: async path => { await step(); if (path === HOST) mayFail(); const file = disk.get(path); if (!file) throw new Error("ENOENT"); return { version: file.version, mtimeMs: file.at }; },
        read: async path => { await step(); mayFail(); const file = disk.get(path); if (!file) throw new Error("ENOENT"); return file.text; },
        write: async (path, text, { ifVersion }) => {
          const isSet = await change(path, ifVersion, done => { put(path, text.slice(0, text.length / 2)); at(upTo(10), () => { put(path, text); done(); }); });
          if (isSet) note(`${id} writes ${path.slice(OUTBOX.length + 1)} ${path.endsWith("json") ? `${JSON.parse(text).state} ${text.match(/结论\d+/g)} ${JSON.parse(text).message_id.slice(0, 4)}` : text.slice(0, 7)}`);
          return { isSet, version: stands(path) };
        },
        remove: async (path, { ifVersion } = {}) => {
          const isDeleted = await change(path, ifVersion, done => { disk.delete(path); done(); });
          if (isDeleted) note(`${id} removes ${path.slice(OUTBOX.length + 1)}`);
          return { isDeleted, version: stands(path) };
        },
      },
    };
    watchOutbox($, state, "memory");
    note(`${id} starts`);
    session.end = () => { session.isAlive = false; note(`${id} ends`); };
    // Receipt assertions follow one submitted prompt, not a transient append on an idle session.
    session.prompt = () => onPrompt($, { text: "查回执" }, async event => {
      const history = [...disk].filter(([path]) => path.startsWith(OUTBOX + "/" + id + ".") && path.endsWith(".json"))
        .sort(([a], [b]) => a < b ? -1 : 1).flatMap(([, file]) => {
          const r = JSON.parse(file.text);
          return [...(r.history ?? []), ...(r.state === "waiting" ? [] : [r])];
        });
      for (const [i, text] of (event.context ?? []).entries()) told.push({ id, text, record: history[i] });
      return { text: event.text };
    }, state);
    session.say = (target_id, message) => session.turn = session.turn.then(async () => { // one word after the other
      const isAsking = random() < unlucky; // the user is asked first, and can be away
      note(`${id} says ${message} to ${target_id}${isAsking ? ", asking first" : ""}`);
      // The engine does not run the send hook until the user has answered.
      if (isAsking) await later(upTo(10 * MINUTE), session);
      const given = await onSend($, { app: "codex", target_id, message }, event => send(session, event), state);
      note(`${id} hears of ${message} ${given.isError || given.deny ? "refused" : "sent"}`);
      return { isAsking, isRefused: Boolean(given.isError || given.deny), note: given.deny ?? given.context?.at(-1) ?? "" };
    });
    return session;
  }

  async function run(ms) {
    await turn(); // what was just begun comes first
    for (const end = now + ms; ;) {
      let next = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i].time < queue[next].time || (queue[i].time === queue[next].time && queue[i].order < queue[next].order)) next = i;
      if (!queue.length || queue[next].time > end) { now = end; return; }
      const [event] = queue.splice(next, 1);
      now = event.time;
      event.run();
      await turn();
    }
  }
  return {
    random, upTo, start, run, received, told, log,
    toggle: value => { if (value === isOpen) return; isOpen = value; note(`Codex ${value ? "opens" : "closes"}`); if (isOpen) at(upTo(30_000), () => { if (isOpen) put(HOST, "{}"); }); },
    left: () => [...disk.keys()].filter(name => name.startsWith(OUTBOX)),
  };
}

const count = (it, text) => it.received.filter(({ message }) => message.includes(text)).length;

test("of several conversations one sends, and the one that wrote it goes first", async () => {
  for (let seed = 1; seed <= 6; seed++) {
    const it = world(seed), [writer] = ["a", "b", "c", "d"].map(it.start);
    const said = writer.say("chat", "结论1。");
    await it.run(5 * SECOND);
    assert.match((await said).note, /已经存下/);
    it.toggle(true);
    await it.run(3 * MINUTE);
    writer.prompt(); await it.run(5 * SECOND);
    assert.deepEqual(it.received.map(({ session }) => session), ["a"], `seed ${seed}`);
    assert.deepEqual(it.told.map(({ id }) => id), ["a"]);
    assert.deepEqual(it.left(), []);
  }
});

test("another conversation sends when the writer has ended, once however many there are", async () => {
  for (let seed = 1; seed <= 6; seed++) {
    const it = world(seed), [writer] = ["a", "b", "c", "d"].map(it.start);
    writer.say("chat", "结论1。");
    await it.run(5 * SECOND);
    writer.end();
    it.toggle(true);
    await it.run(3 * MINUTE);
    assert.equal(count(it, "结论1。"), 1, `seed ${seed}`);
    assert.deepEqual(it.told, []);
    it.start("a").prompt();
    await it.run(MINUTE);
    assert.equal(it.told.length, 1);
    assert.equal(it.told[0].id, "a");
    assert.deepEqual(it.left(), []);
  }
});

// Random runs. A failure names its seed, which repeats it.
for (const [name, seeds, trouble] of [["calm", 50, 0], ["troubled", 50, 0.03]]) {
  test(`nothing arrives twice or is lost without a word: ${name}`, async () => {
    let kept = 0, late = 0, ended = 0;
    for (let seed = 1; seed <= seeds; seed++) {
      const it = world(seed * 7919, { trouble, unlucky: 0.1 }), ids = ["a", "b", "c"].slice(0, it.upTo(3));
      const alive = new Map(ids.map(id => [id, it.start(id)])), said = [];
      for (let i = 0, steps = 6 + it.upTo(10); i < steps; i++) {
        const id = ids[it.upTo(ids.length) - 1], dice = it.random();
        if (dice < 0.5) {
          const message = { id, chat: `chat${it.upTo(2)}`, text: `结论${said.length + 1}。` };
          said.push(message);
          alive.get(id).say(message.chat, message.text).then(result => Object.assign(message, result));
        } else if (dice < 0.75) it.toggle(it.random() < 0.5);
        else { alive.get(id).end(); ended++; await it.run(it.upTo(20) * SECOND); alive.set(id, it.start(id)); }
        await it.run(it.upTo([5_000, 25_000, 90_000][it.upTo(3) - 1]));
      }
      it.toggle(false); await it.run(MINUTE); it.toggle(true);
      await it.run(40 * MINUTE);
      for (let i = 0; i < 8 && it.left().length; i++) {
        for (const session of alive.values()) session.prompt();
        await it.run(5 * SECOND);
      }

      const why = text => `seed ${seed}, ${text}\n${it.log.join("\n")}\n${JSON.stringify({ said, told: it.told, left: it.left() }, null, 1)}`;
      assert.deepEqual(it.left(), [], why("left over"));
      for (const { id, chat, text, note } of said) {
        assert.ok(count(it, text) <= 1, why(`${text} arrived twice`));
        if (!note?.includes("已经存下")) continue;
        kept++;
        const reports = it.told.filter(row => row.id === id && row.record.target_id === chat && row.record.items.some(item => item.text === text));
        if (count(it, text) === 1) late++;
        else {
          assert.ok(reports.some(row => ["unsure", "superseded", "paused", "refused"].includes(row.record.state) &&
            /可能到了，也可能没到|不再单独补发|未能补发/.test(row.text)), why(`${text} was lost`));
          assert.ok(!reports.some(row => row.record.state === "sent"), why(`${text} was not delivered but reported sent`));
        }
      }
      for (const id of ids) for (const chat of ["chat1", "chat2"]) { // an older word never comes after one that arrived, even without a reply
        const isKnown = text => said.some(row => row.id === id && row.text === text && row.chat === chat);
        const order = it.received.filter(row => row.target_id === chat).flatMap(row => row.message.match(/结论\d+。/g)).filter(isKnown).map(text => parseInt(text.slice(2)));
        assert.deepEqual(order, [...order].sort((a, b) => a - b), why("out of order"));
      }
    }
    assert.ok(kept > seeds && late > kept * 0.7 && ended > seeds, `the runs exercised little: ${kept} kept, ${late} sent later, ${ended} ended`);
  });
}
