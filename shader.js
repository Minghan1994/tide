const FRAG = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform float uDpr, uT, uShore, uA, uSurge, uPhase, uSpacing, uTx, uMag, uNight, uCol, uR, uPeriod;
uniform sampler2D uEdge;
out vec4 o;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= .5; } return v; }

vec3 edgeAt(float x) {
  float c = x / uCol; int i = int(floor(c)); int n = textureSize(uEdge, 0).x - 1;
  vec3 a = texelFetch(uEdge, ivec2(clamp(i, 0, n), 0), 0).rgb;
  vec3 b = texelFetch(uEdge, ivec2(clamp(i + 1, 0, n), 0), 0).rgb;
  return mix(a, b, fract(c));
}

vec3 sand(vec2 p) {
  float n = fbm(p * .005), m = fbm(p * .03 + 5.);
  float rip = sin(p.y * .12 + p.x * .02 + fbm(p * .007) * 8.);
  float g = hash(floor(p * uDpr * .8));
  vec3 c = mix(vec3(.9, .79, .62), vec3(.98, .91, .77), n * .6 + m * .4);
  c *= .97 + .03 * rip * smoothstep(.3, .7, m);
  c *= .96 + .07 * g;
  return c * mix(vec3(1), vec3(.16, .18, .26), uNight);
}

// Incoming swell. qpos: distance from the swash baseline in wavelengths; crest n sits at q = n.
vec3 swell(vec2 p) {
  float yy = p.y - uTx * (p.x - uSize.x * .5) * .4;
  float qpos = (uShore - uA * .2 - yy) / uSpacing;
  qpos += (noise(vec2(p.x * .004, qpos * .3 + uT * .05)) - .5) * .45;
  float q = qpos + uPhase;
  float c = pow(.5 + .5 * cos(6.2831853 * q), 3.);
  float along = .5 + noise(vec2(p.x * .0035 - q * .6, q * .15 + 11.));
  float cross = pow(.5 + .5 * cos(dot(p, vec2(.019, .012)) - uT * .9), 2.) * .22;
  float h = (c * along * smoothstep(-.1, .5, q) * smoothstep(6., 1., q) * (.35 + uMag)) + cross * smoothstep(-.2, 1., qpos);
  return vec3(h, q, qpos);
}

float caustic(vec2 uv) {
  float t = uT * .35;
  float a = abs(fbm(uv + vec2(t, t * .6)) - .5);
  float b = abs(fbm(uv * 1.4 + vec2(-t * .7, t * .4) + 3.) - .5);
  return pow(1. - min(a, b) * 2.2, 10.);
}

// Voronoi F2-F1: high along cell borders.
float worley(vec2 p) {
  vec2 i = floor(p), f = fract(p); float d1 = 8., d2 = 8.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y), r = g + vec2(hash(i + g), hash(i + g + 19.7)) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return sqrt(d2) - sqrt(d1);
}

// Foam lace: strands along cell borders. w near 1 is solid fresh foam, near 0 is thin old lace.
float lace(vec2 p, float w) {
  vec2 q = p + (vec2(fbm(p * .02 + uT * .15), fbm(p * .02 + 9. - uT * .12)) - .5) * 40.;
  float s = min(worley(q * .13), worley(q * .31 + 7.) * 1.3 + .05) + (fbm(p * .06) - .5) * .35;
  float l = 1. - smoothstep(w * .4, w + .08, s);
  return l * mix(smoothstep(.3, .62, fbm(p * .025 + 4.)), 1., w);
}

// Swash timing inverses (v = height / A): when the run-up reached v, and when the backwash left it.
float riseInv(float v) { float k = clamp((v + .2) / 1.2, 0., 1.); return .3 * 2. * cos(acos(-k) / 3. - 2.0943951); }
float fallInv(float v) { return .3 + .7 * acos(clamp((v - .4) / .6, -1., 1.)) / 3.14159265; }

