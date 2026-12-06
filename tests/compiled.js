// Compiled tunes against reading them: a tune loaded from what compile.js keeps must lay out exactly
// the rows, notes, instruments and blocks that reading it in full gives.
// node tests/compiled.js [file.sid ...]   (default: every tune in tunes/ that no reader knows)
const fs = require("fs"), path = require("path"), here = f => path.join(__dirname, "..", f);
const { RebuiltPlayer } = require(here("src/rebuild.js"));
const { readerFor } = require(here("src/engine.js"));
const files = process.argv.slice(2).length ? process.argv.slice(2)
  : fs.readdirSync(here("tunes")).filter(f => f.endsWith(".sid")).sort().map(f => here("tunes/" + f));
// key order differs between the two (and the signatures that group instruments are not kept)
const sorted = (k, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v;
const view = p => JSON.stringify({ parts: p.rip.parts.map(({ rowOf, rowAt, ins, ...q }) => ({ ...q, ins: ins.map(({ sig, ...u }) => u) })),
  total: p.rip.total, patterns: p.patterns, usesFilter: p.usesFilter }, sorted);
let bad = 0;
for (const f of files) {
  const bytes = fs.readFileSync(f);
  if (readerFor(bytes, 48000)) { console.log(path.basename(f), "has a reader: not compiled"); continue; }
  const a = new RebuiltPlayer(bytes, 48000);
  const c = JSON.parse(JSON.stringify(a.compiled()));
  const t = performance.now(), b = new RebuiltPlayer(bytes, 48000, true).load(c), ms = performance.now() - t;
  const rows = a.rip.parts.every((p, k) => { const q = b.rip.parts[k]; for (let t = 0; t < p.frames; t += 3) if (p.rowOf(t) !== q.rowOf(t) || p.rowAt(t) !== q.rowAt(t)) return false; return true; });
  const ok = rows && view(a) === view(b);
  if (!ok) bad++;
  console.log(path.basename(f).padEnd(42), ok ? "same" : "DIFFERENT", `· opens in ${Math.round(ms)} ms from ${Math.round(JSON.stringify(c).length / 1024)} KB`);
}
console.log(bad ? bad + " differ" : "all the same");
process.exit(bad ? 1 : 0);
