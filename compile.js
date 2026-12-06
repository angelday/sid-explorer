// Compile the built-in tunes that no reader knows: read each one the way the page would (seconds of
// emulation and row-length search for the longer ones) and keep what it found, so the page only has to
// lay the rows out when the tune is opened. build.py runs this and builds the results into the page.
//
//   node compile.js file.sid ...
//
// Each result goes to build/compiled/<file name>.json, holding a key made from the file and the
// rebuilder's code. A file is read again only when one of those changes. A tune with a reader is
// marked as having none to keep (it opens at once anyway).
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const here = f => path.join(__dirname, f);
const { RebuiltPlayer } = require(here("src/rebuild.js"));
const { readerFor } = require(here("src/engine.js"));

const code = ["src/engine.js", "src/rebuild.js"].map(f => fs.readFileSync(here(f)));
const out = here("build/compiled");
fs.mkdirSync(out, { recursive: true });
for (const file of process.argv.slice(2)) {
  const bytes = fs.readFileSync(file);
  const key = crypto.createHash("sha256").update(bytes).update(code[0]).update(code[1]).digest("hex").slice(0, 16);
  const dest = path.join(out, path.basename(file, ".sid") + ".json");
  try { if (JSON.parse(fs.readFileSync(dest, "utf8")).key === key) continue; } catch (e) {}
  const t = Date.now();
  let reader = null;
  try { reader = readerFor(bytes, 48000); } catch (e) {}
  const rip = reader ? null : new RebuiltPlayer(bytes, 48000).compiled();
  fs.writeFileSync(dest, JSON.stringify({ key, rip }));
  console.log("compiled", path.basename(file), rip ? `${rip.parts.length} songs in ${Date.now() - t} ms` : "(has a reader: nothing to keep)");
}
