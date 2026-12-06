# Changelog

## 1.0.0 (2026-12-06)

The first public release.

- Classic C64 tunes laid out like a music tracker, played by running each tune's original music code on an emulated 6502 and SID chip
- Song mode with per-voice soloing, a hover piano that shows a voice's notes, and stepping row by row while paused
- Instruments mode: play a tune's instruments yourself, and open an instrument's setup to see how its sound was built
- Readers for Rob Hubbard's player, Dane's (Tour De Force) and Georg Feil's (Synth Sample), which show the composer's own patterns and instruments; Synth Sample also has exact, snapped and event views
- Rows, instruments and blocks rebuilt from chip writes for every other tune
- Open or drop any PSID/RSID file
- 18 built-in tunes, precompiled at build time so they open at once
- Builds to one self-contained HTML file that needs no server
