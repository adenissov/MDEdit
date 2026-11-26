# Icon sources

- `MDEdit-logo3.png` is the logo as the user gave it (2026-11-25, CR-010; it replaces the second
  logo of CR-006): a blue page with a folded corner and a white `M` and a down arrow, drawn with
  light and shadow. It is 250 × 290 px with an opaque white background, not transparency.
- `make-icons.mjs` makes every icon file from it: run `node make-icons.mjs` in this folder. It needs
  only Node.
  1. It removes the painted background and the shadow (a flood fill of the white and grey from the border;
     edge pixels get a partial alpha) and writes `../MDEdit-logo.png`, square, transparent around
     the page.
  2. 32 px and larger (`../icon.png` 512, `../32x32.png`, `../128x128.png`, `../128x128@2x.png`
     and the 32, 48, 64, 128, 256 entries of `../icon.ico`) are scaled from that logo. The logo is
     297 px square, so `icon.png` (512 px, not used by the Windows exe) is scaled up and soft.
  3. `16.png`, `20.png` and `24.png` are drawn on the pixel grid in the script (`DRAWN`), because
     scaled down the `M` and the arrow are a blur. That follows the user's decision of 2026-11-22
     on the earlier logo (M11 report §9.2). The page has the logo's proportions and a folded
     top-right corner in the logo's light blue. Each row is in the logo's blue, from the darker half
     of its gradient, so that white reads on it. The `M` has 2-px legs and is 8 px wide at 16 and 20 px (the 16-px one
     redrawn wider at the user's request, 2026-11-23) and 9 px at 24 px. The arrow's shaft is 1 px
     wide at 16 px and 2 px at 20 and 24 px.
  4. `../icon.ico` holds 16, 20, 24, 32, 48, 64, 128 and 256 px as PNG entries. The small entries
     are these files byte for byte.

Every file holds image data only (IHDR, IDAT, IEND). `ui/src/icons.test.ts` checks the sizes, the
missing metadata, the drawn sources, and that the scaled sizes match the logo. To change a small
size, edit its grid in `make-icons.mjs` and run the script again.
