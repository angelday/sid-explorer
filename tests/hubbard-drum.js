const path = require("path"), here = f => path.join(__dirname, "..", f);
// Commando instrument mode: the hard restart before a note. A drum opens the gate for one call. Without a
// hard restart, the ADSR delay of the SID can hold back its attack until the gate is closed again, and
// the drum makes no sound. The hard restart must not cut the release of the last note.
const { openTune } = require(here("src/engine.js")); const fs = require("fs");
const bytes = fs.readFileSync(here("tunes/Commando.sid"));
const cases = [[0, 0, 5], [2, 0, 10], [1, 2, 2], [0, 2, 2]]; // tune, voice, instrument: 05 and 0A are drums
const fails = [];
for (const [k, j, ins] of cases) {
  const P = openTune(bytes, 48000);
  const spf = P.chip.fs / P.chip.os * P.frameCycles / P.chip.clock, buf = new Float32Array(Math.ceil(spf) + 2);
  let acc = 0;
  const call = () => { // one player call, and the loudest envelope of voice j during it
    P.jamStep(); acc += spf; const n = Math.floor(acc); acc -= n;
    let peak = 0;
    for (let i = 0; i < n; i += 16) { P.chip.render(buf, 0, Math.min(16, n - i)); peak = Math.max(peak, P.chip.v[j].env); }
    return peak;
  };
  const press = (note, legato, calls) => { P.jamNoteOn(j, note, ins, legato); let pk = 0; for (let f = 0; f < calls; f++) pk = Math.max(pk, call()); return pk; };
  const name = `tune ${k + 1} ins ${ins} voice ${j + 1}`;
  P.jamStart(k);
  for (let f = 0; f < 5; f++) call();

  // six presses of 15 calls, with gaps of different length
  const peaks = [];
  for (let n = 0; n < 6; n++) { peaks.push(press(40, false, 15)); P.jamNoteOff(j); for (let f = 0; f < 25 + 7 * n; f++) call(); }
  if (!peaks[0] || peaks.some(p => p < peaks[0] / 2)) fails.push(`${name}: loudest envelope of each press ${peaks.join(" ")}`);

  // legato presses while a key is held: a drum still sounds on each one
  const legato = [press(40, false, 20)];
  for (let n = 1; n < 6; n++) legato.push(press(40 + n, true, 20));
  if (!legato[0] || legato.some(p => p < legato[0] / 2)) fails.push(`${name}: loudest envelope of each legato press ${legato.join(" ")}`);

  // overlapping presses: a new key goes down before the last one goes up. The player rests for a row first.
  // A drum sounds on each one. Another instrument goes on sounding until the new note starts.
  const drum = P.pristine[P.rip.h.insBase + ins * 8 + 7] & 1, roll = [];
  P.jamNoteOn(j, 40, ins, false); for (let f = 0; f < 10; f++) call();
  for (let n = 0; n < 6; n++) {
    P.jamNoteOn(j, 41 + n, ins, false);
    let low = 255, pk = 0;
    for (let f = 0; f < 10; f++) { pk = Math.max(pk, call()); low = Math.min(low, P.chip.v[j].env); }
    roll.push(drum ? pk : low);
  }
  if (roll.some(e => e < peaks[0] / (drum ? 2 : 4)))
    fails.push(`${name}: overlapping presses, ${drum ? "loudest" : "lowest"} envelope ${roll.join(" ")}`);
  P.jamNoteOff(j); for (let f = 0; f < 10; f++) call();

  // the release keeps the instrument's sustain/release until the envelope reaches 0
  const sr = P.chip.reg[j * 7 + 6];
  P.jamNoteOff(j); const level = call();
  if (P.chip.reg[j * 7 + 6] !== sr) fails.push(`${name}: sustain/release ${sr.toString(16)} became ${P.chip.reg[j * 7 + 6].toString(16)} at key up`);
  if (sr >> 4 && sr & 15 && !level) fails.push(`${name}: the release of sustain/release ${sr.toString(16)} ended at key up`);

  // fast presses, about 4 a second, while the last note still fades: each one sounds, and within 1 call.
  // Each key change keeps the player busy for a row (3 or 4 calls in Commando). The presses are 12 calls
  // apart, so the press and the key up each have a full row.
  for (let f = 0; f < 8; f++) call();
  const fast = [], late = [];
  for (let n = 0; n < 8; n++) {
    let low = P.chip.v[j].env, pk = 0, at = -1;
    P.jamNoteOn(j, 40, ins, false);
    for (let f = 0; f < 12 + n % 5; f++) {
      if (f === 4) P.jamNoteOff(j);
      const e = call(); pk = Math.max(pk, e);
      if (at < 0 && e > low + 8) at = f; low = Math.min(low, P.chip.v[j].env);
    }
    fast.push(pk); late.push(at);
  }
  if (fast.some(p => p < peaks[0] / 2) || late.some(f => f < 0 || f > 1))
    fails.push(`${name}: fast presses, loudest envelope ${fast.join(" ")}, calls until it rises ${late.join(" ")}`);
  for (let f = 0; f < 1500 && P.chip.v[j].env; f++) call(); // up to 30 s: release F takes 24 s

  // after the release, the hard restart is done: the next note opens the gate as soon as a new key would without one
  for (let f = 0; f < 5; f++) call();
  P.jamNoteOn(j, 40, ins, false); let wait = 0;
  while (wait < 10 && !(P.chip.v[j].ctrl & 1) && !(P.chip.reg[j * 7 + 4] & 1)) { call(); wait++; }
  if (wait > 1) fails.push(`${name}: the gate opened ${wait} calls after a key press when the voice was silent`);
}
console.log(`${cases.length} tune × instrument × voice runs, ${fails.length} failures`); fails.forEach(f => console.log(" ", f));
if (fails.length) process.exitCode = 1;
