const path = require("path"), here = f => path.join(__dirname, "..", f);
// The parts of a jump that tests/seek-warm.js does not reach: the steps and a stop halfway, the ends of a part, the
// saved states as changes, the light run, and the skip that leaves out the filter.
const { test } = require("node:test"), assert = require("node:assert"), fs = require("fs");
const { SID, openTune, SavedStates, scanNeeded, startScan, planWorker, ScanPool, trimSaved } = require(here("src/engine.js"));
const { RebuiltPlayer } = require(here("src/rebuild.js"));
const hash = x => require("crypto").createHash("md5").update(x).digest("hex");
const open = name => openTune(fs.readFileSync(here("tunes/" + name)), 48000);
// the output filter (dcx, dcy) is compared to 12 places: a light run leaves it about 1e-64 from a full run (see seek-warm.js)
const state = t => { const c = t.capture(); for (const f of ["dcx", "dcy"]) c.chip[f] = +c.chip[f].toFixed(12); return hash(JSON.stringify({ ...c, mem: hash(t.mem) })); };

test("a jump gives up the thread in steps, and a stop halfway puts the player back", () => {
  const t = open("Commando.sid"), p = t.rip.parts[0], target = p.start + Math.floor(p.frames * 0.9);
  t.seek(p.start + 300); t.runSilent(p.start + 400);
  t.sliceMs = 0; // give up the thread at every step, so that the count of steps does not depend on the speed of the machine
  const before = t.capture(), at = state(t);
  const it = t.seekWarmSteps(target); let steps = 0;
  while (steps < 3 && !it.next().done) steps++;
  assert.equal(steps, 3, "the jump has more than three steps");
  assert.notEqual(state(t), at, "it is on its way");
  t.restore(before); // what the page does when you stop it
  assert.equal(state(t), at, "back where it was");
  assert.deepEqual(t.chip.save(), before.chip, "the chip too");
});

test("a jump to the first and the last call of a part", () => {
  const t = open("Commando.sid"), p = t.rip.parts[1], last = p.start + p.frames - 1;
  for (const target of [p.start, last]) {
    t.saved = null; t.seek(p.start); t.runSilent(target); const exact = state(t);
    t.seek(p.start + 50); t.seekWarm(target);
    assert.equal(t.frame, target);
    assert.equal(state(t), exact, `frame ${target}`);
  }
  t.saved = null; t.seek(p.start); t.seekWarm(p.start); // the first call of the part: nothing to run
  assert.equal(t.seekWarm(p.start), 0);
});

test("saved states kept as changes give back the memory of a full run", () => {
  const t = open("Commando.sid"), k = 0, p = t.rip.parts[k];
  for (const _ of t.scanPart(k, 2)); // a state every 2 s: about 100 of them
  const list = t.saved.states(k);
  assert.ok(list.length > 8 && list.some(s => !s.mem), "full states and changes");
  for (const i of [1, 2, 3, 4, 5, 9]) {
    t.seek(p.start); t.runSilent(list[i].frame);
    assert.equal(hash(t.saved.state(k, i).mem), hash(t.mem), `state ${i}`);
  }
});

test("the light run keeps everything but the output filter, at other sample rates too", () => {
  // Tour De Force has voices through the filter. At 300 kHz the chip steps less than a cycle at a time, so some steps move nothing.
  for (const [name, rate, mute] of [["Commando.sid", 48000, 0], ["Tour_De_Force.sid", 48000, 0], ["Tour_De_Force.sid", 44100, 0], ["Commando.sid", 96000, 0],
    ["Tour_De_Force.sid", 300000, 0], ["Tour_De_Force.sid", 48000, 2]]) {
    const t = openTune(fs.readFileSync(here("tunes/" + name)), rate); t.chip.mute = mute;
    const k = t.rip.parts.length - 1, p = t.rip.parts[k], target = p.start + Math.min(1500, Math.floor(p.frames * 0.5));
    const run = fast => { t.seek(p.start); t.left = 0; t.chip.frac = 0; for (const _ of t.runSilentSteps(target, { keep: true, fast })); const c = t.capture(); delete c.chip.dcx; delete c.chip.dcy; return hash(JSON.stringify(c)); };
    assert.equal(run(true), run(false), `${name} at ${rate}, mute ${mute}`);
  }
});

test("a jump reports its progress: from 0 towards 1, and never back", () => {
  const t = open("Commando.sid"), p = t.rip.parts[0], target = p.start + p.frames - 50;
  t.sliceMs = 0;
  const progress = () => { const seen = []; const it = t.seekWarmSteps(target); for (let r = it.next(); !r.done; r = it.next()) seen.push(r.value); return seen; };
  const check = (seen, what) => {
    assert.ok(seen.length > 5, `${what}: many steps`);
    assert.ok(seen.every(f => f >= 0 && f <= 1), `${what}: in 0 to 1`);
    assert.ok(seen.every((f, i) => i === 0 || f >= seen[i - 1]), `${what}: never back`);
    assert.ok(seen[seen.length - 1] > 0.5, `${what}: it ends well on its way`);
  };
  t.saved = null; check(progress(), "without saved states");
  for (const _ of t.scanPart(0, 10)); // states every 10 s
  const fromState = progress(); check(fromState, "from a saved state");
  assert.ok(fromState[fromState.length - 1] > 0.9, "from a saved state it is one run, to the point");
});

