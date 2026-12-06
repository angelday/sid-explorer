"""Build the SID explorer: one self-contained page with the engine and tunes inlined, written to
dist/index.html unless another file is named.

    python3 build.py [out.html]
    python3 build.py --bare out.html   (no doctype or head: for publishing as an artifact)

Every other .sid in tunes is built in too, listed by the title and composer in its header.

The built-in tunes that no reader knows are compiled first (compile.js, which needs node): what
reading them finds is built into the page, so they open at once instead of being read in the
browser. Without node the page is built anyway and reads them when they are opened.

Open the result straight from disk in any browser; it needs no server.
"""
import base64
import json
import pathlib
import shutil
import subprocess
import sys

here = pathlib.Path(__file__).resolve().parent
TUNES = {"TDF": "Tour_De_Force.sid", "COMMANDO": "Commando.sid", "SYNTH_SAMPLE": "Synth_Sample.sid",
         "SUMMER_GAMES": "Summer_Games.sid"}

args = sys.argv[1:]
bare = "--bare" in args
args = [a for a in args if a != "--bare"]
out = pathlib.Path(args[0]) if args else here / "dist/index.html"
out.parent.mkdir(parents=True, exist_ok=True)


def field(b, at):
    s = b[at:at + 32].split(b"\0")[0].decode("latin-1").strip()
    return "" if s == "<?>" else s


others = sorted(f for f in (here / "tunes").glob("*.sid") if f.name not in TUNES.values())
sids = [here / "tunes" / name for name in TUNES.values()] + others
compiled = {}  # file -> id of the <script type="application/json"> holding what reading it found
blocks = []
if shutil.which("node"):
    subprocess.run(["node", str(here / "compile.js"), *map(str, sids)], check=True)
    for f in sids:
        rip = json.loads((here / "build/compiled" / (f.stem + ".json")).read_text())["rip"]
        if rip:
            compiled[f] = "rip-" + f.stem
            # JSON holds no markup, but a "</" would still end the script element
            blocks.append('<script type="application/json" id="%s">%s</script>'
                          % (compiled[f], json.dumps(rip, separators=(",", ":")).replace("</", "<\\/")))
else:
    print("node not found: built without compiled tunes, which the page reads as they are opened")

more = []
for f in others:
    b = f.read_bytes()
    title, author, released = field(b, 0x16), field(b, 0x36), field(b, 0x56)
    more.append({"b64": base64.b64encode(b).decode(), "title": title or f.stem, "who": author,
                     "by": " · ".join(x for x in (author, released) if x)})
    if f in compiled:
        more[-1]["rip"] = compiled[f]
version = json.loads((here / "package.json").read_text())["version"]
page = (here / "src/page.html").read_text().replace("__VERSION__", version)
for slot, name in (("/*ENGINE*/", "engine.js"), ("/*REBUILD*/", "rebuild.js")):
    page = page.replace(slot, (here / "src" / name).read_text())
for key, name in TUNES.items():
    f = here / "tunes" / name
    rip = ', rip: "%s"' % compiled[f] if f in compiled else ""
    page = page.replace('"__SID_%s__"' % key, '"%s"%s' % (base64.b64encode(f.read_bytes()).decode(), rip))
assert "__SID_" not in page, "src/page.html names a tune that TUNES does not"
page = page.replace("<!--COMPILED-->", "\n".join(blocks))
page = page.replace("/*MORE*/", "\n".join("  " + json.dumps(t, ensure_ascii=False) + "," for t in more))
head = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n')
out.write_text(page + "\n" if bare else head + page + "\n</html>\n")
print("wrote", out, "(v" + version + ") with", len(TUNES) + len(more), "tunes,", len(blocks), "of them compiled", "(bare, for publishing)" if bare else "")
