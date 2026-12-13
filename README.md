# Inventory

A desktop app (Electron) for everything at home: clothes, shoes, house and rooms, groceries/pantry and everyday items.

- `main.cjs`: window, `inv://` protocol, settings, optional AI (Claude Opus 5.5 with your own key, stored with Electron safeStorage), sharing.
- `store.cjs`: the household data. A folder of change logs (one `log-<pc>.jsonl` per PC) plus `photos/`. Every PC writes only its own file, so a shared OneDrive / Google Drive folder works for the whole family without overwrites. `.inventory` export/import is one gzipped file with every change and photo.
- `links.cjs`: reads a product link (OpenGraph / JSON-LD / hidden sandboxed window).
- `ui/`: the screens. `sketches/` holds the approved design sketches.

Run: `electron .` (Electron 45). Test a second family member on one PC: `electron . --profile=<folder>`.
Build: `electron-builder --win nsis` gives `dist/Inventory Setup 1.0.0.exe`.