test("the sample rate can change while a run is on its way", () => {
  const t = open("Commando.sid"), p = t.rip.parts[0], target = p.start + 400;
  t.sliceMs = 0;
  t.seek(p.start); t.left = 0; t.chip.frac = 0;
  const it = t.runSilentSteps(target, { keep: true, fast: true }); let n = 0;
  for (let r = it.next(); !r.done; r = it.next()) if (++n === 2) t.chip.setRate(44100); // a page that starts its audio
  assert.equal(t.frame, target);
  for (const v of t.chip.v) assert.ok(Number.isFinite(v.acc) && v.env >= 0 && v.env <= 255);
  assert.ok(Number.isFinite(t.chip.lp) && Number.isFinite(t.chip.bp));
  assert.ok(Math.abs(t.chip.cps - t.chip.clock / (44100 * t.chip.os)) < 1e-9, "the chip steps at the new rate");
});

test("a stop halfway puts a rebuilt player back, with its timer and call routine", () => {
  const t = new RebuiltPlayer(fs.readFileSync(here("tunes/Galway_Martin-Wizball.sid")), 48000), p = t.rip.parts[1];
  t.sliceMs = 0;
  t.seek(p.start + 200); t.runSilent(p.start + 260);
  const before = t.capture(), at = JSON.stringify(before);
  const it = t.seekWarmSteps(p.start + Math.floor(p.frames * 0.9)); let n = 0;
  while (n < 3 && !it.next().done) n++;
  assert.equal(n, 3);
  t.restore(before);
  const after = t.capture();
  assert.equal(JSON.stringify(after), at, "the same state, rb included");
  assert.ok(before.rb.latch > 0 || before.rb.playAt, "the state holds the timer and the call routine");
});

test("a scan keeps no state after the last one, and does not run on to the end of the part", () => {
  const t = open("Commando.sid"), p = t.rip.parts[2];
  for (const _ of t.scanPart(2, 600)); // one state every 10 minutes: only the first
  assert.equal(t.saved.states(2).length, 1);
  assert.equal(t.frame, p.start, "it stopped at the state, with no run to the end");
  assert.ok(t.saved.isDone(2));
  // a spacing that ends exactly at the last call: no run to the end for a state that is never kept
  const every = (p.frames - 1) * t.frameCycles / t.chip.clock;
  t.saved = null; for (const _ of t.scanPart(2, every)); // the spacing, in seconds, is the length of the part less one call
  assert.equal(t.saved.states(2).length, 1);
  assert.equal(t.frame, p.start);
});

test("saved states: full and changed ones, their size, and a part going to another thread as it is scanned", () => {
  const full = () => ({ frame: 0, mem: new Uint8Array(65536) });
  const saved = new SavedStates(2, 48000);
  assert.equal(saved.bytes(), 0);
  saved.begin(0);
  const mk = i => { const x = full(); x.frame = i * 10; x.mem[7] = i; return x; };
  for (let i = 0; i < 3; i++) saved.add(0, mk(i));
  saved.reach(0, 25);
  // what is new goes to the other thread; the scan goes on from there (the next changes are against the memory of the state before)
  const first = saved.takeNew(0);
  assert.deepEqual(first.states.map(x => !!x.mem), [true, false, false], "every fourth is full");
  assert.equal(first.upTo, 25); assert.equal(first.done, false);
  assert.equal(first.buffers.length, 1 + 2 * 2, "one full memory, two sets of changes");
  assert.equal(saved.states(0).length, 0, "the states are let go");
  for (let i = 3; i < 6; i++) saved.add(0, mk(i));
  saved.reach(0, 55); saved.finish(0);
  const second = saved.takeNew(0);
  assert.deepEqual(second.states.map(x => !!x.mem), [false, true, false], "and the cadence goes on across the two sets");
  assert.equal(second.done, true);
  const other = new SavedStates(2, 48000);
  other.append(1, first.states, first.upTo, first.done);
  assert.equal(other.nearest(1, 15), 1, "a state that has come can be used for a frame up to how far the scan is");
  assert.equal(other.nearest(1, 25), 2);
  assert.equal(other.nearest(1, 26), -1, "and not beyond");
  assert.equal(other.isDone(1), false);
  other.append(1, second.states, second.upTo, second.done);
  assert.ok(other.isDone(1));
  assert.equal(other.nearest(1, 5000), 5, "a finished part is used for any frame");
  assert.equal(other.state(1, 4).mem[7], 4, "the memory put back together from the changes, across the two sets");
  assert.equal(other.state(1, 3).mem[7], 3);
  assert.equal(other.progress(1, 0, 100), 1);
  const part = new SavedStates(1, 48000); part.begin(0); part.reach(0, 40);
  assert.equal(part.progress(0, 0, 100), 0.4); assert.equal(part.progress(0, 50, 100), 0, "nothing before the start");
  assert.equal(other.bytes(), 2 * (65536 + 2000) + 4 * (1 * 3 + 2000), "two full states, and four that changed one byte (or none)");
  assert.ok(other.has(1) && !other.has(2) && !other.has(-1));
  for (const k of [null, "", false, 0.5, undefined, NaN, "1"]) assert.equal(other.has(k), false, `has(${String(k)})`);
  assert.throws(() => other.append(0, [null], 1, false), /not states/);
  assert.throws(() => other.append(0, [], NaN, false), /not states/);
});

// a jump with a damaged saved state: the state is not used, the part is let go, and the jump runs from the start of the part
function damagedJump(t, k, target, hurt, what) {
  const p = t.rip.parts[k];
  t.saved = null; t.seek(p.start); t.runSilent(target); const exact = state(t);
  t.saved = null; for (const _ of t.scanPart(k, 2)); // a state every 2 s
  hurt(t.saved.states(k));
  const warn = console.warn; let warned = 0; console.warn = () => { warned++; };
  let ran; try { ran = t.seekWarm(target); } finally { console.warn = warn; }
  assert.equal(warned, 1, `${what}: a warning`);
  assert.equal(t.saved.isDone(k), false, `${what}: the part is let go`);
  assert.equal(ran, target - p.start, `${what}: a jump from the start of the part`);
  assert.equal(state(t), exact, `${what}: the player and the chip are where a full run puts them`);
}

