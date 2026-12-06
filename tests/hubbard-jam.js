const path = require("path"), here = f => path.join(__dirname, "..", f);
// Commando instrument mode: only the played voice sounds, only scratch patterns are read
const { openTune } = require(here("src/engine.js")); const fs = require("fs");
const P = openTune(fs.readFileSync(here("tunes/Commando.sid"))); const h = P.rip.h, buf = new Float32Array(960);
let runs = 0, fails = [], strayPtr = 0;
const hook = P.cpu.onHook; P.cpu.onHook = () => { const p = P.mem[h.zp] | P.mem[h.zp + 1] << 8; if (P.jam && (p < 0x300 || p >= 0x330)) strayPtr++; hook(); };
for (const [k, p] of P.rip.parts.entries()) for (const u of P.usage(k)) for (let j = 0; j < 3; j++) {
  P.jamStart(k); runs++; strayPtr = 0;
  let prev = P.chip.v.map(v => v.ctrl & 1), gates = [0, 0, 0], frames = 0;
  const tick = n => { for (let f = 0; f < n; f++) { P.jamStep(); P.chip.render(buf, 0, 960); frames++; P.chip.v.forEach((v, i) => { const g = v.ctrl & 1; if (g && !prev[i]) gates[i]++; prev[i] = g; }); } };
  tick(5);
  P.jamNoteOn(j, 36, u.ins, false); tick(150); const sustained = P.chip.v[j].ctrl & 1;   // 3 s held
  P.jamNoteOn(j, 43, u.ins, false); tick(20);                                            // new key, not legato: retrigger
  P.jamNoteOn(j, 40, u.ins, true); tick(20);                                             // legato: no retrigger
  P.jamNoteOff(j); tick(20); const open = P.chip.v[j].ctrl & 1;
  for (let n = 0; n < 10; n++) { P.jamNoteOn(j, 30 + n, u.ins, false); tick(4 + n % 3); P.jamNoteOff(j); tick(3 + n % 2); } // quick presses, a row or two each
  tick(40);
  const other = gates.filter((g, i) => i !== j && g).length;
  const wave = P.pristine[h.insBase + u.ins * 8 + 2];
  if (other || strayPtr || open || P.chip.v[j].ctrl & 1 || (!sustained && wave & 1 && !(P.pristine[h.insBase + u.ins * 8 + 7] & 1)) || gates[j] !== (wave & 1 ? (P.pristine[h.insBase + u.ins * 8 + 7] & 1 ? 13 : 12) : 0))
    fails.push(`tune ${k + 1} ins ${u.ins} voice ${j + 1}: gate-ons ${gates} stray ${strayPtr} sustained ${sustained} open ${open} wave ${wave.toString(16)}`);
}
console.log(`${runs} tune × instrument × voice runs, ${fails.length} failures`); fails.slice(0, 12).forEach(f => console.log(" ", f));
