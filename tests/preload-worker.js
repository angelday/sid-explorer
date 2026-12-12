const path = require("path"), here = f => path.join(__dirname, "..", f);
// The preload worker of the page, run under node: it scans the songs it is asked for, newest request first, stops while
// paused, and sends states that a jump can start from. The worker code is the WORKER string in src/page.html.
const hash = x => require("crypto").createHash("md5").update(x).digest("hex");
const { test, after } = require("node:test"), assert = require("node:assert"), fs = require("fs"), os = require("os");
const { Worker } = require("worker_threads");
const { openTune, SavedStates } = require(here("src/engine.js"));
const { RebuiltPlayer } = require(here("src/rebuild.js"));

const page = fs.readFileSync(here("src/page.html"), "utf8");
const body = page.match(/const WORKER = `([\s\S]*?)`;/)[1];
const engine = (fs.readFileSync(here("src/engine.js"), "utf8") + "\n" + fs.readFileSync(here("src/rebuild.js"), "utf8"))
  .replace('if (typeof module !== "undefined") Object.assign(globalThis, require("./engine.js"));', ""); // one file, as in the page
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sid-worker-")), file = path.join(dir, "worker.js");
fs.writeFileSync(file, `const { parentPort } = require("worker_threads");
globalThis.postMessage = (m, transfer) => parentPort.postMessage(m, transfer);
parentPort.on("message", data => globalThis.onmessage({ data }));
${engine}
${body}`);
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const bytes = new Uint8Array(fs.readFileSync(here("tunes/Commando.sid")));
function open(tune = { bytes, rip: null }) {
  const worker = new Worker(file), got = [], waiting = [];
  worker.on("message", m => { got.push(m); waiting.splice(0).forEach(f => f()); });
  worker.on("error", e => { throw e; });
  const next = async (ms = 60000) => { // the next message, or null after ms
    if (!got.length) await new Promise(r => { const timer = setTimeout(r, ms); waiting.push(() => { clearTimeout(timer); r(); }); });
    return got.shift() || null;
  };
  worker.postMessage({ bytes: tune.bytes, sr: 48000, rip: tune.rip });
  return { worker, post: m => worker.postMessage(m), next, got };
}

test("the newest request goes first, and nothing runs while paused", async () => {
  const w = open();
  w.post({ paused: true }); w.post({ scan: 0 }); w.post({ scan: 2 });
  assert.equal(await w.next(1500), null, "paused: no work");
  w.post({ paused: false });
  assert.equal((await w.next()).part, 2, "the newest first");
  assert.equal((await w.next()).part, 0);
  w.worker.terminate();
});

test("the states it sends start a jump that matches a run from the part start", async () => {
  const w = open();
  w.post({ paused: false }); w.post({ scan: 1 });
  const m = await w.next();
  w.worker.terminate();
  assert.equal(m.part, 1);
  assert.ok(m.states.length > 1 && m.states[0].mem && m.states.some(s => s.delta && !s.mem), "full and changed states");
  const t = openTune(Buffer.from(bytes), 48000), p = t.rip.parts[1], target = p.start + Math.floor(p.frames * 0.6);
  t.seek(p.start); t.runSilent(target); const exact = JSON.stringify(t.capture());
  t.saved = new SavedStates(t.rip.parts.length, 48000); t.saved.give(1, m.states);
  t.seekWarm(target);
  assert.equal(JSON.stringify(t.capture()), exact);
});

test("an unknown request is reported, and the worker goes on", async () => {
  const w = open();
  w.post({ paused: false }); w.post({ foo: 1 }); w.post({ scan: "1" }); w.post({ scan: 0 });
  assert.match((await w.next()).failed, /not known/);
  assert.match((await w.next()).failed, /not known/);
  assert.equal((await w.next()).part, 0, "the next request still works");
  w.worker.terminate();
});

test("a worker that is paused does not read the tune, and one that is not does", async () => {
  const w = open({ bytes: new Uint8Array(4), rip: null }); // a file that no reader takes: reading it fails
  w.post({ scan: 0 });
  assert.equal(await w.next(1500), null, "paused: the tune is not read, so nothing fails");
  w.post({ paused: false });
  assert.ok((await w.next()).failed, "unpaused: it reads the tune, and that fails");
  w.worker.terminate();
});