test("a saved state that cannot be trusted is not used, and the jump runs from the start of the part", () => {
  const t = open("Commando.sid"), k = 2, p = t.rip.parts[k];
  const full = p.start + 60, delta = p.start + 120; // before the second state: the first one is the closest, a full one. Then the second, a change
  const at = (states, target) => states.findLast(x => x.frame <= target);
  const cases = [
    ["memory of the wrong size", full, st => { at(st, full).mem = new Uint8Array(100); }],
    ["a frame from another part", full, st => { at(st, full).frame = t.rip.parts[0].start + 5; }],
    ["no cpu", full, st => { at(st, full).cpu = null; }],
    ["a chip without voices", full, st => { at(st, full).chip = {}; }],
    ["a chip that only looks like it has voices", full, st => { at(st, full).chip.v = { length: 3 }; }],
    ["another part", full, st => { at(st, full).k = k + 1; }],
    ["no part number on a player that has one", full, st => { at(st, full).k = undefined; }],
    ["time left over that is not a number", full, st => { at(st, full).left = Infinity; }],
    ["the part of a sample that is not a number", full, st => { at(st, full).chip.frac = NaN; }],
    ["a hole in the list", full, st => { st.splice(1, 0, null); }],
    ["changes that do not fit", delta, st => { const d = at(st, delta).delta; d.to = d.to.slice(0, Math.max(0, d.to.length - 1)); }],
    ["no changes in a state that has no memory", delta, st => { at(st, delta).delta = undefined; }],
    ["no full state to start from", delta, st => { st[0].mem = null; }],
  ];
  for (const [what, target, hurt] of cases) {
    damagedJump(t, k, target, hurt, what);
  }
});

test("a damaged saved state of a rebuilt tune is not used either", () => {
  const t = new RebuiltPlayer(fs.readFileSync(here("tunes/Galway_Martin-Wizball.sid")), 48000), k = 0, p = t.rip.parts[k], target = p.start + 30;
  const first = st => st[0];
  for (const [what, hurt] of [
    ["no timer state", st => { first(st).rb = undefined; }],
    ["no call routine", st => { first(st).rb.playAt = null; }],
    ["a call rate of zero", st => { first(st).rb.frameCycles = 0; }],
    ["a table that is not a list", st => { first(st).rb.stop = null; }],
    ["an address that is not one", st => { first(st).rb.stop = [70000]; }],
    ["flags of the wrong size", st => { first(st).rb.flags = [0]; }],
  ]) damagedJump(t, k, target, hurt, what);
});

test("a scan after the sample rate changed makes states for the new rate", () => {
  const t = open("Commando.sid");
  for (const _ of t.scanPart(2, 2));
  assert.equal(t.saved.rate, 48000);
  t.chip.setRate(44100);
  for (const _ of t.scanPart(1, 20));
  assert.equal(t.saved.rate, 44100, "a new set, for the new rate");
  assert.ok(!t.saved.isDone(2), "the states of the old rate are gone");
  const p = t.rip.parts[1];
  assert.ok(t.savedState(1, p.start + 600), "and the new ones are used");
});

test("saved states of another sample rate or another tune are not used, and are kept", () => {
  const t = open("Commando.sid"), k = 2, p = t.rip.parts[k], target = p.start + 300;
  for (const _ of t.scanPart(k, 2));
  const mine = t.saved;
  assert.ok(t.savedState(k, target), "the states fit");
  t.saved = new SavedStates(t.rip.parts.length, 44100); t.saved.give(k, mine.states(k)); // the same states, said to be for another rate
  assert.equal(t.savedState(k, target), null, "another sample rate");
  assert.ok(t.saved.isDone(k), "it is not the states that are wrong, so they stay");
  t.saved = new SavedStates(t.rip.parts.length + 1, mine.rate); t.saved.give(k, mine.states(k)); // from a tune with more parts
  assert.equal(t.savedState(k, target), null, "another tune");
  t.saved = null; assert.equal(t.savedState(k, target), null, "no states at all");
});

// the page's side of a scan: what a worker has made since the last time goes into a SavedStates, as the page does with a message
function pageTakes(worker, page, k, gen) {
  const m = worker.saved.takeNew(k), taken = page.isCurrent(k, gen);
  if (taken) page.append(k, m.states, m.upTo, m.done);
  return { m, taken };
}

test("a scan stopped halfway: the part is usable up to where the scan has got, and not beyond", () => {
  const t = open("Commando.sid"), k = 0, p = t.rip.parts[k], page = new SavedStates(t.rip.parts.length, 48000);
  t.sliceMs = 0;
  const it = t.scanPart(k, 2); // a state every 2 s (a step is one call of the player: 20 ms)
  const reached = [];
  let chunks = 0, gotStates = 0;
  for (let n = 0; n < 3000 && gotStates < 4; n++) {
    it.next(); reached.push(t.saved.upTo(k));
    if (n % 50 === 49) { const { m, taken } = pageTakes(t, page, k, 0); chunks++; gotStates += m.states.length; assert.ok(taken); }
  }
  assert.ok(chunks >= 2 && gotStates >= 4, "several pieces, with states in them");
  assert.ok(reached.every((f, i) => i === 0 || f >= reached[i - 1]), "the scan only goes forward");
  assert.ok(!page.isDone(k));
  const upTo = page.upTo(k), states = page.states(k);
  assert.ok(upTo > states[states.length - 1].frame && upTo < p.start + p.frames, "the scan is past its last state and not done");
  assert.ok(page.progress(k, p.start, p.frames) > 0 && page.progress(k, p.start, p.frames) < 1);
  assert.equal(page.nearest(k, upTo), states.length - 1, "a frame the scan has passed: the last state");
  assert.equal(page.nearest(k, upTo + 1), -1, "a frame it has not: none");
  // a jump on the part that is partly there starts from a state, and matches a full run
  const target = upTo - 3, exact = (() => { t.saved = null; t.seek(p.start); t.runSilent(target); return JSON.stringify({ ...t.capture(), mem: 0, chip: null }); })();
  t.saved = page;
  const lead = t.seekWarm(target);
  assert.ok(lead <= 2 * 50 + 50, "it ran from a state (at most 2 s of calls and a little), not from the start");
  assert.equal(JSON.stringify({ ...t.capture(), mem: 0, chip: null }), exact, "and ended where a full run does");
});

