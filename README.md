# Tessera — Dynamic Online Photo Jigsaw Puzzle

A 100% client-side, privacy-first, 60 FPS online jigsaw puzzle web app built with **React + TypeScript + Vite + PixiJS v8 + Web Workers + IndexedDB**.

## Features

- **Any Photo, 50–800 Pieces:** Upload JPEG, PNG, WebP, or iPhone HEIC/HEIF photos (or start with 3 built-in studio photographs). Automatic EXIF orientation normalization, Display P3 → sRGB conversion, 4096px GPU texture cap, optional aspect-ratio cropping, and aspect-matched piece grids.
- **60 FPS PixiJS v8 WebGL Board:** Infinite pan & pointer/pinch-centered zoom (`0.25×`–`3.0×`), seeded Cubic Bézier interlocking piece geometry, `2048×2048` texture atlasing inside a Web Worker, Union-Find rigid-body cluster merging, 90° spring rotation, dynamic lifted shadows, seam shimmers, and cozy "No Red Flash" feedback.
- **Modular Frosted-Glass Trays:** Translucent top pull-down drawer (plus collapsible right side-rail on tablet/desktop), virtualized grid for 800-piece pools, auto-retract on drag-out, OKLab perceptual color clustering with dedicated **Mixed / Detail** variance isolation, WCAG 1.4.1 non-color icons, **Manual DIY Trays**, mobile **Quick-Sort** mode, and mid-game *Auto-Sort Unsorted* / *Extract Remaining Edges* assist.
- **Ergonomics & Offline PWA:** Touch drag upward offset (28px), multi-touch pinch-zoom disambiguation, Tap-to-Place accessibility mode, Reference Image Peek (press-and-hold ghost overlay + movable floating PiP), Dark Slate / Mid Neutral / Light Felt mats, Tidy Loose Pieces, Web Audio + Vibration haptics, split IndexedDB auto-save (`puzzle_assets` + debounced `puzzle_state`), and Service Worker offline caching.

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
```
