# Working notes for Claude

How work on Autumn Wanderer goes, kept in the repo so it survives a fresh machine.

- **Testing:** the owner tests on the live GitHub Pages deploy, not locally. Start `tools/serve.py` (port 8765) only for your own renders, and stop it by its pid afterwards (`pgrep -f tools/serve.py`); `pkill -f "python3 tools/serve.py"` does not match it. After a push, point to the live URL; the page shows its commit as `v/<sha7>`.
- **Commits:** commit and push to `main` as you go, with a message that says what changed in the game.
- **Checks:** `npx tsc --noEmit`, `npm test`, `npm run format:check`, `npm run build`. Node lives in `~/.local/node/bin`.
- **Renders:** `node tools/render.ts "http://127.0.0.1:8765/test.html?frames=40&..." out.png` (Playwright WebKit; `ENGINE=chromium` for Chromium), `node tools/sheet.ts out.jpg <columns> <width> a.png ...` to tile them, `node tools/image-diff.ts a.png b.png` to compare. Parameters such as `time=`, `weather=`, `look=`, `orbit=`, `tower=`, `walk=` and `strip=` are listed in the README. For camera smoothness there is also the headless `tools/camsim.ts`. No Swift: the tools are TypeScript, run by Node directly.
- **Screenshots from the owner** arrive in `/Volumes/My Shared Files/utm-shared`.
- **References** from other games are for comparison only: never commit them or copy their scenes, characters or art.
