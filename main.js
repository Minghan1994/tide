const cv = document.getElementById('c');
let tide = null;
try { tide = createTide(cv); } catch (e) { console.error(e); }
if (!tide) document.body.insertAdjacentHTML('beforeend', '<p style="position:fixed;top:40%;width:100%;text-align:center;color:#fff">This needs WebGL2 with float render targets.</p>');

const S = { night: false, nightMix: 0, sound: true, tx: 0, ty: 0, t: 0, ph1: 0, ph2: 0, omega: 1 };
const tilt = { x: 0, y: 0 };
const G = 9.81;
let W, H, dpr, info = null;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function resize() {
  dpr = Math.min(devicePixelRatio || 1, 1.5);
  W = innerWidth; H = innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  if (tide) info = tide.build(W, H);
}

// Tilt drives the physics: forward/back sets the tide and a body force that piles water up the beach or
// pulls it out; sideways pushes an along-shore current; the overall tilt makes the swell bigger and shorter.
function step(dt) {
  S.t += dt;
  const k = Math.min(1, dt * 1.2);
  S.tx += (tilt.x - S.tx) * k;
  S.ty += (tilt.y - S.ty) * k;
  S.nightMix += ((S.night ? 1 : 0) - S.nightMix) * Math.min(1, dt * 3);
  const mag = Math.min(1, Math.hypot(S.tx, S.ty));
  const period = 8 - 4.5 * mag;
  S.omega = (Math.PI * 2) / period;
  S.ph1 += S.omega * dt;
  S.ph2 += S.omega * 1.12 * dt;
  const c0 = Math.sqrt(G * info.offshoreDepth), kx = (Math.PI * 2 * 2) / info.width, k2 = (S.omega * 1.12) / c0;
  const u = {
    sea: S.ty * 0.25, ax: S.tx * 0.12, ay: S.ty * 0.12, amp: 0.28 + 0.35 * mag,
    ph1: S.ph1, ph2: S.ph2, k1: S.omega / c0, k2: Math.sqrt(Math.max(0, k2 * k2 - kx * kx)), kx,
  };
  const n = 3;
  for (let i = 0; i < n; i++) tide.step(dt / n, u);
  return { mag, amp: u.amp };
}

function draw() {
  tide.render({ W, H, dpr, t: S.t, night: S.nightMix });
}

// Audio: brown-noise rumble for distant surf, filtered white-noise wash that follows the swash.
let audio = null;
function noiseBuffer(ac, brown) {
  const b = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate), d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    d[i] = brown ? (last = (last + 0.02 * w) / 1.02) * 3.5 : w;
  }
  return b;
}
function initAudio() {
  if (audio) return;
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  const master = ac.createGain(); master.connect(ac.destination);
  const chain = (brown, type, freq) => {
    const src = ac.createBufferSource(); src.buffer = noiseBuffer(ac, brown); src.loop = true;
    const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ac.createGain(); g.gain.value = 0;
    src.connect(f).connect(g).connect(master); src.start();
    return { f, g };
  };
  audio = { ac, master, rumble: chain(true, 'lowpass', 400), wash: chain(false, 'lowpass', 800) };
}
// shortcut: the wash follows the wave maker delayed by the shallow-water travel time, not the simulated shore
// (reading the GPU state back would stall phones); upgrade if the sound drifts from what you see.
function sound(st) {
  if (!audio) return;
  const { ac, master, rumble, wash } = audio, now = ac.currentTime;
  master.gain.setTargetAtTime(S.sound ? 1 : 0, now, 0.1);
  rumble.g.gain.setTargetAtTime(0.25 + 0.45 * st.mag, now, 0.3);
  const lag = S.omega * info.travel;
  const sets = Math.max(0, Math.cos(S.ph1 - lag) + 0.45 * Math.cos(S.ph2 - lag * 1.12)) / 1.45;
  const env = sets ** 2.2;
  const p = (((S.ph1 - lag) / (Math.PI * 2)) % 1 + 1) % 1;
  const loud = 0.25 + 0.75 * st.mag;
  wash.g.gain.setTargetAtTime(env * loud * 0.32, now, 0.06);
  wash.f.frequency.setTargetAtTime(p < 0.3 ? 700 + 3500 * env : 1800 + 1500 * env, now, 0.08);
}

let gotOrientation = false;
function onOrient(e) {
  if (e.beta == null) return;
  gotOrientation = true;
  const dz = v => (Math.abs(v) < 2 ? 0 : v);
  // shortcut: assumes portrait; landscape would need axes swapped via screen.orientation.angle.
  tilt.y = clamp(dz(e.beta) / 35, -1, 1);
  tilt.x = clamp(dz(e.gamma) / 35, -1, 1);
}

async function start() {
  initAudio();
  audio.ac.resume();
  if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { await DeviceOrientationEvent.requestPermission(); } catch {}
  }
  addEventListener('deviceorientation', onOrient);
  document.getElementById('start').remove();
}

let drag = null;
cv.addEventListener('pointerdown', e => { if (!gotOrientation) drag = { x: e.clientX, y: e.clientY }; });
addEventListener('pointermove', e => {
  if (!drag) return;
  tilt.x = clamp((e.clientX - drag.x) / 150, -1, 1);
  tilt.y = clamp((e.clientY - drag.y) / 150, -1, 1);
});
addEventListener('pointerup', () => { if (drag) { drag = null; tilt.x = tilt.y = 0; } });
const keys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
addEventListener('keydown', e => { const k = keys[e.key]; if (k) { tilt.x = clamp(tilt.x + k[0] * 0.25, -1, 1); tilt.y = clamp(tilt.y + k[1] * 0.25, -1, 1); } if (e.key === ' ') tilt.x = tilt.y = 0; });

document.getElementById('start').addEventListener('click', start);
document.getElementById('mode').addEventListener('click', e => { S.night = !S.night; e.currentTarget.textContent = S.night ? '☀️' : '🌙'; });
document.getElementById('sound').addEventListener('click', e => { S.sound = !S.sound; e.currentTarget.textContent = S.sound ? '🔊' : '🔇'; });
if (new URLSearchParams(location.search).has('night')) { document.getElementById('mode').click(); S.nightMix = 1; }
addEventListener('resize', resize);
resize();

let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 1 / 30); last = now;
  if (!tide) return;
  const st = step(dt);
  draw();
  sound(st);
  window.__tide = { S, tilt, tide };
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
