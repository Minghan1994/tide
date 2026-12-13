// GPU shallow-water simulation (virtual-pipe method: wet/dry run-up works) plus the renderer.
// Grid row 0 is offshore (top of screen); rows grow toward the beach. x wraps around.
// State texture: r = water depth (m), g = foam, b = seconds since last wet, a = fresh agitation (night glow).
// Flux texture: outflow to left, right, offshore, onshore neighbours (m^3/s).

const NOISE = `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= .5; } return v; }
`;

const SIM_HEAD = `#version 300 es
precision highp float;
uniform sampler2D uState, uFlux, uBed;
uniform vec2 uN;
uniform float uL, uDt, uSea, uAx, uAy;
out vec4 o;
const float G = 9.81;
ivec2 wr(ivec2 c) { int nx = int(uN.x); return ivec2((c.x + nx) % nx, clamp(c.y, 0, int(uN.y) - 1)); }
float bed(ivec2 c) { return texelFetch(uBed, wr(c), 0).r; }
float dep(ivec2 c) { return texelFetch(uState, wr(c), 0).r; }
// 32-bit float textures are not filterable on many phones, so interpolate by hand.
vec4 bil(sampler2D t, vec2 cell) {
  vec2 c = cell - .5, f = fract(c); ivec2 i = ivec2(floor(c));
  return mix(mix(texelFetch(t, wr(i), 0), texelFetch(t, wr(i + ivec2(1, 0)), 0), f.x),
             mix(texelFetch(t, wr(i + ivec2(0, 1)), 0), texelFetch(t, wr(i + ivec2(1, 1)), 0), f.x), f.y);
}
// Mean surface under the tilt body force, held at uSea offshore.
float meanEta(ivec2 c) { return uSea + uAy * float(c.y) * uL / G; }
// Depth-limited breaking: crest height above the mean versus local depth (H/h ~ 0.78).
float breaking(ivec2 c, float d) { return d > .04 ? smoothstep(.22, .4, (bed(c) + d - meanEta(c)) / d) : 0.; }
`;

const FLUX = SIM_HEAD + `
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float d = dep(c), e = bed(c) + d;
  vec4 f = texelFetch(uFlux, c, 0), nf;
  vec4 dphi = vec4(-uAx, uAx, -uAy, uAy) * uL / G;
  ivec2 nb[4] = ivec2[4](c + ivec2(-1, 0), c + ivec2(1, 0), c + ivec2(0, -1), c + ivec2(0, 1));
  for (int i = 0; i < 4; i++) {
    float dn = dep(nb[i]), dh = e - bed(nb[i]) - dn + dphi[i];
    nf[i] = max(0., f[i] * (1. - uDt * .01) + uDt * G * (dh > 0. ? d : dn) * dh);
  }
  if (c.y == 0) nf.z = 0.;
  if (c.y == int(uN.y) - 1) nf.w = 0.;
  float hd = max(d, .04), spd = (nf.x + nf.y + nf.z + nf.w) / (uL * hd);
  nf *= (1. - breaking(c, d) * uDt * 1.6) / (1. + uDt * .012 * spd / hd);
  float outf = nf.x + nf.y + nf.z + nf.w;
  if (outf > 0.) nf *= min(1., d * uL * uL / (outf * uDt));
  o = nf;
}`;

