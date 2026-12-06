const path = require("path"), here = f => path.join(__dirname, "..", f);
// Commando: the decoder against the running player
const { openTune, FRAME_CYCLES, PAL_CLOCK } = require(here("src/engine.js")); const fs = require("fs");
const P = openTune(fs.readFileSync(here("tunes/Commando.sid")));
const h = P.rip.h, hx = (n, w = 4) => "$" + n.toString(16).toUpperCase().padStart(w, "0");
console.log("kind", P.kind, Object.entries(h).map(([k, v]) => k + " " + hx(v)).join(", "));
const fps = PAL_CLOCK / FRAME_CYCLES, mm = f => { const s = Math.round(f / fps); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
P.rip.parts.forEach((p, k) => console.log("tune", k + 1, "speed", p.speed, "frames", p.frames, mm(p.frames), p.stops ? "stops" : "loops", "lists", p.voices.map(v => v.list.length).join("/")));
let ok = 0, bad = [];
for (const [k, p] of P.rip.parts.entries()) {
  P.seekPart(k); let fetched = [];
  P.cpu.onHook = () => { const x = P.cpu.x; P.live[x] = { ptr: P.mem[h.zp] | P.mem[h.zp + 1] << 8, off: P.mem[h.patPos + x], ord: P.mem[h.trkPos + x] }; fetched.push(x); };
  for (let f = 0; f < p.frames; f++) {
    fetched = []; P.cpu.call(P.sid.play);
    for (const x of fetched) {
      const L = P.live[x], pat = P.pattern(L.ptr), e = pat.events.find(e => e.off === L.off), r = P.chip.reg;
      const trk = p.voices[x].list, num = P.patternNumber(k, x, L.ptr);
      let why = !e ? "no event" : P.mem[h.len + x] !== e.d ? "length" : trk[L.ord] !== num ? "order" : "";
      if (!why && e.kind === "note" && e.note < 96) { const fr = r[x * 7] | r[x * 7 + 1] << 8, want = P.mem[0x5428 + e.note * 2] | P.mem[0x5429 + e.note * 2] << 8; if (fr !== want) why = "pitch " + fr + " want " + want; }
      if (!why && e.kind === "off" && r[x * 7 + 4] & 1) why = "gate";
      if (why) bad.push(`tune ${k + 1} f${f} v${x + 1} ${why}`); else ok++;
    }
  }
}
console.log(ok, "note fetches match,", bad.length, "mismatches"); bad.slice(0, 8).forEach(b => console.log(" ", b));
console.log("usage tune 1", P.usage(0).map(u => u.ins.toString(16) + ":" + u.uses.join("/")).join(" "));