void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / uDpr;
  vec3 ew = edgeAt(p.x);
  float reach = ew.z;
  float e = ew.x + (fbm(vec2(p.x * .05, uT * .3)) - .5) * 4.;
  float d = e - p.y;
  float back = -d, span = max(ew.y - e, 1.);
  float v = (uR - d / reach) / uA;
  float falling = smoothstep(.3, .45, uPhase);

  vec3 sky = mix(vec3(.62, .8, .97), vec3(.06, .1, .2), uNight);
  vec3 cyan = vec3(.12, .72, 1.);
  vec3 Hv = normalize(normalize(vec3(-.35, -.65, .68)) + vec3(0, 0, 1));

  float ageLeft = (uPhase > .3 && v <= 1.) ? max(uPhase - fallInv(v), 0.) * uPeriod : 99.;
  float wetSand = step(back, span + 2.) * mix(.45, 1., exp(-ageLeft / 2.5)) * (.85 + .15 * fbm(p * .04));
  wetSand = max(wetSand, smoothstep(25., 0., back) * .9);
  vec3 col = sand(p) * mix(1., .6, wetSand);
  float film = max(exp(-ageLeft / .9), exp(-max(back, 0.) / 10.) * .6);
  col = mix(col, sky * mix(.8, .4, uNight), film * .3);

  vec3 sw = swell(p);
  float h = sw.x, q = sw.y, qpos = sw.z;
  float age, cov;

  if (d > 0.) {
    vec2 g = vec2(swell(p + vec2(2, 0)).x - h, swell(p + vec2(0, 2)).x - h) * 4.;
    vec2 rg = vec2(0);
    for (int i = 0; i < 7; i++) {
      float fi = float(i), a = fi * 2.39996 + .6;
      vec2 dir = normalize(vec2(cos(a), sin(a) * .6 + .5));
      float k = .03 * pow(1.55, fi);
      rg += dir * cos(dot(p, dir) * k - uT * (1.4 + fi * .9)) * (.07 / pow(1.25, fi));
    }
    vec2 np = p * .03 + vec2(0, -uT * .4);
    float n0 = fbm(np);
    rg += vec2(fbm(np + vec2(.12, 0)) - n0, fbm(np + vec2(0, .12)) - n0) * .45;
    vec3 N = normalize(vec3(-(g + rg * smoothstep(0., 30., d)), 1.));

    float dpx = d + h * 25.;
    float depth = pow(max(dpx, 0.) / uSize.y, 1.6) * 20.;
    vec2 off = -(g * .25 + rg) * min(dpx, 150.) * .4;
    vec3 bed = sand(p + off) * .6;
    bed *= 1. + caustic((p + off) * .025) * 1.1 * smoothstep(.04, .4, depth) * exp(-depth * .4) * (1. - uNight * .85);
    vec3 T = exp(-vec3(.45, .2, .075) * depth);
    vec3 deep = mix(vec3(0., .3, .7), vec3(0., .012, .035), uNight);
    vec3 water = bed * T + deep * (1. - T);
    float F = .02 + .98 * pow(1. - N.z, 5.);
    water = mix(water, sky, F);
    water *= 1. + clamp(g.y * .8, -.12, .12);
    water += mix(vec3(1., .96, .88), vec3(.6, .7, .9) * .3, uNight) * pow(max(dot(N, Hv), 0.), 500.) * 1.2 * smoothstep(5., 60., d);

    // Foam age: swash foam dates from when the run-up covered this point; surf foam from when the last breaker passed.
    float ageSw = max(uPhase - riseInv(v), 0.) * uPeriod;
    float ageC = fract(q + (fbm(vec2(p.x * .025, q * .7)) - .5) * .18) * uPeriod;
    float inSwash = smoothstep(.35, -.25, qpos);
    float surf = smoothstep(1.25, .3, qpos) * mix(.35 + .65 * uMag, 1., smoothstep(.6, .05, qpos));
    age = mix(ageC, ageSw, inSwash);
    cov = mix(surf * exp(-ageC / 2.4), exp(-ageSw / 1.8), inSwash);
    float roll = mix(.45, 1., smoothstep(1., 7., d)) * smoothstep(16. + 40. * uSurge, 7., d);
    cov = max(cov, roll * (.1 + .9 * uSurge) * (1. - falling));
    float bub = mix(surf * exp(-ageC / .8), exp(-ageSw / .7) * (1. - falling * .7), inSwash);

    vec2 pt = p - vec2(0, uR * .85);
    float w = mix(.04, .82, cov * (.4 + .6 * cov));
    float lc = mix(lace(pt, w), lace(vec2(pt.x, pt.y * .65), w), falling * inSwash);
    float foam = lc * smoothstep(.02, .15, cov) * smoothstep(0., 1.5, d);

    water = mix(water, mix(vec3(.75, .9, .92), vec3(.02, .06, .1), uNight), clamp(bub, 0., 1.) * .45 * smoothstep(.3, .7, fbm(pt * .03)));
    col = mix(col, water, smoothstep(0., 7., d));
    vec3 foamCol = mix(mix(vec3(.78, .85, .88), vec3(1.), lc * (.75 + .25 * fbm(pt * .08))), vec3(.03, .05, .08), uNight);
    col = mix(col, foamCol, pow(foam, .8) * .95);
    float patchy = smoothstep(.35, .7, fbm(pt * .02 + uT * .1));
    float front = smoothstep(10. + 20. * uSurge, 0., d) * (.25 + uSurge);
    col += uNight * cyan * (foam * exp(-age / .5) * (.25 + .9 * patchy) + front * (.5 + .5 * lc) + exp(-d / 30.) * (.08 + uSurge * .4));
    col += uNight * vec3(.03, .05, .09) * F * 6.;
  } else {
    float res = lace(p, .08) * exp(-ageLeft / .5) * .4;
    col = mix(col, mix(vec3(.95), vec3(.03, .05, .08), uNight), res);
    col += uNight * cyan * (res * 1.2 + exp(-back / 10.) * (.08 + uSurge * .4));
  }

  // Bioluminescent sparks: fresh just behind the receding water, fading with distance.
  vec2 gc = floor(p / 5.), gp = fract(p / 5.) - .5;
  float cell = hash(gc);
  vec2 jit = vec2(hash(gc + 7.1), hash(gc + 3.3)) - .5;
  float dot2 = exp(-dot(gp - jit * .6, gp - jit * .6) * 60.);
  float tw = .5 + .5 * sin(uT * (2. + cell * 6.) + cell * 40.);
  float fresh = d > 0. ? smoothstep(50., 0., d) : exp(-back / 35.) * step(back, span + 4.);
  col += uNight * vec3(.45, .9, 1.) * step(.94, cell) * dot2 * tw * fresh * 1.8;

  vec2 uv = p / uSize - .5;
  col *= 1. - .18 * dot(uv * vec2(.8, .6), uv * vec2(.8, .6));
  o = vec4(clamp(col, 0., 1.), 1);
}`;

const VERT = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0, 1); }`;

function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false });
  if (!gl) return null;
  const sh = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  const U = {};
  for (const n of ['uSize', 'uDpr', 'uT', 'uShore', 'uA', 'uSurge', 'uPhase', 'uSpacing', 'uTx', 'uMag', 'uNight', 'uCol', 'uR', 'uPeriod', 'uEdge'])
    U[n] = gl.getUniformLocation(prog, n);
  let texW = 0;
  return (u, edgeData, cols) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (texW !== cols) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, cols, 1, 0, gl.RGBA, gl.FLOAT, edgeData); texW = cols; }
    else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, 1, gl.RGBA, gl.FLOAT, edgeData);
    gl.uniform2f(U.uSize, u.W, u.H);
    for (const k of ['uDpr', 'uT', 'uShore', 'uA', 'uSurge', 'uPhase', 'uSpacing', 'uTx', 'uMag', 'uNight', 'uCol', 'uR', 'uPeriod']) gl.uniform1f(U[k], u[k]);
    gl.uniform1i(U.uEdge, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