test("a message with no states in it, only how far the scan has got, moves the frontier", () => {
  const page = new SavedStates(1, 48000), x = { frame: 0, mem: new Uint8Array(65536) };
  page.append(0, [x], 100, false);
  assert.equal(page.upTo(0), 100);
  page.append(0, [], 350, false); // nothing new but the frontier
  assert.equal(page.upTo(0), 350); assert.equal(page.states(0).length, 1);
  assert.equal(page.nearest(0, 300), 0); assert.equal(page.nearest(0, 351), -1);
  page.append(0, [], 200, false); assert.equal(page.upTo(0), 350, "the frontier does not go back");
});

test("states of an older scan are told from the current one, and states that do not follow on are refused", () => {
  const page = new SavedStates(1, 48000), full = f => ({ frame: f, mem: new Uint8Array(65536) }), change = f => ({ frame: f, mem: null, delta: { at: new Uint16Array(0), to: new Uint8Array(0) } });
  const g0 = page.gen(0);
  assert.ok(page.isCurrent(0, g0));
  page.begin(0);
  assert.equal(page.gen(0), g0 + 1, "each begin is a new scan");
  assert.equal(page.isCurrent(0, g0), false, "the old scan is not the current one");
  assert.ok(page.isCurrent(0, page.gen(0)));
  for (const bad of [undefined, null, "1", 1.5, NaN]) assert.equal(page.isCurrent(0, bad), false, `a scan number of ${String(bad)}`);
  assert.equal(page.isCurrent(3, 0), false, "no such part");
  page.append(0, [full(0)], 10, false);
  assert.throws(() => page.append(0, [full(0)], 20, false), /out of order/, "the same frame again");
  assert.throws(() => page.append(0, [change(5), full(3)], 20, false), /out of order/);
  const empty = new SavedStates(1, 48000);
  assert.throws(() => empty.append(0, [change(5)], 20, false), /start with a change/, "a change with no memory before it");
  assert.equal(empty.states(0).length, 0, "and nothing was taken in");
  empty.append(0, [full(0), change(10)], 20, false); // a full state first, then changes
  assert.equal(empty.states(0).length, 2);
});

test("whatever shows the states is told when they change", () => {
  const s = new SavedStates(1, 48000); let told = 0; s.onChange = () => told++;
  s.begin(0); assert.equal(told, 1);
  s.append(0, [{ frame: 0, mem: new Uint8Array(65536) }], 5, false); assert.equal(told, 2);
  s.reach(0, 9); assert.equal(told, 3);
  s.finish(0); assert.equal(told, 4);
  s.give(0, [{ frame: 0, mem: new Uint8Array(65536) }]); assert.ok(told >= 5, "a whole part at once");
});

test("a finished part that is handed over is empty on the sender, and an unfinished one keeps its place", () => {
  const w = new SavedStates(1, 48000); w.begin(0);
  w.add(0, { frame: 0, mem: new Uint8Array(65536) }); w.reach(0, 30);
  const first = w.takeNew(0);
  assert.equal(first.done, false); assert.equal(w.upTo(0), 30, "it is on its way: the frontier stays");
  w.add(0, { frame: 10, mem: new Uint8Array(65536) }); w.reach(0, 60); w.finish(0);
  const last = w.takeNew(0);
  assert.equal(last.done, true);
  assert.equal(w.isDone(0), false, "a part with the other side is not done here: nothing is left to use");
  assert.equal(w.states(0).length, 0); assert.equal(w.upTo(0), -Infinity); assert.equal(w.nearest(0, 5), -1);
});

test("a part that was half there, in a tune you left and came back to, is scanned again from the start", () => {
  const t = open("Commando.sid"), k = 2, p = t.rip.parts[k], page = new SavedStates(t.rip.parts.length, 48000); // the short part, 10 s
  t.sliceMs = 0;
  const asked1 = new Map();
  assert.ok(scanNeeded(page, k, asked1), "not asked yet");
  const gen1 = startScan(page, k, asked1);
  assert.equal(gen1, page.gen(k)); assert.equal(scanNeeded(page, k, asked1), false, "asked once");
  const it = t.scanPart(k, 1); for (let n = 0; n < 150; n++) it.next(); // the first worker gets part of the way (3 s)
  assert.ok(pageTakes(t, page, k, gen1).taken);
  const before = page.states(k).length;
  assert.ok(before >= 2 && !page.isDone(k));
  // you leave: that worker stops. You come back: a new worker, and nothing asked yet
  const asked2 = new Map();
  assert.ok(scanNeeded(page, k, asked2), "the new worker has not been asked, and the part is not done");
  const gen2 = startScan(page, k, asked2);
  assert.ok(gen2 > gen1, "a new scan");
  assert.equal(page.states(k).length, before, "what the first worker made stays good for a jump until the new scan sends its first piece");
  assert.ok(page.nearest(k, page.upTo(k)) >= 0);
  const t2 = open("Commando.sid"); t2.sliceMs = 0;
  const it2 = t2.scanPart(k, 1); let doneAt = -1;
  for (let n = 0; n < 5000 && doneAt < 0; n++) { if (it2.next().done) doneAt = n; if (n % 40 === 0 || doneAt >= 0) assert.ok(pageTakes(t2, page, k, gen2).taken); }
  assert.ok(page.isDone(k));
  const frames = page.states(k).map(x => x.frame);
  assert.ok(frames.every((f, i) => i === 0 || f > frames[i - 1]), "in order, with nothing from the first scan twice");
  assert.equal(frames[0], p.start);
  // a message from the first worker, late, is not from the current scan
  assert.equal(page.isCurrent(k, gen1), false, "the first worker's pieces are refused");
  assert.equal(page.isCurrent(k, gen2), true);
});

