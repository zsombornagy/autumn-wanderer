// The page: loading, menu, input, and a governor that trades resolution for frame rate
import { createGame, type Game } from './game/game.js';
import type { Camera } from './render/frame.js';
import { touchControls } from './touch.js';
import type { Action } from './game/input.js';
import { Soundscape } from './audio/soundscape.js';
import { TunePanel } from './tune.js';
import { Frames, Pace } from './pace.js';
import { PacePanel } from './pace-panel.js';
import { SoundPanel } from './audio/panel.js';
import { landmarks } from './game/landmarks.js';
import { Trace } from './trace.js';
import { Places } from './places.js';
import { VIEWS, VIEW_NOTES } from './render/renderer.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`the page has no #${id}`);
  return e as T;
};
const canvas = $<HTMLCanvasElement>('view'),
  phone = matchMedia('(pointer: coarse)').matches;
const SCALES = [0.34, 0.42, 0.5, 0.6, 0.72, 0.85, 1];
/** Keys by position, so that any layout works. Fullscreen and hiding the text belong to the page, the rest to the game */
const KEYS: Record<string, Action | 'fullscreen' | 'hideText' | 'sound' | 'soundCheck' | 'places' | 'tune' | 'pace'> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'back',
  ArrowDown: 'back',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  ShiftLeft: 'run',
  ShiftRight: 'run',
  KeyQ: 'earlier',
  KeyE: 'later',
  BracketLeft: 'earlier',
  BracketRight: 'later',
  KeyT: 'nextTime',
  KeyN: 'night',
  KeyR: 'weather',
  KeyP: 'clock',
  KeyL: 'lightning',
  KeyV: 'view',
  Digit0: 'viewFinal',
  KeyC: 'tour',
  KeyF: 'fullscreen',
  KeyH: 'hideText',
  KeyM: 'sound',
  KeyB: 'soundCheck',
  KeyG: 'places',
  KeyK: 'tune',
  KeyX: 'pace',
  Space: 'jump',
};
// the published site keeps the code in v/<commit>/, so a page never mixes old and new files
const VERSION = import.meta.url.match(/\/v\/(\w+)\//)?.[1] ?? 'dev';
const trace = new Trace(VERSION),
  sound = new Soundscape(),
  panel = new SoundPanel($('parts'), sound),
  tune = new TunePanel($('look')),
  pace = new Pace(),
  frames = new Frames();
// 60 a second, at a lower resolution if need be; slower only when that does not help (see governor)
pace.aim = pace.slowest = 1000 / 60;
let game: Game | null = null,
  touch = phone,
  letGo = () => {},
  menu = true,
  showText = true,
  toastTimer = 0;

function progress(text: string, p: number) {
  trace.at(text);
  $('step').textContent = text;
  ($('bar').firstElementChild as HTMLElement).style.width = `${Math.round(p * 100)}%`;
}
function fail(message: string) {
  $('loading').textContent = message;
  canvas.classList.remove('on');
  $('intro').classList.remove('off');
  $('actions').hidden = true;
  $('pad').hidden = true;
  $('jump').hidden = true;
  document.body.classList.remove('ready');
  $('loading').hidden = false;
}
function toast(text: string) {
  if (!showText) return;
  const t = $('toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('on'), 1500);
}

/** While a rendering pass is shown instead of the picture: which one, what it shows, and the way on, back and out */
let passShown = 0;
function passPanel(v: number) {
  if (v === passShown) return;
  passShown = v;
  const p = $('pass'),
    n = VIEWS.length,
    name = (i: number) => VIEWS[(i + n) % n];
  p.hidden = v === 0;
  if (v)
    p.innerHTML = `<b>Rendering pass ${v} of ${n - 1}: ${name(v)}</b><span>${VIEW_NOTES[v]}</span><span><kbd>V</kbd> next: ${name(v + 1) === 'final' ? 'the picture' : name(v + 1)} · <kbd>Shift V</kbd> back: ${name(v - 1) === 'final' ? 'the picture' : name(v - 1)} · <kbd>0</kbd> the picture</span>`;
}

function setMenu(on: boolean) {
  menu = on;
  trace.at(on ? 'in the menu' : game?.touring ? 'on the tour' : 'walking');
  if (game) game.paused = on;
  sound.setDucked(on);
  $('intro').classList.toggle('off', !on);
  $('hud').hidden = on || !showText;
  $('pad').hidden = on;
  $('jump').hidden = on;
  game?.held.clear();
  letGo();
  if (on) {
    void awake?.release();
    awake = null;
  } else void stayAwake();
  if (on && document.pointerLockElement) document.exitPointerLock();
  if (on && !touch) $('walk').focus({ preventScroll: true }); // Enter or Space walks on
}
/** Without a mouse lock (some browsers refuse it) dragging still turns the camera */
function lock(again = true) {
  if (touch) return;
  try {
    // for a second after Esc has let the mouse go, Chrome refuses to take it back: once more then
    (canvas.requestPointerLock() as Promise<void> | undefined)?.catch(() => {
      if (again) setTimeout(() => !menu && !document.pointerLockElement && lock(false), 1400);
    });
  } catch {
    /* dragging works */
  }
}
/** Keeps the screen on while someone watches or walks */
let awake: WakeLockSentinel | null = null;
async function stayAwake() {
  if (phone && !menu && document.visibilityState === 'visible' && (!awake || awake.released))
    try {
      awake = (await navigator.wakeLock?.request('screen')) ?? null;
    } catch {
      /* not allowed: the screen dims as usual */
    }
}
function walk(g: Game) {
  sound.start();
  g.tour(false);
  setMenu(false);
  lock();
}
function tour(g: Game) {
  sound.start();
  if (!g.touring) g.tour(true);
  setMenu(false);
}
/** Sound on or off, remembered */
function mute(on: boolean) {
  sound.setMuted(on);
  $('sound').textContent = on ? 'Sound: off' : 'Sound: on';
}

/** Laptops with a touch screen switch with whatever was used last */
function useTouch(on: boolean) {
  touch = on;
  document.body.classList.toggle('touch', on);
}
function zoom(g: Game, d: number) {
  g.rig.dist = Math.max(1.6, Math.min(12, g.rig.dist + d));
}
/** Upright phones would see a narrow strip: open the view until it is wide enough */
function framed(cam: Camera, aspect: number): Camera {
  const t = Math.tan(cam.fov / 2),
    wide = Math.max(t, Math.min(0.36 / aspect, 0.8));
  return wide > t ? { ...cam, fov: 2 * Math.atan(wide) } : cam;
}

function listen(game: Game) {
  const places = new Places($('places'), landmarks(game.world), to => {
    if (game.touring) lock();
    game.goTo(to);
  });
  document.addEventListener('visibilitychange', () => {
    void stayAwake();
    sound.pause(document.hidden);
  });
  $('sound').onclick = () => {
    sound.start();
    mute(!sound.muted);
  };
  mute(sound.muted);
  // the two lists share the corner and the arrow keys: one at a time
  const soundCheck = () => {
    sound.start();
    places.toggle(false);
    tune.toggle(false);
    rate.toggle(false);
    panel.toggle();
  };
  addEventListener('pointerdown', e => useTouch(e.pointerType === 'touch'), true);
  letGo = touchControls(canvas, $('stick'), {
    active: () => !menu && !game.touring,
    stick: v => {
      game.stick = v;
    },
    look: (x, y) => game.rig.look(x * 1.7, y * 1.7),
    zoom: d => zoom(game, d * 0.02),
  });
  for (const b of document.querySelectorAll<HTMLElement>('#pad [data-key]')) b.onclick = () => game.press(b.dataset.key as Action);
  // on press, not release: a jump must not wait. Held down, it glides
  const jumpButton = $('jump');
  jumpButton.addEventListener('pointerdown', e => {
    e.preventDefault();
    jumpButton.setPointerCapture(e.pointerId);
    game.held.add('jump');
    game.press('jump');
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) jumpButton.addEventListener(t, () => game.held.delete('jump'));
  $('padWalk').onclick = () => walk(game);
  $('padMenu').onclick = () => setMenu(true);
  $('walk').onclick = () => walk(game);
  $('tour').onclick = () => tour(game);
  canvas.onclick = () => {
    if (!menu && !game.touring && !document.pointerLockElement) lock();
  };
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement && !menu && !game.touring) setMenu(true);
  });
  document.addEventListener('mousemove', e => {
    if (!touch && !menu && !game.touring && (document.pointerLockElement || e.buttons & 1)) game.rig.look(e.movementX, e.movementY);
  });
  addEventListener(
    'wheel',
    e => {
      if (!menu) zoom(game, Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 60) * 0.008);
    },
    { passive: true },
  );
  addEventListener('keydown', e => {
    if (e.code === 'Escape' && !menu) return setMenu(true);
    if (e.code === 'Enter' && menu && !e.repeat && document.activeElement === document.body) return walk(game); // else the button in focus has it
    if (
      !menu &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !(e.repeat && e.code.startsWith('Digit')) &&
      (panel.key(e.code) || tune.key(e.code) || rate.key(e.code) || places.key(e.code))
    )
      return e.preventDefault();
    const k = e.code === 'KeyV' && e.shiftKey ? 'viewBack' : KEYS[e.code];
    if (!k || menu || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (e.repeat) return;
    if (k === 'fullscreen') void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
    else if (k === 'hideText') {
      showText = !showText;
      $('hud').hidden = !showText;
    } else if (k === 'sound') {
      sound.start();
      mute(!sound.muted);
      toast(sound.muted ? 'Sound off' : 'Sound on');
    } else if (k === 'soundCheck') soundCheck();
    else if (k === 'places') {
      panel.toggle(false);
      tune.toggle(false);
      rate.toggle(false);
      places.toggle();
    } else if (k === 'tune') {
      panel.toggle(false);
      places.toggle(false);
      rate.toggle(false);
      tune.toggle();
    } else if (k === 'pace') {
      panel.toggle(false);
      places.toggle(false);
      tune.toggle(false);
      rate.toggle();
    } else {
      game.held.add(k);
      game.press(k);
    }
  });
  addEventListener('keyup', e => {
    const k = KEYS[e.code];
    if (
      k &&
      k !== 'fullscreen' &&
      k !== 'hideText' &&
      k !== 'sound' &&
      k !== 'soundCheck' &&
      k !== 'places' &&
      k !== 'tune' &&
      k !== 'pace'
    )
      game.held.delete(k);
  });
  addEventListener('blur', () => {
    game.held.clear();
    letGo();
  });
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    stop();
    fail('The graphics driver stopped the demo. Reload the page to start again.');
  });
}

