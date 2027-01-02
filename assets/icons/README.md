# BloodFlow brand assets

The identity is a droplet and a flow chevron: a crimson tile, a white droplet, and a crimson chevron
pointing the direction a download moves. The tile is the application-icon treatment; the same droplet
without the tile is the mark.

The colours come from the Blood palette in `blood/bloodflow/ui/src/theme.blood`: `accent` `#D92D3E`,
`accent_pressed` `#A91F35`, and the dark-surface focus red `#F04452`. Their measured contrast is in
`blood/docs/phase2-theme-blood-palette.md`; nothing here introduces a colour that is not in that table.

The current application icon is the supplied raster `bloodflow-app-icon.png`: a glowing crimson
droplet/flame in a dark squircle tile (743 x 769, cropped from the supplied 1024 x 1024 artwork).
The README header shows it. The SVG files below remain the editable masters for the earlier mark.

- `bloodflow-app-icon.png` — current application icon (raster, supplied artwork).
- `bloodflow-app-icon.svg` — canonical editable app-icon master (256 x 256 geometry, 1024 export).
- `bloodflow-mark-light.svg` — transparent mark for light surfaces.
- `bloodflow-mark-dark.svg` — transparent mark for dark surfaces.
- `nexus-app-icon-1024.png` — 1024px PNG exported from the master for macOS icons.
- `nexus-app-icon-256.png` — 256px runtime/window icon the app embeds with `include_bytes!`.
- `nexus-app-icon-32.png`, `nexus-app-icon-64.png`, `nexus-app-icon-128.png` — smaller exports.
- `nexus-app-icon.ico` — multi-resolution Windows icon (16, 24, 32, 48, 64, 128, 256; 32-bit BMP
  entries, no PNG-compressed entries), embedded by `crates/nexus-app/build.rs`.
- `rasterize.py` — regenerates every tracked raster from the same geometry, with the Python standard
  library only: `python3 assets/icons/rasterize.py`, or `--check` to verify the files exist.

**Why the raster files still say `nexus`.** They are embedded by path — `include_bytes!` in
`crates/nexus-app/src/app.rs` and the icon resource in `crates/nexus-app/build.rs` — and this
repository has no Rust toolchain in CI to catch a renamed path. The pixels below those names are
BloodFlow's; the names move when the binary and the package names move, in a release that also
teaches the updater the new asset prefix. The SVGs are new files with new names because nothing
embeds them.

- Windows builds embed the tracked ICO into the executable and use it for the installer.
- macOS release packaging generates the `.icns` from the tracked 1024px PNG and assigns it through
  `CFBundleIconFile`.
- Linux packages install the mark SVG and the 256px PNG in the hicolor icon theme.

Build and release jobs consume the tracked raster assets directly; they do not need an SVG
rasteriser or Homebrew package installation. `rasterize.py` exists so a change to the geometry does
not need one either.

Artwork is original to this project and distributed under GPL-3.0-or-later.