test("scanNeeded and startScan: ask once, ask again after the states were let go, and never for a part that is done or not there", () => {
  const saved = new SavedStates(2, 48000), asked = new Map();
  assert.equal(scanNeeded(null, 0, asked), false, "no states at all");
  assert.equal(scanNeeded(saved, 5, asked), false, "no such part");
  assert.equal(scanNeeded(saved, -1, asked), false);
  assert.equal(scanNeeded(saved, 0, asked), true);
  assert.equal(scanNeeded(saved, 0, asked), true, "asking is a command: scanNeeded only looks, it does not change what is asked");
  assert.equal(asked.size, 0);
  const g = startScan(saved, 0, asked);
  assert.ok(Number.isInteger(g)); assert.equal(asked.get(0), g);
  assert.equal(scanNeeded(saved, 0, asked), false, "asked");
  saved.begin(0); // a jump found a damaged state and let the part go
  assert.equal(scanNeeded(saved, 0, asked), true, "its scan number changed: ask again");
  const g2 = startScan(saved, 0, asked);
  assert.equal(g2, g + 1, "for the new scan, with no second begin");
  assert.equal(scanNeeded(saved, 0, asked), false);
  saved.append(0, [{ frame: 0, mem: new Uint8Array(65536) }], 1, true);
  assert.equal(scanNeeded(saved, 0, asked), false, "a part that is done");
  assert.equal(scanNeeded(saved, 0, new Map()), false, "a part that is done, asked or not");
  assert.equal(saved.states(0).length, 1, "and its states are not let go");
  // a part with states from an earlier worker: the new worker has not been asked, so the states are replaced by its first piece
  const old = new SavedStates(1, 48000); old.begin(0); old.append(0, [{ frame: 0, mem: new Uint8Array(65536) }], 50, false);
  assert.equal(scanNeeded(old, 0, new Map()), true);
  assert.equal(old.states(0).length, 1, "looking does not let go of anything");
  startScan(old, 0, new Map());
  assert.equal(old.states(0).length, 1, "starting keeps them: they are good for a jump until the new scan sends its first piece");
  assert.ok(old.nearest(0, 40) >= 0);
  old.append(0, [{ frame: 0, mem: new Uint8Array(65536) }, { frame: 10, mem: new Uint8Array(65536) }], 15, false);
  assert.equal(old.states(0).length, 2, "and the first piece takes their place (the same frame again is not out of order)");
  assert.equal(old.upTo(0), 15, "with the frontier of the new scan, not the old one");
});

test("planWorker: a part that a worker has is asked of that worker, then an idle one, then a new one, and at the limit the one played longest ago is replaced", () => {
  const w = (pending, lastPlayed) => ({ pending: new Set(pending), lastPlayed });
  assert.deepEqual(planWorker([], 3), { action: "spawn" }, "no worker yet");
  assert.deepEqual(planWorker([w([1], 1)], 3), { action: "spawn" }, "one is busy, and the limit is two");
  assert.deepEqual(planWorker([w([1, 3], 2), w([2], 1)], 3), { action: "use", index: 0 }, "the worker that has the part (its new scan takes the place of the old one)");
  assert.deepEqual(planWorker([w([1], 1), w([], 2)], 3), { action: "use", index: 1 }, "a worker with nothing left");
  assert.deepEqual(planWorker([w([1], 5), w([2], 3)], 4), { action: "replace", index: 1 }, "at the limit the worker that was played longest ago");
  assert.deepEqual(planWorker([w([2], 3), w([1], 5)], 4), { action: "replace", index: 0 });
  assert.deepEqual(planWorker([w([1], 1), w([2], 2), w([3], 3)], 9, 3), { action: "replace", index: 0 }, "a limit of three");
  assert.deepEqual(planWorker([w([1], 1)], 9, 3), { action: "spawn" }, "below a limit of three");
});

// a pool with fake workers, to see what it asks of them
function fakePool(parts = 8) {
  const saved = new SavedStates(parts, 48000), log = { made: [], stopped: [] };
  const spawn = () => {
    const rec = { id: log.made.length, sent: [], send(m) { this.sent.push(m); }, stop() { log.stopped.push(this.id); } };
    log.made.push(rec); return rec;
  };
  return { saved, log, pool: new ScanPool(saved, spawn, 2) };
}

test("the worker of the song played last and the one before it keep loading: A, B, A, C drops B", () => {
  const { pool, log } = fakePool(), A = 0, B = 1, C = 2;
  assert.equal(pool.want(A), true); assert.equal(pool.want(B), true); // the previous song is A: it keeps loading
  assert.equal(pool.workers.length, 2); assert.deepEqual(log.stopped, []);
  assert.equal(pool.want(A), false, "A is played again: nothing new to ask"); // the previous song is B: it keeps loading
  assert.equal(pool.workers.length, 2); assert.deepEqual(log.stopped, []);
  assert.equal(log.made[0].sent.filter(m => m.scan === A).length, 1, "A was asked once");
  pool.want(C); // the previous song is A: B is neither this nor the one before, so its work is dropped
  assert.deepEqual(log.stopped, [1], "the worker of B is stopped");
  assert.deepEqual(pool.workers.map(w => [...w.pending.keys()]).sort(), [[A], [C]]);
  assert.equal(pool.asked.has(B), false, "B is asked for again when it plays");
  pool.want(B); // B plays again, after C: the older of the other two, A, is dropped
  assert.deepEqual(log.stopped, [1, 0]);
  assert.deepEqual(pool.workers.map(w => [...w.pending.keys()]).sort(), [[B], [C]]);
});