/** Lowers the internal resolution after 30 slow frames. Raises it only with time to spare, and never back to a step that failed.
 *  Computers aim for 60 fps. If two steps down change nothing, something else sets the pace: it goes back up and accepts that,
 *  and the frames come more slowly, but evenly.
 *  Phones aim for a steady 30 fps. After some seconds of drawing, iOS slows the whole chip down to about half speed, and resting does not
 *  reliably bring it back, so when that happens they settle for good at a steady 20 fps with the resolution one step lower. Only if that is
 *  still too slow do they step down further, and never far */
const governor = {
  i: 3,
  ceiling: phone ? 3 : 5,
  /** the longer side of the picture, at most; ?side=700 to try another */
  side: +(new URLSearchParams(location.search).get('side') ?? 0) || (phone ? 1200 : 2560),
  slow: 0,
  slowMs: 0,
  fast: 0,
  avg: 16,
  limit: phone ? 39 : 20,
  before: null as { i: number; mean: number } | null,
  gap: phone ? 28 : 0,
  /** ms a frame may take, and the step chosen by hand */
  goal: 1000 / 60,
  fixed: null as number | null,
  /** late now and then even at a low resolution: that is accepted */
  tried: false,
  /** 60 cannot be held: down to 30 a second, even and sharper */
  halved: false,
  update(ms: number, gpuMs: number, goal?: number) {
    if (goal && Math.abs(goal - this.goal) > 1) {
      // another limit: begin again from here
      this.limit = goal * 1.2;
      this.ceiling = 5;
      this.slow = this.slowMs = this.fast = 0;
      this.before = null;
      this.avg = goal;
      this.goal = goal;
      this.tried = false;
      pace.slowest = goal;
      this.halved = false;
    }
    if (this.fixed !== null) return SCALES[(this.i = this.fixed)];
    this.avg += (Math.min(ms, 100) - this.avg) * 0.06;
    if (this.avg > this.limit || (!phone && !this.tried && pace.struggles)) {
      this.slow++;
      this.slowMs += Math.min(ms, 100);
    } else this.slow = this.slowMs = 0;
    this.fast = (gpuMs > 0 ? gpuMs < this.goal * 0.48 : this.avg < (phone ? 34.5 : this.goal * 1.05)) ? this.fast + 1 : 0;
    if (this.slow > 30) {
      pace.changed();
      const mean = this.slowMs / this.slow;
      // late only now and then: the mean cannot tell whether a step helped, so it goes on down, but not to a blur
      const nearly = !phone && mean <= this.limit;
      if (!this.before || mean < this.before.mean * 0.85) this.before = { i: this.i, mean };
      if (phone) {
        if (this.gap === 28) {
          this.gap = 45;
          this.limit = 58;
          if (this.i > 2) this.ceiling = this.i = 2;
        } else if (this.i > 1) this.ceiling = --this.i;
      } else if (nearly) {
        if (this.i > 1) this.ceiling = --this.i;
        else if (this.halved || pace.limit !== 'auto') this.tried = true;
        else {
          this.halved = true;
          this.limit = 36;
          pace.slowest = 34;
          this.ceiling = this.i = 3;
        }
      } else if (this.before && (this.before.i - this.i >= 2 || this.i === 0)) {
        if (this.before.i > this.i) this.i = this.before.i;
        // fewer frames then, but evenly spaced
        this.limit = Math.max(mean * 1.25, 36);
        pace.slowest = 34;
        this.before = null;
        this.ceiling = this.i;
      } else this.ceiling = --this.i;
      this.slow = this.slowMs = this.fast = 0;
      this.avg = 16;
    } else if (this.fast > 300 && this.i < this.ceiling) {
      this.i++;
      this.fast = 0;
    }
    return SCALES[this.i];
  },
};
/** The frame rate's panel, with what it can change here */
const rate = new PacePanel($('pace'), pace, frames, {
  scales: SCALES,
  get scale() {
    return governor.fixed === null ? null : SCALES[governor.fixed];
  },
  set scale(s) {
    governor.fixed = s === null ? null : SCALES.indexOf(s);
  },
  get now() {
    return SCALES[governor.i];
  },
});
/** Stops the frame loop for good */
let stopped = false;
const stop = () => {
  stopped = true;
  game = null;
};
function run(game: Game) {
  let last = performance.now(),
    fps = phone ? 30 : 60,
    cpu = 0,
    shown = 0,
    size = '',
    since = 0;
  const frame = (now: number) => {
    if (stopped) return;
    requestAnimationFrame(frame);
    if (phone && now - last < governor.gap) return;
    // no more than two pictures wait for a phone's graphics chip: each holds memory of its own until it is drawn, and the first take long.
    // After two seconds one is sent all the same, in case the browser never says that it is done
    if (phone && now - last < 2000 && game.renderer.pending > 1) return;
    const ms = now - last,
      // how far the world moves on: whole refreshes of the screen, evenly, and none while it is not time for a frame yet
      step = phone ? ms : pace.tick(now, game.renderer.pending),
      dt = Math.min(Math.max(step, 0) / 1000, 0.1);
    if (!step) return;
    last = now;
    if (ms < 1) return;
    const r = game.renderer,
      dpr = Math.min(devicePixelRatio || 1, governor.side / Math.max(innerWidth, innerHeight, 1)),
      nw = Math.max(64, Math.round(innerWidth * dpr)),
      nh = Math.max(64, Math.round(innerHeight * dpr));
    // turning a phone or dragging a window edge passes through many sizes: rebuild the buffers once, when the size has settled
    if (size !== `${nw} ${nh}`) {
      since = size ? now : -1e9;
      size = `${nw} ${nh}`;
    }
    if ((canvas.width !== nw || canvas.height !== nh) && now - since > 200) {
      canvas.width = nw;
      canvas.height = nh;
    }
    const w = canvas.width,
      h = canvas.height;
    r.resize(w, h, governor.update(ms, r.gpuMs, phone ? undefined : pace.goal));
    const t0 = performance.now();
    game.update(dt);
    sound.update(dt, game);
    panel.update(dt);
    r.render(framed(game.camera, w / h), dt);
    const js = performance.now() - t0,
      kept = frames.add(ms, js);
    r.mark(() => (kept.card = performance.now() - t0));
    cpu += (js - cpu) * 0.05;
    rate.update(now);
    trace.running(now, () => `${r.rw}×${r.rh} → ${w}×${h}, ${Math.round(frames.sum.fps)} fps, ${game.env.now.name}`);
    document.body.classList.toggle('touring', game.touring);
    passPanel(r.debugView);
    if (now - shown > 300 && showText && !menu) {
      shown = now;
      fps = frames.sum.fps;
      $('hud').textContent =
        `${game.env.clock}  ${game.env.now.name}  ${Math.round(fps)} fps  ${r.rw}×${r.rh} → ${w}×${h}${touch ? `  js ${cpu.toFixed(0)} ms  ${VERSION}` : game.touring ? '  C to walk' : '  Esc for controls'}`;
    }
  };
  requestAnimationFrame(frame);
}

