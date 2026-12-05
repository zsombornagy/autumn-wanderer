// The page: loading, menu, input, and a governor that trades resolution for frame rate
import { createGame } from './game.js';
import { touchControls } from './touch.js';

const $ = id => document.getElementById(id), canvas = $('view'), phone = matchMedia('(pointer: coarse)').matches;
const SCALES = [0.34, 0.42, 0.5, 0.6, 0.72, 0.85, 1];
const KEYS = { KeyW: 'w', ArrowUp: 'w', KeyS: 's', ArrowDown: 's', KeyA: 'a', ArrowLeft: 'a', KeyD: 'd', ArrowRight: 'd', ShiftLeft: 'shift', ShiftRight: 'shift',
  KeyQ: 'q', KeyE: 'e', BracketLeft: 'q', BracketRight: 'e', KeyT: 't', KeyN: 'n', KeyR: 'r', KeyL: 'l', KeyV: 'v', KeyC: 'c', KeyF: 'f', KeyH: 'h' };       // by position, so any layout works
// the published site keeps the code in v/<commit>/, so a page never mixes old and new files
const VERSION = import.meta.url.match(/\/v\/(\w+)\//)?.[1] ?? 'dev';
let game, touch = phone, letGo = () => {}, menu = true, showText = true, toastTimer;

function progress(text, p) { $('step').textContent = text; $('bar').firstElementChild.style.width = `${Math.round(p * 100)}%`; }
function fail(message) { $('loading').textContent = message; canvas.classList.remove('on'); $('intro').classList.remove('off'); $('actions').hidden = $('pad').hidden = true; document.body.classList.remove('ready'); $('loading').hidden = false; }
function toast(text) { if (!showText) return; const t = $('toast'); t.textContent = text; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 1500); }

function setMenu(on) {
  menu = on; $('intro').classList.toggle('off', !on); $('hud').hidden = on || !showText; $('pad').hidden = on; game.keys.clear(); letGo(); if (on) { awake?.release?.(); awake = null; } else stayAwake();
  if (on && document.pointerLockElement) document.exitPointerLock();
}
/** Without a mouse lock (some browsers refuse it) dragging still turns the camera */
function lock() { if (touch) return; try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* dragging works */ } }
/** Keeps the screen on while someone watches or walks */
let awake = null;
async function stayAwake() { if (phone && !menu && document.visibilityState === 'visible' && (!awake || awake.released)) try { awake = await navigator.wakeLock?.request('screen'); } catch { /* not allowed: the screen dims as usual */ } }
function walk() { game.tour(false); setMenu(false); lock(); }
function tour() { if (!game.touring) game.tour(true); setMenu(false); }

/** Laptops with a touch screen switch with whatever was used last */
function useTouch(on) { touch = on; document.body.classList.toggle('touch', on); }
function zoom(d) { game.rig.dist = Math.max(1.6, Math.min(12, game.rig.dist + d)); }
/** Upright phones would see a narrow strip: open the view until it is wide enough */
function framed(cam, aspect) { const t = Math.tan(cam.fov / 2), wide = Math.max(t, Math.min(0.36 / aspect, 0.8)); return wide > t ? { ...cam, fov: 2 * Math.atan(wide) } : cam; }

function listen() {
  document.addEventListener('visibilitychange', stayAwake);
  addEventListener('pointerdown', e => useTouch(e.pointerType === 'touch'), true);
  letGo = touchControls(canvas, $('stick'), { active: () => !menu && !game.touring, stick: v => { game.stick = v; }, look: (x, y) => game.rig.look(x * 1.7, y * 1.7), zoom: d => zoom(d * 0.02) });
  for (const b of document.querySelectorAll('#pad [data-key]')) b.onclick = () => game.press(b.dataset.key);
  $('padWalk').onclick = walk; $('padMenu').onclick = () => setMenu(true);
  $('walk').onclick = walk; $('tour').onclick = tour;
  canvas.onclick = () => { if (!menu && !game.touring && !document.pointerLockElement) lock(); };
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && !menu && !game.touring) setMenu(true); });
  document.addEventListener('mousemove', e => { if (!touch && !menu && !game.touring && (document.pointerLockElement || e.buttons & 1)) game.rig.look(e.movementX, e.movementY); });
  addEventListener('wheel', e => { if (!menu) zoom(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 60) * 0.008); }, { passive: true });
  addEventListener('keydown', e => {
    if (e.code === 'Escape' && !menu) return setMenu(true);
    const k = KEYS[e.code]; if (!k || menu || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); if (e.repeat) return; game.keys.add(k);
    if (k === 'f') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
    else if (k === 'h') { showText = !showText; $('hud').hidden = !showText; } else game.press(k);
  });
  addEventListener('keyup', e => game.keys.delete(KEYS[e.code])); addEventListener('blur', () => { game?.keys.clear(); letGo(); });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); game = null; fail('The graphics driver stopped the demo. Reload the page to start again.'); });
}

