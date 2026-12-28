# Changelog

## 1.0.2 (2026-12-28)

- Keep the oscilloscope running in instrument mode when the audio output has a long delay, such as Bluetooth headphones.
- Stop the oscilloscope from going blank for single frames.
- Match the colors of Envelope and Gate in the legend to what is drawn.
- Keep the line about the filter below the tracker on phones and in low windows, where it ran behind the columns.

## 1.0.1 (2026-12-09)

- Fix silent or quiet drum hits when playing Commando instruments. [#1](https://github.com/angelday/sid-explorer/pull/1)
- Resync the tracker and oscilloscope after song and tune changes in Firefox. [#2](https://github.com/angelday/sid-explorer/pull/2)
- Keep tracker order lists in place between pattern changes so playback redraws less and manual scrolling holds. [#3](https://github.com/angelday/sid-explorer/pull/3)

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
