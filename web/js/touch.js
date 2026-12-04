// Touch: the left side of the screen is a thumb stick, the right side turns the camera, two fingers there zoom
const RADIUS = 56;

export function touchControls(canvas, stickEl, { active, stick, look, zoom }) {
  const looks = new Map(), knob = stickEl.firstElementChild; let move = null;
  const release = () => { move = null; stick(null); stickEl.classList.remove('on'); };
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !active()) return;
    e.preventDefault(); try { canvas.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
    if (!move && e.clientX < innerWidth * 0.45) { move = { id: e.pointerId, x: e.clientX, y: e.clientY }; stickEl.style.translate = `${e.clientX}px ${e.clientY}px`; knob.style.translate = '0 0'; stickEl.classList.add('on'); }
    else looks.set(e.pointerId, [e.clientX, e.clientY]);
  });
  canvas.addEventListener('pointermove', e => {
    if (move?.id === e.pointerId) {
      const dx = e.clientX - move.x, dy = e.clientY - move.y, k = Math.min(1, RADIUS / Math.max(Math.hypot(dx, dy), 1)), x = dx * k, y = dy * k;
      knob.style.translate = `${x}px ${y}px`; stick([x / RADIUS, -y / RADIUS]); return;
    }
    const p = looks.get(e.pointerId); if (!p) return;
    const now = [e.clientX, e.clientY], other = [...looks].find(([id]) => id !== e.pointerId)?.[1];
    if (other) zoom(Math.hypot(p[0] - other[0], p[1] - other[1]) - Math.hypot(now[0] - other[0], now[1] - other[1])); else look(now[0] - p[0], now[1] - p[1]);
    looks.set(e.pointerId, now);
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(t, e => { if (move?.id === e.pointerId) release(); looks.delete(e.pointerId); });
  return () => { looks.clear(); release(); };
}
