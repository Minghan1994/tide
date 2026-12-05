const cv = document.getElementById('c');
const render = createRenderer(cv);
if (!render) document.body.insertAdjacentHTML('beforeend', '<p style="position:fixed;top:40%;width:100%;text-align:center;color:#fff">This needs WebGL2.</p>');
const COL = 6;

const S = { night: false, nightMix: 0, sound: true, tx: 0, ty: 0, phase: 0, waveAmp: 1, prevR: 0, t: 0, lobes: null, prevLobes: null };
const tilt = { x: 0, y: 0 };
let W, H, dpr, cols, edgeData;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Run-up starts at the incoming bore's speed and decelerates to a stop (s = 1.5u - 0.5u^3, s'(0) = 1.5),
// then drains slowly and overshoots below the mean as backwash.
function swash(p) {
  if (p < 0.3) { const u = p / 0.3; return -0.2 + 1.2 * (1.5 * u - 0.5 * u ** 3); }
  return 0.4 + 0.6 * Math.cos(((p - 0.3) / 0.7) * Math.PI);
}
console.assert(Math.abs(swash(0) - swash(0.9999)) < 0.01 && Math.abs(swash(0.3) - 1) < 1e-9, 'swash continuity');

function resize() {
  dpr = Math.min(devicePixelRatio || 1, 1.5);
  W = innerWidth; H = innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  cols = Math.ceil(W / COL) + 2;
  edgeData = new Float32Array(cols * 4);
  for (let i = 0; i < cols; i++) edgeData[i * 4 + 1] = H * 2 / 3;
}

// Each wave gets its own fixed, irregular edge: relative reach (big lobes) and fine scallops in px.
const hash1 = (i, s) => { const v = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return v - Math.floor(v); };
function vnoise(x, s) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return hash1(i, s) * (1 - u) + hash1(i + 1, s) * u;
}
function newLobes() { return Math.random() * 1000; }
function edgeShape(seed, x) {
  const reach = 1 + (vnoise(x / 190, seed) - 0.5) * 0.5 + (vnoise(x / 75, seed + 1) - 0.5) * 0.22;
  const fine = (vnoise(x / 26, seed + 2) - 0.5) * 7 + (vnoise(x / 9, seed + 3) - 0.5) * 2.5;
  return [reach, fine];
}
S.lobes = S.prevLobes = newLobes();

function step(dt) {
  S.t += dt;
  const k = Math.min(1, dt * 1.2);
  S.tx += (tilt.x - S.tx) * k;
  S.ty += (tilt.y - S.ty) * k;
  S.nightMix += ((S.night ? 1 : 0) - S.nightMix) * Math.min(1, dt * 3);
  const mag = Math.min(1, Math.hypot(S.tx, S.ty));
  const period = 7 / (1 + 1.8 * mag);
  S.phase += dt / period;
  if (S.phase >= 1) { S.phase -= 1; S.waveAmp = 0.75 + Math.random() * 0.5; S.prevLobes = S.lobes; S.lobes = newLobes(); }

  const shore = clamp(H * 2 / 3 + S.ty * H * 0.24, H * 0.22, H * 0.95);
  const A = H * (0.035 + 0.1 * mag) * S.waveAmp;
  const r = A * swash(S.phase);
  const dr = (r - S.prevR) / Math.max(dt, 1e-3);
  S.prevR = r;
  const blend = clamp(S.phase / 0.12, 0, 1);
  for (let i = 0; i < cols; i++) {
    const x = i * COL;
    const [ra, fa] = edgeShape(S.prevLobes, x), [rb, fb] = edgeShape(S.lobes, x);
    const reach = Math.max(0.4, ra + (rb - ra) * blend), fine = fa + (fb - fa) * blend;
    const e = shore + r * reach + S.tx * (x - W / 2) * 0.4 + fine * (0.6 + Math.max(0, r) * 0.012);
    edgeData[i * 4] = e;
    edgeData[i * 4 + 1] = Math.max(e, edgeData[i * 4 + 1] - H * 0.012 * dt);
    edgeData[i * 4 + 2] = reach;
  }
  return { shore, A, r, mag, period, surge: clamp(dr / (A * 4 + 1), 0, 1), spacing: 6 * H * (0.035 + 0.1 * mag) };
}

function draw(st) {
  if (!render) return;
  render({
    W, H, uDpr: dpr, uT: S.t, uShore: st.shore, uA: st.A, uSurge: st.surge, uPhase: S.phase,
    uSpacing: st.spacing, uTx: S.tx, uMag: st.mag, uNight: S.nightMix, uCol: COL, uR: st.r, uPeriod: st.period,
  }, edgeData, cols);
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
function sound(st) {
  if (!audio) return;
  const { ac, master, rumble, wash } = audio, now = ac.currentTime, p = S.phase;
  master.gain.setTargetAtTime(S.sound ? 1 : 0, now, 0.1);
  rumble.g.gain.setTargetAtTime(0.25 + 0.45 * st.mag, now, 0.3);
  const env = (p < 0.3 ? Math.sin((p / 0.3) * Math.PI / 2) : 1 - (p - 0.3) / 0.7) ** 1.6;
  const loud = (0.25 + 0.75 * st.mag) * S.waveAmp;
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
  const dt = clamp((now - last) / 1000, 0, 0.05); last = now;
  const st = step(dt);
  draw(st);
  sound(st);
  window.__tide = { S, tilt };
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
