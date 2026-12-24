import { test } from "node:test";
import assert from "node:assert/strict";
import { stopCompanionWorker } from "../section/apply-companion.mjs";

const pid = 4711;
const ack = { interrupted: true, transport: "broker" };
const taskkill = (code, target = pid) => Error("taskkill /PID " + target + " /T /F: exit=" + code + ": fixture");
const error = code => Object.assign(Error(code), { code });

function fixture({state="alive", platform="win32", onStop} = {}) {
  const calls = [];
  const runtime = {
    platform,
    kill(target, signal) {
      assert.equal(signal, 0);
      assert.equal(target, pid);
      calls.push("probe");
      if (state !== "alive") throw error(state);
    }
  };
  const set = next => { state=next; };
  const stop = target => {
    assert.equal(target, pid);
    calls.push("stop");
    return onStop?.(set);
  };
  return { calls, run: (interrupt=ack) => stopCompanionWorker(pid,interrupt,stop,runtime) };
}

for (const code of [128,255]) {
  test("confirmed interrupt tolerates taskkill "+code+" only after verified worker exit", async () => {
    const f = fixture({onStop:set => { set("ESRCH"); throw taskkill(code); }});
    await f.run();
    assert.deepEqual(f.calls, ["probe","stop","probe"]);
  });
}
test("a worker that has already exited receives no termination request", async () => {
  const f=fixture({state:"ESRCH"});
  await f.run();
  assert.deepEqual(f.calls, ["probe"]);
});
test("short delay in worker exit does not send a second termination request",async()=>{
  const f=fixture({onStop:set=>{setTimeout(()=>set("ESRCH"),10);throw taskkill(128)}});
  await f.run();
  assert.equal(f.calls.filter(x=>x==="stop").length,1);
  assert.ok(f.calls.length>=4);
});
for (const [why,opts,interrupt] of [
  ["worker is still alive",{},ack],
  ["access denied during probe",{state:"EPERM"},ack],
  ["no interrupt acknowledgement",{state:"ESRCH"},{...ack,interrupted:false}],
  ["direct connection",{state:"ESRCH"},{...ack,transport:"direct"}],
  ["other platform",{state:"ESRCH",platform:"linux"},ack],
]) {
  test("keeps the original cancellation error when "+why,async()=>{
    const original=taskkill(128);
    const f=fixture({...opts,onStop:()=>{throw original}});
    await assert.rejects(f.run(interrupt), e=>e===original);
    assert.equal(f.calls.filter(x=>x==="stop").length,1);
    if(opts.platform||interrupt!==ack) assert.deepEqual(f.calls,["stop"]);
  });
}
test("unrelated failures never become successful cancellation",async()=>{
  for(const original of [taskkill(5),taskkill(128,pid+1),taskkill(1280),error("EIO")]){
    const f=fixture({onStop:set=>{set("ESRCH");throw original}});
    await assert.rejects(f.run(),e=>e===original);
    assert.deepEqual(f.calls,["probe","stop"]);
  }
});