test("a worker that has finished its song stops, so a third song does not have to drop one", () => {
  const { pool, log } = fakePool();
  pool.want(0); pool.want(1);
  const [w0, w1] = pool.workers;
  pool.finished(w0, 0, w0.pending.get(0));
  assert.deepEqual(log.stopped, [0], "no song left: it stops");
  assert.equal(pool.workers.length, 1);
  pool.want(2);
  assert.deepEqual(log.stopped, [0], "room for a new worker: the worker of song 1 keeps going");
  assert.deepEqual(pool.workers.map(w => [...w.pending.keys()]).sort(), [[1], [2]]);
  assert.ok(w1.pending.has(1));
});

test("a scan that was let go still lets its worker stop, and the song is asked for again", () => {
  const { pool, saved, log } = fakePool();
  pool.want(0);
  const rec = pool.workers[0], gen = rec.pending.get(0);
  saved.begin(0); // a jump found a damaged state and let the part go: the scan of the worker is not the current one
  assert.equal(saved.isCurrent(0, gen), false);
  pool.finished(rec, 0, gen); // the worker sends the end of the scan it was asked for, and the page does not take the states
  assert.deepEqual(log.stopped, [0], "it has no song left: it stops, and does not hold one of the two places");
  assert.equal(pool.workers.length, 0);
  assert.equal(pool.want(0), true, "asked again, for the new scan");
  assert.deepEqual(log.made[1].sent, [{ scan: 0, gen: saved.gen(0) }]);
});

test("the end of an older scan of a song that was asked for again does not stop the worker", () => {
  const { pool, saved, log } = fakePool();
  pool.want(0);
  const rec = pool.workers[0], gen1 = rec.pending.get(0);
  saved.begin(0);
  pool.want(0); // asked again: the same worker takes it, and its new scan takes the place of the old one
  assert.equal(pool.workers.length, 1); assert.equal(rec.pending.get(0), saved.gen(0));
  pool.finished(rec, 0, gen1); // the end of the old scan comes late
  assert.deepEqual(log.stopped, [], "the worker is still on the new scan");
  assert.equal(pool.workers.length, 1); assert.ok(rec.pending.has(0));
});

test("a worker that cannot start is not asked, and nothing is begun", () => {
  const saved = new SavedStates(2, 48000), pool = new ScanPool(saved, () => null, 2), gen = saved.gen(0);
  assert.equal(pool.want(0), false);
  assert.equal(pool.asked.size, 0); assert.equal(saved.gen(0), gen, "the part is not on a new scan");
});

test("stopAll stops every worker", () => {
  const { pool, log } = fakePool(); pool.want(0); pool.want(1);
  pool.stopAll();
  assert.deepEqual(log.stopped.sort(), [0, 1]); assert.equal(pool.workers.length, 0);
});

test("progress of a part's saved states: nothing yet, beyond the end, and from a part that does not start at 0", () => {
  const s = new SavedStates(1, 48000);
  assert.equal(s.progress(0, 0, 100), 0, "nothing yet (the frontier is -Infinity)");
  s.reach(0, 150); assert.equal(s.progress(0, 0, 100), 1, "past the end: all of it");
  s.reach(0, 1050); assert.equal(s.progress(0, 1000, 200), 0.25, "a part that starts at 1000");
  s.reach(0, 900); assert.equal(s.progress(0, 1000, 200), 0, "before its start");
});

test("the tunes seen longest ago go first when too much is kept", () => {
  const mk = (n, used) => { const saved = new SavedStates(1); saved.begin(0); for (let i = 0; i < n * 4; i += 4) saved.add(0, { frame: i, mem: new Uint8Array(65536) }); saved.finish(0); return { saved, savedUsed: used }; };
  const a = mk(1, 1), b = mk(1, 2), c = mk(1, 3), keep = mk(1, 4), one = a.saved.bytes();
  assert.equal(one, 65536 + 2000);
  trimSaved([a, b, c, keep], keep, one * 3); // room for three of the four
  assert.equal(a.saved, null, "the oldest goes");
  assert.ok(b.saved && c.saved && keep.saved);
  trimSaved([a, b, c, keep], keep, one); // room for the tune on screen only
  assert.equal(b.saved, null); assert.equal(c.saved, null); assert.ok(keep.saved, "the tune on screen stays");
  trimSaved([keep], keep, 1); assert.ok(keep.saved, "even when it is too big alone");
  trimSaved([undefined, { saved: null }, keep], keep, 1e9); // a tune that was never opened, or has no states
});

