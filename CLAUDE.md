# Working notes for Claude

How work on Autumn Wanderer goes, kept in the repo so it survives a fresh machine.

- **Testing:** the owner tests on the live GitHub Pages deploy, not locally. Start `tools/serve.py` (port 8765) only for your own renders, and stop it by its pid afterwards (`pgrep -f tools/serve.py`); `pkill -f "python3 tools/serve.py"` does not match it. After a push, point to the live URL; the page shows its commit as `v/<sha7>`.
- **Commits:** commit and push to `main` as you go, with a message that says what changed in the game.
- **Checks:** `npx tsc --noEmit`, `npm test`, `npm run format:check`, `npm run build`. Node lives in `~/.local/node/bin`.
- **Renders:** build the helpers with `swiftc -O tools/<name>.swift -o tools/bin/<name>` (`tools/scenes.sh` does it), then `tools/bin/webkit-run "http://127.0.0.1:8765/test.html?frames=40&..." out.png 400 1280 720`. Parameters such as `time=`, `weather=`, `look=`, `orbit=`, `tower=` and `walk=` are read at the top of `test.html`.
- **The VM's WebKit stalls on strip renders** (`strip=`) after about 15 frames, even on old code: it is the VM, not the game. Use single renders (`frames=N`) for visuals, and the headless `tools/camsim.ts` for camera smoothness (see the README).
- **Screenshots from the owner** arrive in `/Volumes/My Shared Files/utm-shared`.
- **References** from other games are for comparison only: never commit them or copy their scenes, characters or art.
