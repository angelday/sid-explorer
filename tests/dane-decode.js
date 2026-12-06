const path = require("path"), here = f => path.join(__dirname, "..", f);
const fs = require("fs");
const { Player } = require(here("src/engine.js"));
const p = new Player(new Uint8Array(fs.readFileSync(here("tunes/Tour_De_Force.sid"))));
const h = x => "$" + x.toString(16).toUpperCase().padStart(4, "0");
for (const [k, t] of p.rip.parts.entries())
  console.log(k, h(t.play), "frames", t.frames, "start", t.start, "voices", t.voices.length, "patterns", t.patterns,
    "speedOp", t.speedOp && h(t.speedOp), t.voices.map(v => [v.ptrLo, v.ptrHi, v.transOp].map(x => x === undefined ? "-" : h(x)).join("/")).join(" "));
// validate decode against the running player
let bad = 0, checked = 0, missing = 0;
const orig = p.cpu.onHook;
p.cpu.onHook = (id, pc) => {
  const k = (id / 3) | 0, j = id % 3, v = p.rip.parts[k].voices[j], m = p.mem;
  const ptr = m[v.ptrOp] | m[v.ptrOp + 1] << 8, off = m[v.pos], d = m[v.durOp];
  const pat = p.pattern(ptr), e = pat.events.find(e => e.off === off);
  checked++;
  if (!e) { if (missing++ < 5) console.log("no event", k, j, h(ptr), off); }
  else if (e.d !== d) { if (bad++ < 10) console.log("dur mismatch part", k, "voice", j, "pat", h(ptr), "off", off, "decoded", e.d, "player", d); }
  orig(id, pc);
};
const t0 = Date.now(); let rowsBad = 0, prev = [];
for (let f = 0; f < p.rip.total + 5; f++) {
  p.step();
  const s = p.snapshot();
  s.voices.forEach((v, j) => {
    // row should advance by 0 or 1 per frame within a pattern, or restart
    const pr = prev[j];
    if (pr && pr.ptr === v.ptr && v.row >= 0 && pr.row >= 0 && v.row - pr.row > 1) { if (rowsBad++ < 5) console.log("row jump", s.part, j, pr.row, v.row); }
  });
  prev = s.voices;
}
console.log("frames", p.rip.total, "in", Date.now() - t0, "ms; triggers", checked, "dur mismatches", bad, "missing", missing, "row jumps", rowsBad, "final part", p.part(), "frame", p.frame);
// audio sanity
p.seekPart(0); const sr = 48000, spf = sr * 19656 / 985248; const buf = new Float32Array(sr * 20); let pos = 0, acc = 0;
const t1 = Date.now();
while (pos < buf.length) { p.step(); acc += spf; const n = Math.min(Math.floor(acc), buf.length - pos); p.chip.render(buf, pos, n); pos += n; acc -= n; }
let rms = 0, peak = 0, nan = 0; for (const x of buf) { if (isNaN(x)) nan++; rms += x * x; peak = Math.max(peak, Math.abs(x)); }
console.log("render 20s in", Date.now() - t1, "ms rms", Math.sqrt(rms / buf.length).toFixed(3), "peak", peak.toFixed(3), "nan", nan);
// write wav
const wav = Buffer.alloc(44 + buf.length * 2); wav.write("RIFF", 0); wav.writeUInt32LE(36 + buf.length * 2, 4); wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(sr, 24); wav.writeUInt32LE(sr * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(buf.length * 2, 40);
buf.forEach((x, i) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * 2));
if (process.argv[2]) fs.writeFileSync(process.argv[2], wav); // optional: a wav of the first 20 s