test("a compiled tune: the worker uses the compiled form, and its states start a matching jump", async () => {
  const wiz = new Uint8Array(fs.readFileSync(here("tunes/Galway_Martin-Wizball.sid")));
  const rip = new RebuiltPlayer(Buffer.from(wiz), 48000).compiled();
  const w = open({ bytes: wiz, rip: JSON.stringify(rip) });
  w.post({ paused: false }); w.post({ scan: 1 });
  const m = await w.next();
  w.worker.terminate();
  assert.equal(m.part, 1);
  assert.ok(m.states.length > 1);
  const t = new RebuiltPlayer(Buffer.from(wiz), 48000, true).load(rip), p = t.rip.parts[1], target = p.start + Math.floor(p.frames * 0.5);
  t.seek(p.start); t.runSilent(target); const exact = t.capture();
  t.saved = new SavedStates(t.rip.parts.length, 48000); t.saved.give(1, m.states);
  t.seekWarm(target); const got = t.capture();
  for (const f of ["frame", "k", "cpu", "rb"]) assert.deepEqual(got[f], exact[f], f); // rb holds the timer (latch) and the call routine
  for (const c of [got, exact]) { delete c.chip.dcx; delete c.chip.dcy; } // the output filter: see seek-warm.js
  assert.deepEqual(got.chip, exact.chip, "chip");
  assert.equal(hash(got.mem), hash(exact.mem));
});

test("a tune that no reader knows, with no found form, is reported at once and not read again", async () => {
  const wiz = new Uint8Array(fs.readFileSync(here("tunes/Galway_Martin-Wizball.sid"))); // reading it takes seconds
  const w = open({ bytes: wiz, rip: null }), t0 = Date.now();
  w.post({ paused: false }); w.post({ scan: 0 });
  assert.ok((await w.next(20000)).failed, "a failure message");
  assert.ok(Date.now() - t0 < 1500, "it did not read the tune");
  w.worker.terminate();
});

test("a song that does not exist is reported, and the worker goes on", async () => {
  const w = open();
  w.post({ paused: false }); w.post({ scan: 99 }); 
  assert.match((await w.next()).failed, /no song 99/);
  w.post({ scan: -1 });
  assert.match((await w.next()).failed, /no song -1/);
  w.post({ scan: 0 });
  assert.equal((await w.next()).part, 0, "a real song still works");
  w.worker.terminate();
});

test("a worker paused in the middle of a song goes on from there when it is let go", async () => {
  const w = open();
  w.post({ paused: false }); w.post({ scan: 0 }); // the first song of Commando is long
  await new Promise(r => setTimeout(r, 150)); w.post({ paused: true });
  await new Promise(r => setTimeout(r, 300)); // the pause arrives between two slices of work
  assert.equal(await w.next(1500), null, "paused: nothing is sent");
  w.post({ paused: false });
  const m = await w.next();
  assert.equal(m.part, 0, "the song is finished");
  assert.ok(m.states.length > 1);
  const t = openTune(Buffer.from(bytes), 48000), p = t.rip.parts[0], target = p.start + Math.floor(p.frames * 0.5);
  t.seek(p.start); t.runSilent(target); const exact = JSON.stringify({ ...t.capture(), mem: 0, chip: null });
  t.saved = new SavedStates(t.rip.parts.length, 48000); t.saved.give(0, m.states);
  t.seekWarm(target);
  assert.equal(JSON.stringify({ ...t.capture(), mem: 0, chip: null }), exact, "its states are good");
  w.worker.terminate();
});

test("a request that fails does not strand the ones behind it", async () => {
  const w = open();
  w.post({ paused: true }); w.post({ scan: 0 }); w.post({ scan: 99 }); w.post({ scan: 1 });
  w.post({ paused: false }); // the newest first: 1, then 99 (fails), then 0
  assert.equal((await w.next()).part, 1);
  assert.match((await w.next()).failed, /no song 99/);
  assert.equal((await w.next()).part, 0, "the request behind the failed one is still done");
  w.worker.terminate();
});

test("a broken tune is reported, not thrown", async () => {
  const w = open({ bytes: new Uint8Array(4), rip: null });
  w.post({ paused: false }); w.post({ scan: 0 });
  assert.ok((await w.next()).failed, "a failure message");
  w.worker.terminate();
});