const DEPTH = SIM_HEAD + `
uniform float uRelax, uAmp, uPh1, uPh2, uK1, uK2, uKx;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(uState, c, 0), f = texelFetch(uFlux, c, 0);
  float inL = texelFetch(uFlux, wr(c + ivec2(-1, 0)), 0).y, inR = texelFetch(uFlux, wr(c + ivec2(1, 0)), 0).x;
  float inT = c.y > 0 ? texelFetch(uFlux, c + ivec2(0, -1), 0).w : 0.;
  float inB = c.y < int(uN.y) - 1 ? texelFetch(uFlux, c + ivec2(0, 1), 0).z : 0.;
  float b = bed(c);
  float d = max(0., s.r + uDt * (inL + inR + inT + inB - f.x - f.y - f.z - f.w) / (uL * uL));
  vec2 q = vec2(inL - f.x + f.y - inR, inT - f.z + f.w - inB) * .5 / uL;
  vec2 u = d > .02 ? clamp(q / d, -4., 4.) : vec2(0);

  // Wave maker: relax the offshore rows toward two incoming swells (they beat into sets).
  float y = float(c.y) * uL, x = float(c.x) * uL;
  float bend = .4 * sin(uKx * .5 * x + .7) + .15 * sin(uKx * 1.5 * x + 2.1);
  float etaF = uSea + uAmp * (cos(uK1 * y - uPh1 + bend) + .45 * cos(uK2 * y + uKx * x - uPh2));
  d = mix(d, max(0., etaF - b), smoothstep(uRelax, 0., float(c.y)) * min(1., uDt * 6.));

  vec4 sp = bil(uState, vec2(c) + .5 - u * uDt / uL);
  // A steep front face moving onshore is a crest about to spill: whitewater rides on it.
  float face = (bed(c + ivec2(0, -1)) + dep(c + ivec2(0, -1)) - bed(c + ivec2(0, 1)) - dep(c + ivec2(0, 1))) / (2. * uL);
  float spill = smoothstep(.04, .12, face) * smoothstep(0., .4, u.y) * smoothstep(2., 1., d);
  float gen = breaking(c, d) * 2. + spill * 3. + (d > .002 && d < .15 ? smoothstep(.6, 2.2, length(u)) : 0.);
  float foam = sp.g * exp(-uDt / (d > .004 ? 3. : .6)) + gen * uDt * .9;
  float glow = sp.a * exp(-uDt / .45) + gen * uDt * 5.;
  o = vec4(d, min(foam, 1.), d > .006 ? 0. : min(s.b + uDt, 60.), min(glow, 2.));
}`;