test("a skip leaves the oscillators and the envelopes where a run leaves them", () => {
  let seed = 1; const rnd = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0, (seed >>> 8) % n);
  const chipState = c => JSON.stringify([c.frac, c.v.map(({ rise, ...v }) => v)]); // rise is worked out again in each step
  for (const rate of [8000, 44100, 48000, 96000, 300000]) { // at 8 kHz the noise can move twice in a step, at 300 kHz some steps have no cycle
    const run = new SID(rate), skip = new SID(rate), kinds = { sync: 0, test: 0, noise: 0 };
    for (let i = 0; i < 400; i++) {
      for (let j = rnd(6); j > 0; j--) {
        const r = rnd(21), val = rnd(256); run.write(r, val); skip.write(r, val);
      }
      for (const v of run.v) { if (v.ctrl & 2) kinds.sync++; if (v.ctrl & 8) kinds.test++; if (v.ctrl & 0x80) kinds.noise++; }
      const n = 1 + rnd(1024);
      run.advance(n); skip.skip(n);
      assert.equal(chipState(skip), chipState(run), `rate ${rate}, stretch ${i}`);
    }
    assert.ok(kinds.sync && kinds.test && kinds.noise, "sync, the test bit and noise were on at times");
  }
});

// Build a minimal PSID v2 file with init at $1000 and play at $1040.
function makePsid(initCode, playCode, { flags = 0x24, speed = 0 } = {}) {
  const body = new Uint8Array(0x80);
  body.set(initCode, 0);
  body.set(playCode, 0x40);
  const out = new Uint8Array(0x7C + 2 + body.length);
  out.set([0x50, 0x53, 0x49, 0x44], 0); // PSID
  const be16 = (off, v) => { out[off] = v >> 8; out[off + 1] = v & 0xFF; };
  be16(4, 2);       // version
  be16(6, 0x7C);    // data offset
  be16(8, 0);       // load address in body
  be16(10, 0x1000); // init
  be16(12, 0x1040); // play
  be16(14, 1);      // songs
  be16(16, 1);      // start song
  be16(0x14, speed); // bit 0: the song runs on the CIA timer
  be16(0x76, flags); // PAL + 8580 by default (bits 2-3: 1 = PAL, bits 4-5: 2 = 8580)
  out[0x7C] = 0x00; out[0x7D] = 0x10; // PRG load $1000
  out.set(body, 0x7E);
  return out;
}

// Helper for LDA #imm; STA $addr bytes.
const sidWrite = (reg, val) => [0xA9, val, 0x8D, reg & 0xFF, 0xD4];

test("a jump keeps OSC3 and ENV3 right for reads before the point and after it", () => {
  // Play increments $0200 and latches the SID register into $0201 on the given call number.
  const makeLatchTune = (sidReg, targetCall, voice3Setup) => makePsid(
    [
      0xA9, 0x00, 0x8D, 0x00, 0x02, // STA $0200 (call counter)
      0x8D, 0x01, 0x02,             // STA $0201 (latched value)
      ...sidWrite(24, 0x0F),        // volume 15
      ...sidWrite(0, 0x00), ...sidWrite(1, 0x08), // voice 1 tone keeps the tune active
      ...sidWrite(5, 0x00), ...sidWrite(6, 0xF0),
      ...sidWrite(4, 0x21),
      ...voice3Setup,
      0x60,                         // RTS
    ],
    [
      0xEE, 0x00, 0x02,             // INC $0200
      0xAD, 0x00, 0x02,             // LDA $0200
      0xC9, targetCall,             // CMP #targetCall
      0xD0, 0x06,                   // BNE done
      0xAD, sidReg, 0xD4,           // LDA $D4xx
      0x8D, 0x01, 0x02,             // STA $0201
      0x60,                         // done: RTS
    ]
  );

  // Voice 3 oscillator running (sawtooth, non-zero frequency) and voice 3 envelope running (gate on, fast attack).
  const oscSetup = [...sidWrite(14, 0x00), ...sidWrite(15, 0x10), ...sidWrite(18, 0x20)];
  const envSetup = [...sidWrite(14, 0x00), ...sidWrite(15, 0x10), ...sidWrite(19, 0x00), ...sidWrite(20, 0xF0), ...sidWrite(18, 0x11)];
  // An attack of 8 s: at call 220 the envelope is still on its way, so its value depends on every call before it.
  const slowEnvSetup = [...sidWrite(14, 0x00), ...sidWrite(15, 0x10), ...sidWrite(19, 0xF0), ...sidWrite(20, 0xF0), ...sidWrite(18, 0x11)];

  for (const [label, reg, callNo, setup, target = 250] of [
    ["OSC3 on call 2 (before the lead)", 0x1B, 2, oscSetup],
    ["ENV3 on call 2 (before the lead)", 0x1C, 2, envSetup],
    ["OSC3 on call 220 (in the lead)", 0x1B, 220, oscSetup],
    ["OSC3 on call 220 (after the jump)", 0x1B, 220, oscSetup, 219],
    ["ENV3 on call 220 (after the jump)", 0x1C, 220, slowEnvSetup, 219],
  ]) {
    const t = new RebuiltPlayer(makeLatchTune(reg, callNo, setup), 48000);
    const playOn = () => t.runSilent(250, { keep: true }); // past the read, when it comes after the point
    t.saved = null; t.seek(0); t.runSilent(target); playOn();
    const exact = t.mem[0x0201];
    assert.ok(exact > 0, `${label}: expected a non-zero latched value, got ${exact}`);

    for (const _ of t.scanPart(0, 10));
    t.seekWarm(target); playOn();
    assert.equal(t.mem[0x0201], exact, `${label}: cached seek matches continuous playback`);

    t.saved = null; t.sliceMs = 0;
    const progress = [];
    const it = t.seekWarmSteps(target);
    for (let r = it.next(); !r.done; r = it.next()) progress.push(r.value);
    playOn();
    assert.equal(t.mem[0x0201], exact, `${label}: uncached seek matches continuous playback`);
    assert.ok(progress.every(v => v >= 0 && v <= 1), `${label}: progress stays in 0 to 1`);
    assert.ok(progress.every((v, i) => i === 0 || v >= progress[i - 1]), `${label}: progress never goes back`);
  }
});

