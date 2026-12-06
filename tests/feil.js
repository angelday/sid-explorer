const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { openTune } = require("../src/engine.js");

const player = openTune(readFileSync(join(__dirname, "../tunes/Synth_Sample.sid")));
assert.equal(player.kind, "feil");
assert.equal(player.chip.clock, 1022727);
assert.equal(player.chip.model, 6581);
assert.ok(Math.abs(player.chip.clock / player.frameCycles - 60) < 0.01);

// Stops from the original player, measured in calls to the PSID play routine.
const callsToStop = [18205, 12349, 4045, 9145, 1743, 5361, 11961, 4285, 8147];
assert.equal(player.rip.parts.length, callsToStop.length);
for (const [k, part] of player.rip.parts.entries()) {
  const end = part.start + callsToStop[k];
  player.seek(end - 1);
  assert.notEqual(player.mem[0x02DB], 0);
  player.step();
  assert.equal(player.mem[0x02DB], 0);
  player.seek(part.start + part.frames - 1);
  player.step();
  assert.equal(player.part(), (k + 1) % callsToStop.length);

  const exact = player.timeGrid(k, false), snapped = player.timeGrid(k, true);
  for (const [j, voice] of part.voices.entries()) {
    assert.deepEqual(exact[j].map(n => n.event), voice.events.filter(e => e.kind === "note"));
    for (const [i, note] of exact[j].entries()) {
      const projected = snapped[j][i], { origin, step } = part.grid;
      assert.equal(note.start, note.event.time);
      assert.ok(note.start <= note.end && note.end <= part.frames);
      assert.equal(projected.event, note.event);
      assert.ok(Math.abs(projected.start - note.start) <= step / 2);
      assert.ok(Number.isInteger((projected.start - origin) / step));
      assert.ok(projected.start <= projected.end);
    }
  }
}

// Exact shows Feil's offsets. Snapped aligns the same events on a common subdivision.
const ark = player.timeGrid(0, false), arkSnapped = player.timeGrid(0, true);
assert.deepEqual([ark[2][0].start, ark[2][0].end, ark[0][0].start], [60, 81, 81]);
assert.equal(ark[1][0].start, 1072);
assert.equal(arkSnapped[1][0].start, 1068);
const enola = player.timeGrid(8, false), enolaSnapped = player.timeGrid(8, true);
assert.deepEqual([enola[0][0].start, enola[2][0].start], [269, 268]);
assert.deepEqual([enolaSnapped[0][0].start, enolaSnapped[2][0].start], [268, 268]);

// The display has whole shared rows, including holds and releases between notes.
const exactRows = player.timeRows(0, false), snappedRows = player.timeRows(0, true);
const gridCell = (grid, voice, tick) => grid.voices[voice].rows[grid.ticks.indexOf(tick)];
assert.equal(gridCell(exactRows, 2, 60).kind, "note");
assert.equal(gridCell(exactRows, 2, 71).kind, "hold");
assert.equal(gridCell(exactRows, 2, 81).kind, "off");
assert.equal(gridCell(exactRows, 0, 81).kind, "note");
assert.equal(gridCell(exactRows, 1, 1072).time, 1072);
assert.equal(gridCell(snappedRows, 1, 1068).time, 1072);
assert.equal(gridCell(snappedRows, 2, 70.5).kind, "hold");
const enolaRows = player.timeRows(8, true);
assert.equal(gridCell(enolaRows, 0, 268).time, 269);
assert.equal(gridCell(enolaRows, 2, 268).time, 268);

// Stationary Ark's two pulse voices share one stream and trade notes.
player.seek(61);
let state = player.snapshot();
const event = player.pattern(state.voices[2].ptr).rows[state.voices[2].row];
assert.equal(event.note, 28);
assert.ok(event.details.some(s => s.includes("$A108 · SID frequency $0547")));
assert.equal(state.sid[2].freq, 0x0547);
assert.equal(state.sid[2].ctrl, 0x41);
assert.equal(state.sid[0].ctrl, 0x40);
assert.equal(state.route, 2);
player.seek(82);
state = player.snapshot();
assert.equal(state.sid[0].freq, 0x07E9);
assert.equal(state.sid[0].ctrl, 0x41);

// Audition every discovered patch on every voice through the original 6502 code.
let runs = 0;
const buffer = new Float32Array(800);
for (const [k] of player.rip.parts.entries()) {
  for (const patch of player.usage(k)) {
    for (let j = 0; j < 3; j++) {
      player.jamStart(k);
      player.jamNoteOn(j, 36, patch.ins, false);
      let peak = 0;
      for (let i = 0; i < 60; i++) {
        player.jamStep();
        player.chip.render(buffer, 0, buffer.length);
        for (const sample of buffer) peak = Math.max(peak, Math.abs(sample));
      }
      assert.ok(Number.isFinite(peak) && peak > 0.0001, `tune ${k + 1}, patch ${patch.ins}, voice ${j + 1}`);
      assert.equal(player.chip.route, patch.routed ? 1 << j : 0);
      player.jam.bypass = true;
      player.jamStep();
      assert.equal(player.chip.route, 0);
      player.jam.bypass = false;
      player.jamStep();
      assert.equal(player.chip.route, patch.routed ? 1 << j : 0);

      player.jamNoteOn(j, 43, patch.ins, true);
      player.jamStep();
      assert.equal(player.chip.v[j].freq, 3215);
      for (let f = 0; f < 260; f++) player.jamStep();
      assert.deepEqual(player.chip.v.map(v => v.ctrl & 1), [0, 1, 2].map(voice => +(voice === j)));
      player.jamNoteOff(j);
      player.jamStep();
      assert.equal(player.chip.v[j].ctrl & 1, 0);
      runs++;
    }
  }
}
console.log(`Synth Sample: nine subtunes, ${runs} instrument auditions passed`);