const VIEW = `#version 300 es
precision highp float;
uniform sampler2D uState, uFlux, uBed;
uniform vec2 uSize, uN;
uniform float uDpr, uT, uNight, uL;
out vec4 o;
` + NOISE + `
vec3 sand(vec2 p) {
  float n = fbm(p * .005), m = fbm(p * .03 + 5.);
  float rip = sin(p.y * .12 + p.x * .02 + fbm(p * .007) * 8.);
  float g = hash(floor(p * uDpr * .8));
  vec3 c = mix(vec3(.78, .66, .5), vec3(.86, .76, .61), n * .6 + m * .4);
  c *= .97 + .03 * rip * smoothstep(.3, .7, m);
  c *= .96 + .07 * g;
  return c * mix(vec3(1), vec3(.16, .18, .26), uNight);
}
float caustic(vec2 uv) {
  float t = uT * .35;
  float a = abs(fbm(uv + vec2(t, t * .6)) - .5), b = abs(fbm(uv * 1.4 + vec2(-t * .7, t * .4) + 3.) - .5);
  return pow(1. - min(a, b) * 2.2, 10.);
}
float worley(vec2 p) {
  vec2 i = floor(p), f = fract(p); float d1 = 8., d2 = 8.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y), r = g + vec2(hash(i + g), hash(i + g + 19.7)) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return sqrt(d2) - sqrt(d1);
}
// Foam lace: strands along warped cell borders. w near 1 is solid fresh foam, near 0 thin old lace.
float lace(vec2 p, float w) {
  vec2 q = p + (vec2(fbm(p * .02), fbm(p * .02 + 9.)) - .5) * 40.;
  float s = min(worley(q * .13), worley(q * .31 + 7.) * 1.3 + .05) + (fbm(p * .06) - .5) * .35;
  float strands = (1. - smoothstep(w * .4, w + .08, s)) * mix(smoothstep(.3, .62, fbm(p * .025 + 4.)), 1., w);
  float blobs = smoothstep(.64 - w * .3, .78 - w * .3, fbm(q * .07 + 2.) + (fbm(p * .3) - .5) * .12);
  return max(strands, blobs * .95);
}
ivec2 wr(ivec2 c) { int nx = int(uN.x); return ivec2((c.x + nx) % nx, clamp(c.y, 0, int(uN.y) - 1)); }
vec4 bil(sampler2D t, vec2 uv) {
  vec2 c = uv * uN - .5, f = fract(c); ivec2 i = ivec2(floor(c));
  return mix(mix(texelFetch(t, wr(i), 0), texelFetch(t, wr(i + ivec2(1, 0)), 0), f.x),
             mix(texelFetch(t, wr(i + ivec2(0, 1)), 0), texelFetch(t, wr(i + ivec2(1, 1)), 0), f.x), f.y);
}
// Cubic B-spline: contours of the coarse wet/dry field come out round instead of stair-stepped.
vec4 bsp(sampler2D t, vec2 uv) {
  vec2 c = uv * uN - .5, f = fract(c); ivec2 i = ivec2(floor(c));
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w[4] = vec2[4]((1. - f) * (1. - f) * (1. - f) / 6., (3. * f3 - 6. * f2 + 4.) / 6., (-3. * f3 + 3. * f2 + 3. * f + 1.) / 6., f3 / 6.);
  vec4 r = vec4(0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) r += texelFetch(t, wr(i + ivec2(x - 1, y - 1)), 0) * w[x].x * w[y].y;
  return r;
}
float surf(vec2 uv) { return bil(uState, uv).r + texture(uBed, uv).r; }

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / uDpr;
  vec2 uv = p / uSize, tx = 1. / uN;
  vec4 s = bsp(uState, uv);
  float d = max(0., s.r - fbm(p * .045) * .03), dry = bsp(uState, uv + (vec2(fbm(p * .07), fbm(p * .07 + 3.)) - .5) * tx * 1.5).b, pxm = uSize.x / (uN.x * uL);
  vec2 grad = vec2(surf(uv + vec2(tx.x, 0)) - surf(uv - vec2(tx.x, 0)), surf(uv + vec2(0, tx.y)) - surf(uv - vec2(0, tx.y))) / (2. * uL);
  vec4 f = bil(uFlux, uv);
  vec2 vel = d > .03 ? clamp(vec2(f.y - f.x, f.w - f.z) / (uL * d), -3., 3.) : vec2(0);
  float wm = smoothstep(.003, .025, d);

  vec3 sky = mix(vec3(.62, .8, .97), vec3(.06, .1, .2), uNight), cyan = vec3(.12, .72, 1.);
  float wet = exp(-dry / 10.);
  vec3 col = sand(p) * mix(1., .6, max(wet, wm));
  col = mix(col, mix(vec3(.75, .72, .66), sky * .4, uNight), exp(-dry / .8) * .12 * (1. - wm));

  vec2 rg = vec2(0);
  for (int i = 0; i < 7; i++) {
    float fi = float(i), a = fi * 2.39996 + .6;
    vec2 dir = normalize(vec2(cos(a), sin(a) * .6 + .5));
    float k = .03 * pow(1.55, fi);
    rg += dir * cos(dot(p, dir) * k - uT * (1.4 + fi * .9)) * (.07 / pow(1.25, fi));
  }
  vec2 slope = grad * 5. + rg * .5 * smoothstep(0., .25, d);
  vec3 N = normalize(vec3(-slope, 1.));
  vec2 off = -slope * min(d * pxm * 1.5, 120.) * .4;
  vec3 bed = sand(p + off) * .6;
  bed *= 1. + caustic((p + off) * .025) * .5 * smoothstep(.02, .08, d) * smoothstep(.4, .1, d) * (1. - uNight * .85);
  vec3 T = exp(-vec3(1.2, .8, .7) * d * 6.);
  float turb = clamp(clamp(s.g, 0., 1.) * .6 + s.a * .2, 0., 1.) * smoothstep(1., .3, d) * .7;
  vec3 scat = mix(mix(vec3(.03, .19, .21), vec3(.16, .22, .19), turb), vec3(0., .012, .035), uNight);
  vec3 water = bed * T + scat * (1. - T);
  float F = .02 + .98 * pow(1. - N.z, 5.);
  water = mix(water, sky * .8, F) * (1. + clamp(grad.y * 9., -.3, .3) + (fbm(p * .006 + uT * .02) - .5) * .25);
  water += sky * .14 * clamp(-grad.y * 6. - grad.x * 2., -.5, 1.) * (1. - uNight) * smoothstep(.3, 1., d);
  vec3 Hv = normalize(normalize(vec3(-.35, -.65, .68)) + vec3(0, 0, 1));
  water += mix(vec3(1., .96, .88), vec3(.6, .7, .9) * .3, uNight) * pow(max(dot(N, Hv), 0.), 500.) * 1.2 * smoothstep(.05, .5, d) * uNight;
  col = mix(col, water, wm);

  // Foam pattern carried by the flow: two flow-map phases, each reset while the other is visible.
  float cov = clamp(s.g, 0., 1.), w = mix(.04, .62, cov * (.4 + .6 * cov)) * mix(.3, 1., smoothstep(.04, .2, d));
  float ph = fract(uT / 1.4);
  vec2 m = vel * pxm * 1.4;
  vec2 st = vec2(1., .5);
  float lc = mix(lace((p - m * (ph - .5)) * st, w), lace((p + 37. - m * (fract(ph + .5) - .5)) * st, w), abs(2. * ph - 1.));
  float crest = smoothstep(.04, .11, -grad.y + (fbm(p * vec2(.04, .15)) - .5) * .06) * smoothstep(.05, .35, s.a + cov * .3) * smoothstep(.1, .3, d);
  float edge = smoothstep(.003, .01, d) * smoothstep(.025, .01, d) * .4;
  float foam = max(max(lc * smoothstep(.03, .2, cov) * max(wm, .6) * mix(.55, 1., smoothstep(.04, .2, d)), crest), edge);
  lc = foam;
  vec3 foamCol = mix(mix(vec3(.78, .85, .88), vec3(1.), lc * (.75 + .25 * fbm(p * .08))), vec3(.03, .05, .08), uNight);
  col = mix(col, foamCol, pow(foam, .8) * .95);
  float speck = smoothstep(.6, .9, noise(p * .4 + uT * .4)) * smoothstep(.5, .8, noise(p * .09 - uT * .2));
  col += uNight * cyan * (lc * lc * .6 + speck * 1.1 + .03) * smoothstep(0., 1.2, s.a);

  vec2 gc = floor(p / 5.), gp = fract(p / 5.) - .5;
  float cell = hash(gc);
  vec2 jit = vec2(hash(gc + 7.1), hash(gc + 3.3)) - .5;
  float dot2 = exp(-dot(gp - jit * .6, gp - jit * .6) * 60.);
  float tw = .5 + .5 * sin(uT * (2. + cell * 6.) + cell * 40.);
  float fresh = wm > .5 ? smoothstep(.15, 0., d) : exp(-dry / 2.5);
  col += uNight * vec3(.45, .9, 1.) * step(.94, cell) * dot2 * tw * fresh * 1.6;

  vec2 vg = uv - .5;
  col *= 1. - .18 * dot(vg * vec2(.8, .6), vg * vec2(.8, .6));
  o = vec4(clamp(col, 0., 1.), 1);
}`;