test("checkpoint restore matches the active mute mask without leaking muted voices", () => {
  const maxAbs = buf => buf.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

  // Single loud filtered voice on voice 0; voice 1 is silent.
  const oneVoice = makePsid(
    [
      ...sidWrite(21, 0x00), ...sidWrite(22, 0x60), // filter cutoff
      ...sidWrite(23, 0x81),                        // route voice 0 through filter, resonance 8
      ...sidWrite(24, 0x1F),                        // LP filter, volume 15
      ...sidWrite(0, 0x00), ...sidWrite(1, 0x08),
      ...sidWrite(5, 0x00), ...sidWrite(6, 0xF0),
      ...sidWrite(4, 0x21),                         // sawtooth, gate on
      0x60,
    ],
    [0x60]
  );

  const t = new RebuiltPlayer(oneVoice, 48000);
  for (const _ of t.scanPart(0, 2));
  const cp = t.saved.states(0)[1].frame;
  assert.ok(cp > 0, "second checkpoint is after part start");

  t.chip.mute = 5; // solo silent voice 1
  const out = new Float32Array(2048);
  t.seekWarm(cp);
  t.chip.render(out, 0, out.length);
  assert.equal(maxAbs(out), 0, "exact checkpoint seek under solo mask is silent");

  t.seekWarm(cp + 5);
  t.chip.render(out, 0, out.length);
  assert.equal(maxAbs(out), 0, "near-checkpoint seek under solo mask is silent");

  // Two filtered voices: voice 0 and voice 1 both routed through the filter.
  const twoVoices = makePsid(
    [
      ...sidWrite(21, 0x00), ...sidWrite(22, 0x60),
      ...sidWrite(23, 0x83),                        // route voices 0 and 1 through filter
      ...sidWrite(24, 0x1F),
      ...sidWrite(0, 0x00), ...sidWrite(1, 0x08),
      ...sidWrite(5, 0x00), ...sidWrite(6, 0xF0),
      ...sidWrite(4, 0x21),
      ...sidWrite(7, 0x00), ...sidWrite(8, 0x0C),
      ...sidWrite(12, 0x00), ...sidWrite(13, 0xF0),
      ...sidWrite(11, 0x21),
      0x60,
    ],
    [0x60]
  );

  const t2 = new RebuiltPlayer(twoVoices, 48000);
  for (const _ of t2.scanPart(0, 2));
  const cp2 = t2.saved.states(0)[1].frame;

  t2.chip.mute = 5; // solo voice 1
  const cont = new Float32Array(2048), jumped = new Float32Array(2048);
  t2.seek(0); t2.runSilent(cp2); t2.chip.render(cont, 0, cont.length);
  t2.seekWarm(cp2); t2.chip.render(jumped, 0, jumped.length);
  let maxDiff = 0;
  for (let i = 0; i < cont.length; i++) maxDiff = Math.max(maxDiff, Math.abs(cont[i] - jumped[i]));
  assert.ok(maxDiff < 1e-6, `soloed filtered voice matches continuous playback (diff ${maxDiff})`);
});

test("a tune that makes its calls shorter near the point still gives the filter and the output time to settle", () => {
  // A held voice with a constant output. The calls are 61,442 cycles apart, and calls 32 to 63 only 1,026.
  const timed = makePsid(
    [
      0xA9, 0x00, 0x8D, 0x00, 0x02,                 // STA $0200 (call counter)
      0xA9, 0x01, 0x8D, 0x04, 0xDC,                 // timer, low byte
      0xA9, 0xF0, 0x8D, 0x05, 0xDC,                 // timer, high byte
      ...sidWrite(24, 0x0F),
      ...sidWrite(5, 0x00), ...sidWrite(6, 0xF0),
      ...sidWrite(4, 0x21),                         // sawtooth at frequency 0, gate on
      0x60,
    ],
    [
      0xEE, 0x00, 0x02,                             // INC $0200
      0xAD, 0x00, 0x02, 0x29, 0x20,                 // LDA $0200, AND #$20
      0xF0, 0x04, 0xA9, 0x04, 0xD0, 0x02,           // the high byte is $04 for calls 32 to 63
      0xA9, 0xF0,                                   // and $F0 for the others
      0x8D, 0x05, 0xDC, 0x60,
    ],
    { speed: 1 }
  );
  for (const rate of [48000, 8000]) { // at 8 kHz the output stage takes longer to settle
    const t = new RebuiltPlayer(timed, rate);
    const sound = () => { const out = new Float32Array(256); t.step(); t.chip.render(out, 0, out.length); return out; };
    const same = (a, b, what) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) < 1e-9), `${what}, ${rate} Hz: first samples ${b[0]}, a full run has ${a[0]}`);
    for (const mute of [0, 6]) for (const target of [45, 62]) {
      t.chip.mute = mute;
      t.saved = null; t.seek(0); t.runSilent(target); const exact = sound();
      t.seekWarm(target); same(exact, sound(), `no saved states, mute ${mute}, frame ${target}`);
      for (const seconds of [10, 1]) { // 10 s: only the state at frame 0 is near. 1 s: one is too close to the point for a mute
        t.chip.mute = 0; for (const _ of t.scanPart(0, seconds)); t.chip.mute = mute;
        t.seekWarm(target); same(exact, sound(), `a state every ${seconds} s, mute ${mute}, frame ${target}`);
      }
    }
  }
});

test("a short lead does not leave out the sound just before the point", () => {
  const t = open("Tour_De_Force.sid"), target = 500;
  t.seek(0); t.runSilent(target); const exact = state(t);
  t.seekWarm(target, 0); assert.equal(state(t), exact, "a jump with no lead");
  t.seek(0); t.runSilent(target, { lead: 10 }); assert.equal(state(t), exact, "a lead without fast changes nothing");
});