/** Lowers the internal resolution after 30 slow frames. Raises it only with time to spare, and never back to a step that failed.
 *  Computers aim for 60 fps. If two steps down change nothing, something else sets the pace: it goes back up and accepts that.
 *  Phones aim for a steady 30 fps. When they slow down (they halve their speed after some seconds of load), a lower resolution barely helps,
 *  so they first drop to a steady 20 fps and try 30 again after 30 s; only if 20 fps is still too slow do they step down, and never far */
const governor = {
  i: 3, ceiling: phone ? 3 : 5, side: phone ? 1200 : 2560, slow: 0, slowMs: 0, fast: 0, avg: 16, limit: phone ? 39 : 20, before: null, gap: phone ? 28 : 0, at20: 0,
  update(ms, gpuMs) {
    if (this.gap === 45 && (this.at20 += ms) > 30000) { this.gap = 28; this.limit = 39; this.avg = 16; this.slow = this.slowMs = 0; }
    this.avg += (Math.min(ms, 100) - this.avg) * 0.06; if (this.avg > this.limit) { this.slow++; this.slowMs += Math.min(ms, 100); } else this.slow = this.slowMs = 0;
    this.fast = (gpuMs > 0 ? gpuMs < 8 : this.avg < (phone ? 34.5 : 17.5)) ? this.fast + 1 : 0;
    if (this.slow > 30) {
      const mean = this.slowMs / this.slow; if (!this.before || mean < this.before.mean * 0.85) this.before = { i: this.i, mean };
      if (phone) { if (this.gap === 28) { this.gap = 45; this.limit = 58; this.at20 = 0; } else if (this.i > 1) this.ceiling = --this.i; }
      else if (this.before.i - this.i >= 2 || this.i === 0) { if (this.before.i > this.i) this.i = this.before.i; this.limit = mean * 1.25; this.before = null; this.ceiling = this.i; } else this.ceiling = --this.i;
      this.slow = this.slowMs = this.fast = 0; this.avg = 16;
    }
    else if (this.fast > 300 && this.i < this.ceiling) { this.i++; this.fast = 0; }
    return SCALES[this.i];
  },
};
function run() {
  let last = performance.now(), fps = phone ? 30 : 60, cpu = 0, shown = 0, size = '', since = 0;
  const frame = now => {
    if (!game) return;
    requestAnimationFrame(frame); if (phone && now - last < governor.gap) return;
    const ms = now - last, dt = Math.min(Math.max(ms, 0) / 1000, 0.1); last = now; if (ms < 1) return;
    const r = game.renderer, dpr = Math.min(devicePixelRatio || 1, governor.side / Math.max(innerWidth, innerHeight, 1)), nw = Math.max(64, Math.round(innerWidth * dpr)), nh = Math.max(64, Math.round(innerHeight * dpr));
    // turning a phone or dragging a window edge passes through many sizes: rebuild the buffers once, when the size has settled
    if (size !== `${nw} ${nh}`) { since = size ? now : -1e9; size = `${nw} ${nh}`; }
    if ((canvas.width !== nw || canvas.height !== nh) && now - since > 200) { canvas.width = nw; canvas.height = nh; }
    const w = canvas.width, h = canvas.height;
    r.resize(w, h, governor.update(ms, r.gpuMs)); const t0 = performance.now(); game.update(dt); r.render(framed(game.camera, w / h), dt); fps += (1000 / ms - fps) * 0.05; cpu += (performance.now() - t0 - cpu) * 0.05;
    document.body.classList.toggle('touring', game.touring);
    if (now - shown > 300 && showText && !menu) { shown = now; $('hud').textContent = `${game.env.clock}  ${game.env.now.name}  ${Math.round(fps)} fps  ${r.rw}×${r.rh} → ${w}×${h}${touch ? `  js ${cpu.toFixed(0)} ms  ${VERSION}` : game.touring ? '  C to walk' : '  Esc for controls'}`; }
  };
  requestAnimationFrame(frame);
}

try {
  if (!('DecompressionStream' in window)) throw new Error('This browser is too old for the demo. A current Chrome, Edge, Firefox or Safari will work.');
  useTouch(phone); game = await createGame(canvas, progress, { light: phone }); game.onNotice = toast; listen(); game.tour(true); run();          // the tour plays behind the menu
  canvas.classList.add('on'); $('loading').hidden = true; $('actions').hidden = false; $('version').textContent = `Version ${VERSION}`; document.body.classList.add('ready');
} catch (e) { console.error(e); fail(`The demo could not start. ${e.message}`); }
globalThis.wanderer = { get game() { return game; }, governor };
