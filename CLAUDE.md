# Working notes for Claude

How work on Autumn Wanderer goes, kept in the repo so it survives a fresh machine.

- **Testing:** the owner tests on the live GitHub Pages deploy, not locally. Start `tools/serve.py` (port 8765) only for your own renders, and stop it by its pid afterwards (`pgrep -f tools/serve.py`); `pkill -f "python3 tools/serve.py"` does not match it. After a push, point to the live URL; the page shows its commit as `v/<sha7>`.
- **Commits:** commit and push to `main` as you go, with a message that says what changed in the game. Author: `git -c user.name=zsombornagy -c user.email=zsombornagy@users.noreply.github.com commit`. Check `git log origin/main..main` is empty before finishing: nothing should live only on this machine.
- **Checks:** `npx tsc --noEmit`, `npm test`, `npm run format:check`, `npm run build`. Node lives in `~/.local/node/bin`.
- **Renders:** `node tools/render.ts "http://127.0.0.1:8765/test.html?frames=40&..." out.png` (Playwright WebKit; `ENGINE=chromium` for Chromium), `node tools/sheet.ts out.jpg <columns> <width> a.png ...` to tile them, `node tools/image-diff.ts a.png b.png` to compare. Parameters such as `time=`, `weather=`, `look=`, `orbit=`, `tower=`, `walk=` and `strip=` are listed in the README. For camera smoothness there is also the headless `tools/camsim.ts`. No Swift: the tools are TypeScript, run by Node directly.
- **Doc pictures:** every image in the README and docs is in the table in `tools/shots.ts`. `node tools/shots.ts` renders them all over the committed files (`--out dir` to compare first, names as arguments for a subset, `--list`). A new picture in the docs gets a line there.
- **Debugging motion without drawing:** `tools/camsim.ts` (camera smoothness in the pagoda and valley), `tools/stairtrace.ts` (one stair flight frame by frame). For the gait, `test.html?walk=2.1&trace=pelvis,footL,footR` (2.1 m/s is the keyboard walk).
- **Useful views:** a dense forest `pos=80,140,0&orbit=180,4.5,0.6,1.2`; the mountains `time=15&look=70,75,190,-120,120,-500,35`; faces `face=1.6,ANGLE,11&still&bare&who=N` (closer than 1.6 m the head fades for the camera).
- **Comparing with a reference game:** five views, rendered side by side with the same five reference screenshots: `time=17.4`, `time=6.5`, `time=15.5&look=22,16.5,104,24,17,124,55`, `time=22&along=150`, `time=7.0&look=70,75,190,-120,25,-250,45`. The references are public press screenshots of Ghost of Tsushima (in this order: Ghost-legal-14, ds10, ds7, ds8, ds9), kept outside the repo; download them again when needed.
- **Screenshots from the owner** arrive in `/Volumes/My Shared Files/utm-shared`.
- **References** from other games are for comparison only: never commit them or copy their scenes, characters or art.