const VERT = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0, 1); }`;

function createTide(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false });
  if (!gl) return null;
  if (!gl.getExtension('EXT_color_buffer_float')) return null;

  const compile = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const program = fs => {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'a');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    for (const [n, unit] of [['uState', 0], ['uFlux', 1], ['uBed', 2]]) gl.uniform1i(gl.getUniformLocation(p, n), unit);
    return { p, loc: {} };
  };
  const P = { flux: program(FLUX), depth: program(DEPTH), view: program(VIEW) };
  const use = (prog, vals) => {
    gl.useProgram(prog.p);
    for (const k in vals) {
      const l = prog.loc[k] ??= gl.getUniformLocation(prog.p, k), v = vals[k];
      if (Array.isArray(v)) gl.uniform2f(l, v[0], v[1]); else gl.uniform1f(l, v);
    }
  };

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const texture = (w, h, internal, format, data, filter = gl.LINEAR) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const target = (w, h, data) => {
    const tex = texture(w, h, gl.RGBA32F, gl.RGBA, data, gl.NEAREST), fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('float render target unsupported');
    return { tex, fb };
  };

  let sim = null;
  const L = 0.3;
  const bind = (state, flux) => {
    [[0, state], [1, flux], [2, sim.bed]].forEach(([u, t]) => { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t); });
  };

  // Beach profile: offshore slope with a sandbar, steeper beach face, gentle along-shore variation that wraps in x.
  function bedHeight(i, j, nx, ny) {
    const x = i * L, y = j * L, wm = nx * L, s = ny * L * 0.64 - y, tau = Math.PI * 2;
    let b = s > 0 ? -Math.min(2.8, 0.07 * s) + 0.6 * Math.exp(-(((s - 16) / 5) ** 2)) : -s * 0.085;
    b += 0.06 * Math.sin(tau * 2 * x / wm + y * 0.11) + 0.04 * Math.sin(tau * 5 * x / wm - y * 0.23 + 1.3);
    b += 0.07 * Math.sin(tau * 3 * x / wm) * Math.exp(-((s / 5) ** 2));
    return b;
  }

  function build(width, height) {
    const nx = 96, ny = Math.max(64, Math.round(nx * height / width));
    const bed = new Float32Array(nx * ny), init = new Float32Array(nx * ny * 4);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, b = bedHeight(i, j, nx, ny), d = Math.max(0, -b);
      bed[k] = b;
      init.set([d, 0, d > 0 ? 0 : 60, 0], k * 4);
    }
    sim = { nx, ny, cs: 0, cf: 0, bed: texture(nx, ny, gl.R16F, gl.RED, bed) };
    sim.state = [target(nx, ny, init), target(nx, ny, init)];
    sim.flux = [target(nx, ny, null), target(nx, ny, null)];
    let travel = 0;
    for (let j = 0; j < ny; j++) if (bed[j * nx] < 0) travel += L / Math.sqrt(9.81 * Math.max(0.2, -bed[j * nx]));
    return { travel, width: nx * L, offshoreDepth: -bed[0] };
  }

  function step(dt, u) {
    const s = sim, common = { uN: [s.nx, s.ny], uL: L, uDt: dt, uSea: u.sea, uAx: u.ax, uAy: u.ay };
    gl.viewport(0, 0, s.nx, s.ny);
    bind(s.state[s.cs].tex, s.flux[s.cf].tex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.flux[1 - s.cf].fb);
    use(P.flux, common);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    s.cf = 1 - s.cf;
    bind(s.state[s.cs].tex, s.flux[s.cf].tex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.state[1 - s.cs].fb);
    use(P.depth, { ...common, uRelax: 12, uAmp: u.amp, uPh1: u.ph1, uPh2: u.ph2, uK1: u.k1, uK2: u.k2, uKx: u.kx });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    s.cs = 1 - s.cs;
  }

  function render(u) {
    const s = sim;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    bind(s.state[s.cs].tex, s.flux[s.cf].tex);
    use(P.view, { uSize: [u.W, u.H], uN: [s.nx, s.ny], uDpr: u.dpr, uT: u.t, uNight: u.night, uL: L });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Test hook: depth and foam along one grid column (row 0 offshore).
  function probe(col) {
    const s = sim, out = new Float32Array(s.ny * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.state[s.cs].fb);
    gl.readPixels(col, 0, 1, s.ny, gl.RGBA, gl.FLOAT, out);
    return out;
  }

  return { build, step, render, probe };
}
