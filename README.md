# SID explorer

Classic Commodore 64 tunes laid out like a music tracker. Hover a voice to see its notes on a piano, explore the instruments a tune uses and play them yourself, or open an instrument's setup to see how its sound was built.

**Try it:** [jozsefschaffer.com/sid-explorer](https://jozsefschaffer.com/sid-explorer/)

## How it works

The page runs each tune's original music code on an emulated 6502 and SID chip, so you hear the real thing.

- **Readers** know a player's data format and read the composer's own patterns, order lists and instruments straight from memory. There are readers for Rob Hubbard's player, Dane's (Tour De Force) and Georg Feil's (Synth Sample).
- **Everything else is rebuilt** from what the player writes to the chip: gates become notes, pitch movement becomes arpeggio, vibrato and slides, notes that start the same way share an instrument, and the most common note spacing becomes the row length. Identical runs of rows share a block number, like patterns.

Open any PSID/RSID `.sid` file with **Open .sid**, or drop it onto the page.

## Build

```sh
python3 build.py            # writes dist/index.html
python3 build.py out.html   # or anywhere else
```

The result is one self-contained HTML file with the engine and the tunes in `tunes/` inlined. Open it straight from disk; it needs no server.

Python 3 builds the page. If `node` is also installed, the build first runs `compile.js` to precompile the tunes that no reader knows, so they open at once instead of being transcribed in the browser. Results are cached in `build/compiled/` and only redone when a tune or the engine changes.

To add a tune, drop its `.sid` into `tunes/` and rebuild. It appears in the menu under the title and composer from its header.

## Test

```sh
npm test    # Node 22 or newer
```

The tests check the readers against the running players, the rebuilt rows against the readers, the compiled tunes against a full read, and instrument jamming.

## Layout

| Path | What it is |
| --- | --- |
| `src/engine.js` | 6502 and SID emulation, PSID parsing, the readers |
| `src/rebuild.js` | Rows rebuilt from chip writes, for tunes no reader knows |
| `src/page.html` | The page: layout, styles and UI; `build.py` fills in the engine and tunes |
| `build.py` | Builds the single-file page |
| `compile.js` | Precompiles rebuilt tunes for the build |
| `tests/` | Node scripts; each exits non-zero on failure |
| `tunes/` | The built-in tunes |

`engine.js` and `rebuild.js` work both as plain browser scripts and as CommonJS modules in Node.

## License

The code is MIT licensed; see [LICENSE](LICENSE). The music in `tunes/` belongs to its composers and publishers and is not covered by that license; see [tunes/README.md](tunes/README.md).
