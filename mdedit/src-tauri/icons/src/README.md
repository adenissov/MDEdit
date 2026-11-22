# Hand-drawn small icon sizes

`16.png`, `20.png` and `24.png` are the sources of the 16, 20 and 24 px entries of `../icon.ico`
(16 px is the window and taskbar icon at 100 %, 20 px at 125 %, 24 px at 150 %). Scaled down from
`../MDEdit-logo.png` these sizes were soft (the `#` a blur), so the user decided on 2026-11-22 to draw
them on the pixel grid (M11 report §9.2):

- the logo's page: the same proportions, a folded top-right corner (3, 4, 5 px) in the logo's light
  fold colour, the three other corners half covered;
- the logo's blue: each row takes the colour of the logo's gradient from its middle to its bottom
  (rows 500 to 1023 of 1024), the darker half, so that white reads on it;
- a white `#` on whole pixels: 1-px strokes at 16 px, 2-px strokes at 20 and 24 px, upright, centred
  under the fold like the logo's.

The files hold image data only (IHDR, IDAT, IEND). The entries in `icon.ico` are these files byte for
byte; 32 px and larger are scaled from the logo. `ui/src/icons.test.ts` checks both. To change a small
size, edit its PNG here pixel by pixel and put it into `icon.ico` in place of the old entry.
