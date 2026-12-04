// The page: loading, menu, input, and a governor that trades resolution for frame rate
import { createGame } from './game.js';

const $ = id => document.getElementById(id), canvas = $('view'), touch = matchMedia('(pointer: coarse)').matches;
const SCALES = [0.34, 0.42, 0.5, 0.6, 0.72, 0.85, 1], MAX_WIDTH = 2560;
const KEYS = { KeyW: 'w', ArrowUp: 'w', KeyS: 's', ArrowDown: 's', KeyA: 'a', ArrowLeft: 'a', KeyD: 'd', ArrowRight: 'd', ShiftLeft: 'shift', ShiftRight: 'shift',
  KeyQ: 'q', KeyE: 'e', BracketLeft: 'q', BracketRight: 'e', KeyT: 't', KeyN: 'n', KeyR: 'r', KeyL: 'l', KeyV: 'v', KeyC: 'c', KeyF: 'f', KeyH: 'h' };       // by position, so any layout works
let game, menu = true, showText = true, toastTimer;

function progress(text, p) { $('step').textContent = text; $('bar').firstElementChild.style.width = `${Math.round(p * 100)}%`; }
function fail(message) { $('loading').textContent = message; canvas.classList.remove('on'); $('intro').classList.remove('off'); $('actions').hidden = $('keys').hidden = true; $('loading').hidden = false; }
function toast(text) { if (!showText) return; const t = $('toast'); t.textContent = text; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 1500); }

function setMenu(on) {
  menu = on; $('intro').classList.toggle('off', !on); $('hud').hidden = on || !showText; game.keys.clear();
  if (on && document.pointerLockElement) document.exitPointerLock();
}
/** Without a mouse lock (some browsers refuse it) dragging still turns the camera */
function lock() { try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* dragging works */ } }
function walk() { game.tour(false); setMenu(false); lock(); }
function tour() { if (!game.touring) game.tour(true); setMenu(false); }

function listen() {
  $('walk').onclick = walk; $('tour').onclick = tour;
  canvas.onclick = () => { if (!menu && !game.touring && !document.pointerLockElement) lock(); };
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && !menu && !game.touring) setMenu(true); });
  document.addEventListener('mousemove', e => { if (!menu && !game.touring && (document.pointerLockElement || e.buttons & 1)) game.rig.look(e.movementX, e.movementY); });
  addEventListener('wheel', e => { if (!menu) game.rig.dist = Math.max(1.6, Math.min(12, game.rig.dist + Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 60) * 0.008)); }, { passive: true });
  addEventListener('keydown', e => {
    if (e.code === 'Escape' && !menu) return setMenu(true);
    const k = KEYS[e.code]; if (!k || menu || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); if (e.repeat) return; game.keys.add(k);
    if (k === 'f') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
    else if (k === 'h') { showText = !showText; $('hud').hidden = !showText; } else game.press(k);
  });
  addEventListener('keyup', e => game.keys.delete(KEYS[e.code])); addEventListener('blur', () => game.keys.clear());
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); game = null; fail('The graphics driver stopped the demo. Reload the page to start again.'); });
}

/** Lowers the internal resolution after half a second below 50 fps. Raises it only with time to spare, and never back to a step that failed */
const governor = {
  i: touch ? 1 : 3, ceiling: SCALES.length - 1, slow: 0, fast: 0, avg: 16,
  update(ms, gpuMs) {
    this.avg += (Math.min(ms, 100) - this.avg) * 0.06; this.slow = this.avg > 20 ? this.slow + 1 : 0; this.fast = (gpuMs > 0 ? gpuMs < 8 : this.avg < 17.5) ? this.fast + 1 : 0;
    if (this.slow > 30 && this.i > 0) { this.ceiling = this.i - 1; this.i--; this.slow = this.fast = 0; this.avg = 16; }
    else if (this.fast > 300 && this.i < Math.min(this.ceiling, 5)) { this.i++; this.fast = 0; }
    return SCALES[this.i];
  },
};
function run() {
  let last = performance.now(), fps = 60, shown = 0;
  const frame = now => {
    if (!game) return;
    requestAnimationFrame(frame); const ms = now - last, dt = Math.min(Math.max(ms, 0) / 1000, 0.1); last = now; if (ms < 1) return;
    const r = game.renderer, dpr = Math.min(devicePixelRatio || 1, MAX_WIDTH / Math.max(innerWidth, 1)), w = Math.max(64, Math.round(innerWidth * dpr)), h = Math.max(64, Math.round(innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    r.resize(w, h, governor.update(ms, r.gpuMs)); game.update(dt); r.render(game.camera, dt); fps += (1000 / ms - fps) * 0.05;
    if (now - shown > 300 && showText && !menu) { shown = now; $('hud').textContent = `${game.env.clock}  ${game.env.now.name}  ${Math.round(fps)} fps  ${r.rw}×${r.rh} → ${w}×${h}${game.touring ? '  C to walk' : '  Esc for controls'}`; }
  };
  requestAnimationFrame(frame);
}

try {
  if (!('DecompressionStream' in window)) throw new Error('This browser is too old for the demo. A current Chrome, Edge, Firefox or Safari will work.');
  game = await createGame(canvas, progress); game.onNotice = toast; listen(); game.tour(true); run();          // the tour plays behind the menu
  canvas.classList.add('on'); $('loading').hidden = true; $('actions').hidden = false; $('keys').hidden = touch; if (touch) { $('walk').hidden = true; $('tour').classList.remove('quiet'); $('lead').textContent += ' To walk around yourself, open it on a computer.'; }
} catch (e) { console.error(e); fail(`The demo could not start. ${e.message}`); }
globalThis.wanderer = { get game() { return game; }, governor };