if (trace.found) {
  $('ended').textContent = `The browser ended the page last time, most likely for want of memory. It was: ${trace.found}`;
  $('ended').hidden = false;
}
try {
  if (!('DecompressionStream' in window))
    throw new Error('This browser is too old for the demo. A current Chrome, Edge, Firefox or Safari will work.');
  useTouch(phone);
  const g = (game = await createGame(canvas, progress, { light: phone }));
  g.onNotice = toast;
  listen(g);
  g.tour(true);
  trace.at('in the menu');
  run(g); // the tour plays behind the menu
  canvas.classList.add('on');
  $('loading').hidden = true;
  $('actions').hidden = false;
  $('walk').focus({ preventScroll: true }); // Enter or Space walks on
  const released = document.documentElement.dataset.released;
  $('version').textContent =
    `Version ${VERSION}${released ? `, released ${new Date(released).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : ''}`;
  document.body.classList.add('ready');
} catch (e) {
  console.error(e);
  trace.at(`stopped by an error: ${e instanceof Error ? e.message.slice(0, 300) : e}`);
  fail(`The demo could not start. ${e instanceof Error ? e.message : e}`);
}
// for the browser console
(globalThis as Record<string, unknown>).wanderer = {
  get game() {
    return game;
  },
  governor,
};
