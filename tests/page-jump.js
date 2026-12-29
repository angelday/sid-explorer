const path = require("path"), here = f => path.join(__dirname, "..", f);
// Tests the pause-cancel behavior of jump.run/jump.cancel/toggle in src/page.html with a mocked AudioContext.
const { test } = require("node:test"), assert = require("node:assert"), fs = require("fs"), vm = require("vm");

function loadPage() {
  const html = fs.readFileSync(here("src/page.html"), "utf8");
  const engine = fs.readFileSync(here("src/engine.js"), "utf8");
  const rebuild = fs.readFileSync(here("src/rebuild.js"), "utf8");
  const commandoB64 = fs.readFileSync(here("tunes/Commando.sid")).toString("base64");

  const scripts = [...html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)];
  let mainScript = scripts[scripts.length - 1][1];
  // Inject Commando.sid for all built-in placeholders so startup stays fast and self-contained.
  mainScript = mainScript.replace(/__SID_[A-Z_]+__/g, commandoB64);
  // Prevent auto-opening the intro dialog or switching default tune at load time.
  mainScript = mainScript.replace("startDefault();\nshowIntro(true);", "");
  mainScript = mainScript.replace("const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));", "const nextFrame = () => new Promise(r => setTimeout(r, 0));");
  // Export internal symbols onto globalThis.__page for inspection.
  mainScript = mainScript.replace(/\}\s*$/, `
globalThis.__page = {
  get cur() { return cur; },
  get player() { return player; },
  get toNext() { return toNext; },
  get queue() { return queue; },
  get playing() { return playing; },
  get node() { return node; },
  get ctx() { return ctx; },
  jump,
  toggle,
  loop,
  seek,
  setSeg() { return segs[0]; },
};
}`);

  const makeEl = () => ({
    textContent: "", innerHTML: "", value: "0", hidden: false, disabled: false,
    clientWidth: 400, clientHeight: 400, offsetWidth: 40,
    style: { setProperty() {}, getPropertyValue() { return "0%"; } },
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      toggle(c, f) { const on = f === undefined ? !this.set.has(c) : !!f; on ? this.set.add(c) : this.set.delete(c); return on; },
      contains(c) { return this.set.has(c); },
    },
    children: [],
    setAttribute() {}, getAttribute() { return ""; },
    addEventListener() {}, removeEventListener() {},
    querySelector() { return makeEl(); },
    querySelectorAll(sel) { return sel === ".seg" ? [makeEl()] : []; },
    closest(sel) { return sel === ".voice" ? makeEl() : null; },
    getBoundingClientRect() { return { left: 0, right: 400, top: 0, height: 20, width: 400 }; },
    getContext() { return new Proxy({}, { get: () => () => {} }); },
    showModal() {}, close() {}, focus() {}, blur() {},
  });

  const els = new Map();
  const getEl = id => { if (!els.has(id)) els.set(id, makeEl()); return els.get(id); };
  const segEl = makeEl();
  const doc = {
    body: makeEl(),
    documentElement: makeEl(),
    hidden: false,
    activeElement: makeEl(),
    getElementById: getEl,
    querySelector: () => makeEl(),
    querySelectorAll: sel => sel === ".seg" ? [segEl] : [],
    addEventListener() {},
    createRange: () => ({ selectNodeContents() {}, getBoundingClientRect: () => ({ top: 0, height: 20 }) }),
  };

  let fakeNow = 0;
  const rafs = [];
  class FakeAudioContext {
    constructor() {
      this.sampleRate = 48000;
      this.outputLatency = 0;
      this.destination = {};
      this.suspended = false;
    }
    get currentTime() { return fakeNow; }
    createScriptProcessor() {
      return { onaudioprocess: null, connect() {}, disconnect() {} };
    }
    async suspend() { this.suspended = true; }
    async resume() { this.suspended = false; }
  }

  const sandbox = {
    console, performance, setTimeout, clearTimeout, atob, btoa,
    Uint8Array, Uint16Array, Int8Array, Int32Array, Float32Array, Float64Array,
    Math, Map, Set, Array, Object, Number, String, JSON, Date, Promise, Error, RegExp,
    window: null,
    document: doc,
    localStorage: { getItem: () => null, setItem() {} },
    getComputedStyle: () => ({ getPropertyValue: () => "#000000" }),
    ResizeObserver: class { observe() {} },
    AudioContext: FakeAudioContext,
    requestAnimationFrame: cb => { rafs.push(cb); return rafs.length; },
    addEventListener() {},
    setFakeTime: t => { fakeNow = t; },
    getFakeTime: () => fakeNow,
    flushRaf: () => { const cbs = rafs.splice(0); for (const cb of cbs) cb(); },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  // Load engine and rebuilder without CommonJS require side effects.
  vm.runInContext(engine.replace(/if \(typeof module !== "undefined"\) module\.exports =[\s\S]*$/, ""), sandbox);
  vm.runInContext(rebuild.replace(/if \(typeof module !== "undefined"\).*\n/, "").replace(/if \(typeof module !== "undefined"\) \{[\s\S]*$/, ""), sandbox);
  vm.runInContext(mainScript, sandbox);
  return sandbox;
}

function fireAudio(page, n, playbackTime) {
  const data = new Float32Array(n);
  page.node.onaudioprocess({
    playbackTime,
    outputBuffer: { getChannelData: () => data },
  });
  return data;
}

// late: how far the clock goes between the last screen update and the click. After 21 ms the next frame is due.
for (const late of [0, 0.021]) for (const elapsed of [0, 0.5]) {
  test(`pausing to cancel a seek preserves pre-seek playhead and toNext (${late} s after the last screen update, clock elapsed ${elapsed} s)`, async () => {
    const sb = loadPage();
    const page = sb.__page;
    page.seek(0);
    await page.toggle(); // start playback
    assert.equal(page.playing, true);

    const spf = page.ctx.sampleRate * page.player.frameCycles / page.player.chip.clock;
    // Step frame 1 (displayed) and frames 2, 3, 4 (rendered ahead), leaving ~16 samples in toNext.
    const samples = Math.floor(spf * 3) + Math.floor(spf - 16);
    fireAudio(page, samples, 0);

    // Run loop() at t = 0 so queue[0] (frame 1) becomes cur, while frames 2-4 stay ahead in the queue.
    sb.setFakeTime(0);
    // seek(0) queued frame 0 at t = 0, followed by frames 1-4 from fireAudio; advance so frame 1 is on screen.
    const idx1 = page.queue.findIndex(q => q.s.frame === 1);
    assert.ok(idx1 >= 0, "frame 1 is in queue");
    page.queue.splice(0, idx1);
    page.queue[0].t = 0;
    for (let i = 1; i < page.queue.length; i++) page.queue[i].t = i * spf / page.ctx.sampleRate;
    page.loop();
    const displayedBefore = page.cur.frame;
    const rendererBefore = page.player.frame;
    const toNextBefore = page.toNext;
    assert.equal(displayedBefore, 1, "frame 1 is on screen");
    assert.equal(rendererBefore, 4, "renderer is at frame 4");
    assert.ok(toNextBefore > 10 && toNextBefore < 30, `toNext is about 16 samples (${toNextBefore})`);

    sb.setFakeTime(late);
    if (late) assert.ok(page.queue[1].t <= late, "frame 2 is due, and not on screen yet");

    // Start a pending seek to a later frame, let it enter active state without completing.
    const pending = page.jump.run(page.setSeg(), 2000, 50);
    await new Promise(r => setTimeout(r, 0));
    assert.equal(page.jump.active, true, "jump is active");

    // Advance clock while the jump is running and fire an audio callback during the seek.
    // The jump itself moves player in the background while active, so make sure the callback does not move it further.
    sb.setFakeTime(late + elapsed);
    const duringBefore = page.player.frame;
    const during = fireAudio(page, 256, late + elapsed);
    assert.equal(during.reduce((m, x) => Math.max(m, Math.abs(x)), 0), 0, "audio is silent during seek");
    assert.equal(page.player.frame, duringBefore, "audio callback did not move player during seek");

    // Pause to cancel the jump.
    await page.toggle();
    assert.equal(page.playing, false, "playback is paused");
    assert.equal(page.jump.active, false, "jump is cancelled");
    assert.equal(page.cur.frame, displayedBefore, "displayed frame did not jump ahead");
    assert.equal(page.player.frame, rendererBefore, "renderer cursor is preserved");
    assert.equal(page.toNext, toNextBefore, "remaining interval toNext is preserved");

    // Wait for the cancelled jump promise to settle and run loop() while paused.
    await pending;
    page.loop();
    assert.equal(page.cur.frame, displayedBefore, "loop() while paused does not advance displayed frame");
    assert.equal(page.toNext, toNextBefore, "cancelled jump did not overwrite toNext");

    // Resume playback and consume 10 samples (less than toNextBefore).
    await page.toggle();
    fireAudio(page, 10, late + elapsed);
    assert.equal(page.player.frame, rendererBefore, "renderer does not step until remaining interval runs out");
    assert.ok(Math.abs(page.toNext - (toNextBefore - 10)) < 1e-9, "toNext decreased by 10 samples");
    if (late) { page.loop(); assert.equal(page.cur.frame, 2, "the frame that was due comes on screen when the song goes on"); }
  });
}
