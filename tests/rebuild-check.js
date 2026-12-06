// Rebuilt rows against the exact readers: how many of the composer's notes the transcription finds.
// node tests/rebuild-check.js [file.sid ...]   (other files: just report what it rebuilt)
const fs = require("fs"), path = require("path"), here = f => path.join(__dirname, "..", f);
const { RebuiltPlayer, RB } = require(here("src/rebuild.js"));
const { readerFor } = require(here("src/engine.js"));
const sec = (p, t) => (t * p.frameCycles / (p.chip ? p.chip.clock : 1)).toFixed(1);

function truth(reader, k, frames) {
  // the reader's own view, frame by frame: a note is heard when its row comes up
  reader.seekPart(k);
  const out = [[], [], []], last = [null, null, null];
  for (let f = 0; f < frames; f++) {
    reader.step();
    const s = reader.snapshot();
    if (s.part !== k) break;
    s.voices.forEach((v, j) => {
      const key = v.ptr + ":" + v.row;
      if (v.row < 0 || key === last[j]) return;
      last[j] = key;
      const e = reader.pattern(v.ptr).rows[v.row];
      if (e && e.kind === "note" && e.note < 96) out[j].push({ t: f, note: e.note + v.trans, leg: e.leg });
    });
  }
  return out;
}

function compare(name, file, opts = {}) {
  const bytes = fs.readFileSync(file), t0 = Date.now();
  const R = new RebuiltPlayer(bytes, 48000), ms = Date.now() - t0;
  const reader = readerFor(bytes, 48000);
  console.log(`${name}: ${R.rip.parts.length} subtunes read in ${ms} ms`);
  R.rip.parts.forEach((p, k) => {
    const notes = p.notes.reduce((a, v) => a + v.length, 0), blocks = new Set(p.voices.flatMap(v => v.list)).size;
    let line = `  ${k + 1}: ${sec(R, p.frames)} s · rows ${[...new Set(p.secs.map(s => s.step))].join("/")} calls in ${p.secs.length} section(s) (fit ${(p.fit * 100).toFixed(0)}%) · ${notes} notes · ${p.ins.length} instruments · ${blocks} blocks of ${p.rowsPerBlock}`;
    if (reader && k < reader.rip.parts.length) {
      const want = truth(reader, k, p.frames);
      let found = 0, pitch = 0, all = 0, rows = 0;
      want.forEach((list, j) => {
        const got = p.notes[j];
        for (const n of list) {
          all++;
          const g = got.find(x => Math.abs(x.start - n.t) <= 1);
          if (g) { found++; if (g.pitch === n.note) pitch++; }
          if (g && p.rowOf(g.start) === p.rowOf(n.t)) rows++;
        }
      });
      if (found / all < 0.97 || pitch / all < 0.9 || rows / all < 0.97) failed.push(`${name} ${k + 1}`);
      line += `\n     against the reader: ${all} notes, ${pct(found, all)} found within a call, ${pct(pitch, all)} with the right pitch, ${pct(rows, all)} on the same row`;
    }
    console.log(line);
  });
}
const failed = [];
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) : "-") + "%";

const files = process.argv.slice(2);
if (files.length) files.forEach(f => compare(path.basename(f), f));
else {
  compare("Commando (Hubbard)", here("tunes/Commando.sid"));
  compare("Tour De Force (Dane)", here("tunes/Tour_De_Force.sid"));
  compare("Synth Sample (Feil)", here("tunes/Synth_Sample.sid"));
}
if (failed.length) { console.log("BELOW THE BAR:", failed.join(", ")); process.exitCode = 1; } else if (!files.length) console.log("all subtunes with a reader: at least 97% of notes found and on the right row, 90% with the right pitch");
