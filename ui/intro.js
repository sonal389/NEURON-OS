/* NeuroOS entrance: one wordless shot.
 * A neuron wakes and fires, others answer, together they become a brain, which settles into the middle of your own map.
 * Plain WebGL, no libraries. Without WebGL (or with reduced motion) the door simply opens.
 */
(() => {
  'use strict';
  const gate = document.getElementById('gate');
  if (!gate) return;
  const $ = (s) => gate.querySelector(s);
  const cv = $('#gate-cv'), btn = $('#gate-enter'), bar = $('#gate-bar'), skip = $('#gate-skip'), titleEl = $('#gate-title');
  const TAU = Math.PI * 2, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); }, lerp = (a, b, t) => a + (b - a) * t;
  const T0 = performance.now();
  let opened; const entered = new Promise((r) => { opened = r; });
  let phase = 'load', t1 = 0, want = false, mapOf = null, fadeAt = 0, next = false, handed = 0;
  const instant = () => (() => { try { return localStorage.getItem('neuro.intro') === 'off'; } catch { return false; } })();
  const switched = (() => { try { const v = sessionStorage.getItem('neuro.switch') === '1'; sessionStorage.removeItem('neuro.switch'); return v; } catch { return false; } })();     // moving between the brain and the Task Manager: no film

  /* the film, in seconds after you press Enter */
  const ACT = { fire: 0, pull: 1.7, brain: 6.6, glow: 10.2, land: 15.6, open: 18.9, end: 20.2 };

  let seedN = 7; const rnd = () => { seedN = (seedN * 16807) % 2147483647; return seedN / 2147483647; };
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 0.7;

  /* ───────── shapes ───────── */
  /* a neuron: a cell body, branching dendrites and one long axon. Every point knows how far along it is. */
  function growNeuron() {
    const segs = [], norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
    function branch(p, d, len, r, path, depth, axon) {
      const n = Math.max(4, Math.round(len / 0.05)), step = len / n, bend = [gauss() * 0.16, gauss() * 0.16, gauss() * 0.16];
      for (let i = 0; i < n; i++) {
        d = norm(d.map((x, k) => x + bend[k] * 0.35 + gauss() * (axon ? 0.07 : 0.17)));
        const q = p.map((x, k) => x + d[k] * step), r2 = r * (axon ? 0.994 : 0.965);
        segs.push({ a: p, b: q, pa: path, pb: path + step, r }); p = q; path += step; r = r2;
        if (!axon && depth < 4 && i > 1 && rnd() < 0.1 + depth * 0.02) branch(p, norm(d.map((x) => x + gauss() * 1.5)), len * (0.42 + rnd() * 0.25), r * 0.7, path, depth + 1);
      }
      if (depth < 4) { const k = axon ? 7 : 2 + (rnd() < 0.35 ? 1 : 0); for (let j = 0; j < k; j++) branch(p, norm(d.map((x) => x + gauss() * (axon ? 1.9 : 1.15))), len * (axon ? 0.16 : 0.58) * (0.8 + rnd() * 0.5), r * 0.75, path, axon ? 3 : depth + 1); }
    }
    for (let i = 0; i < 9; i++) { const u = (i / 9) * TAU + gauss() * 0.3, v = (i % 3 - 1) * 0.7 + gauss() * 0.2, d = norm([Math.cos(u), Math.sin(u) + 0.15, v]); branch(d.map((x) => x * 0.13), d, 0.62 + rnd() * 0.4, 0.034, 0.13, 0); }
    const ax = norm([0.55, -1, 0.25]); branch(ax.map((x) => x * 0.13), ax, 2.5, 0.03, 0.13, 0, true);
    return segs;
  }
  /* a folded brain seen from outside: two hemispheres, the temporal lobes, cerebellum and stem; +z is the front */
  const noise = (x, y, z) => Math.sin(x * 8.5 + 2.3 * Math.sin(y * 6.1 + z * 1.7) + 1.8 * Math.cos(z * 6.4)) * 0.5 + Math.sin(z * 10.5 + 2.1 * Math.sin(x * 5.2 + y * 4.3)) * 0.36 + Math.cos(y * 9.6 + 1.9 * Math.sin(z * 5.7 - x * 2)) * 0.34;
  const fold = (x, y, z) => 1 - Math.min(1, Math.abs(noise(x, y, z)) * 3.1);          // 1 at the bottom of a groove
  function brainPoint() {
    for (let g = 0; g < 60; g++) {
      const w = rnd();
      if (w < 0.1) {                                                                    // cerebellum: fine horizontal leaves
        const u = rnd() * TAU, v = Math.acos(2 * rnd() - 1), leaf = Math.round(Math.cos(v) * 11) / 11 + gauss() * 0.008, q = Math.sqrt(Math.max(0, 1 - leaf * leaf));
        return { p: [q * Math.cos(u) * 0.43, -0.47 + leaf * 0.2, -0.6 + q * Math.sin(u) * 0.3], n: [q * Math.cos(u), leaf, q * Math.sin(u)], lit: 0.75, lobe: 4 };
      }
      if (w < 0.13) { const u = rnd() * TAU, t = rnd(), r = 0.105 - t * 0.04; return { p: [Math.cos(u) * r, -0.42 - t * 0.52, -0.28 - t * 0.2 + Math.sin(u) * r], n: [Math.cos(u), 0, Math.sin(u)], lit: 0.6, lobe: 5 }; }
      const u = rnd() * TAU, v = Math.acos(2 * rnd() - 1), side = rnd() < 0.5 ? -1 : 1;
      let x = Math.sin(v) * Math.cos(u), y = Math.cos(v), z = Math.sin(v) * Math.sin(u);
      const f = fold(x + side * 0.7, y, z); if (f > 0.4 && rnd() < 0.93) continue;
      const r = 1 - f * 0.1, nx = Math.abs(x) * side, n = [nx, y * 1.2, z];
      x = Math.abs(x) * 0.6 * r * side + side * 0.035; y = y * 0.74 * r; z *= 1.02 * r;
      if (y < -0.18) y = -0.18 + (y + 0.18) * 0.6;
      y -= z > 0.3 ? (z - 0.3) * 0.16 : 0; y += z < -0.35 ? (z + 0.35) * 0.2 : 0;
      const temporal = y < -0.08 && z > -0.42 && z < 0.55 && Math.abs(x) > 0.2; if (temporal) { x *= 1.06; y -= 0.022; }
      return { p: [x, y, z], n, lit: 1 - f, lobe: temporal ? 2 : z > 0.2 ? 0 : z < -0.6 ? 3 : 1 };
    }
    return { p: [0, 0, 0], n: [0, 1, 0], lit: 0, lobe: 1 };
  }

  /* ───────── WebGL ───────── */
  const gl = reduce || instant() ? null : cv.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
  let W = 1, H = 1, DPR = 1, N = 0, film = null;
  function build() {
    const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = (v, f) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, v)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); const u = {}, a = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i++) { const n = gl.getActiveAttrib(p, i).name; a[n] = gl.getAttribLocation(p, n); } return { p, u, a }; };
    const buf = (data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
    const CAM = `uniform mat4 uCam; uniform float uAspect;
      vec4 look(vec3 p){ vec3 v=(uCam*vec4(p,1.)).xyz; return vec4(v.x*2.1/uAspect, v.y*2.1, v.z, -v.z); }`;
    const points = prog(`precision highp float; ${CAM}
      attribute vec4 aSeed; attribute vec4 aNeu; attribute vec4 aBrain; attribute vec4 aNor; attribute vec4 aMap; attribute vec3 aTint;
      uniform float uTime,uGrow,uBrain,uMap,uPulse,uPulse2,uGlow,uPx,uFade; uniform vec2 uRes; uniform vec3 uEye;
      varying vec4 vC;
      void main(){
        float dust=step(aNeu.w,-.5);
        float kb=clamp(uBrain*1.7-aSeed.x*.7,0.,1.); kb=kb*kb*(3.-2.*kb);
        vec3 q=aNeu.xyz+dust*vec3(sin(uTime*.11+aSeed.y*40.),cos(uTime*.09+aSeed.z*40.),sin(uTime*.07+aSeed.x*40.))*.12;
        float sw=(1.-kb)*kb*4.;
        vec3 b=aBrain.xyz*(1.+.012*sin(uTime*1.3+aBrain.y*3.));
        vec3 p=mix(q,b,kb);
        float an=sw*1.5*(aSeed.y-.3); p.xz=mat2(cos(an),-sin(an),sin(an),cos(an))*p.xz; p.y+=sw*.35*sin(aSeed.z*9.);
        vec4 c=look(p);
        float w=max(c.w,.02);
        vec2 ndc=c.xy/w; float behind=step(c.w,.02);
        float km=clamp(uMap*1.6-aSeed.w*.6,0.,1.); km=km*km*km*(km*(km*6.-15.)+10.);
        vec2 goal=vec2(aMap.x/uRes.x*2.-1.,1.-aMap.y/uRes.y*2.);
        ndc=mix(ndc,goal,km);
        gl_Position=vec4(ndc,0.,1.);
        // light: cool structure, warm signals
        float wave=dust>.5?0.:exp(-pow((aNeu.w-uPulse)*7.,2.))+.8*exp(-pow((aNeu.w-uPulse2)*7.,2.));
        float grown=dust>.5?1.:smoothstep(aNeu.w-.05,aNeu.w,uGrow);
        vec3 cool=mix(vec3(.36,.36,.98),vec3(.62,.80,1.),aSeed.z*aSeed.z), warm=vec3(1.,.48,.86);
        vec3 cn=mix(cool,warm,clamp(wave,0.,1.)); float an1=(dust>.5?.22*(.4+.6*aSeed.z):.34+wave*1.1)*grown;
        vec3 view=normalize(uEye-p); float face=dot(normalize(aNor.xyz+.0001),view); float shell=smoothstep(-.25,.65,face);
        float act=0.; for(int i=0;i<4;i++){ float f=float(i); vec3 s=vec3(sin(f*2.1+floor(uTime*.55+f*.37)*1.7)*.5,cos(f*3.3+floor(uTime*.55+f*.37)*2.3)*.45,sin(f*4.7+floor(uTime*.55+f*.37)*3.1)*.8); float ph=fract(uTime*.55+f*.37); act+=exp(-pow((distance(aBrain.xyz,s)-ph*.95)*6.5,2.))*(1.-ph); }
        act=clamp(act*uGlow,0.,1.4);
        vec3 lobe=aBrain.w<.5?vec3(.50,.66,1.):aBrain.w<1.5?vec3(.74,.56,1.):aBrain.w<2.5?vec3(1.,.52,.82):aBrain.w<3.5?vec3(.42,.82,1.):aBrain.w<4.5?vec3(.90,.50,1.):vec3(.66,.66,1.);
        vec3 cb=mix(mix(vec3(.34,.28,.95),lobe,aNor.w),warm,clamp(act,0.,1.)); float ab=(.05+.95*shell)*(.22+.78*aNor.w+act*.9)*1.25;
        vec3 col=mix(cn,cb,kb); float al=mix(an1,ab,kb)+sw*.75*aSeed.z;
        col=mix(col,aTint,km); al=mix(al,.62,km);
        float sz=mix(dust>.5?1.4+aSeed.z*1.8:1.5+aNeu.w*.0+aSeed.z*1.5+wave*2.4,1.7+aNor.w*1.9+act*2.,kb)+sw*2.2;
        sz*=uPx*2.6/max(w,.16); sz=mix(min(sz,26.*uPx),aMap.z*uPx,km);
        al*=1.-behind*(1.-km); al*=mix(1.,smoothstep(.03,.4,w),(1.-km));
        gl_PointSize=max(1.,sz); vC=vec4(col,al*uFade);
      }`, `precision mediump float; varying vec4 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,.1,d); a=a*a*.75+smoothstep(.42,.12,d)*.6; gl_FragColor=vec4(vC.rgb*vC.a*a,0.); }`);
    const lines = prog(`precision highp float; ${CAM}
      attribute vec4 aPos; uniform vec4 uAt; uniform float uGrow,uPulse,uPulse2,uAlpha,uMode,uTime,uGlow; uniform vec3 uEye; varying vec4 vC;
      void main(){
        float c=cos(uAt.w),s=sin(uAt.w); vec3 p=aPos.xyz; p.xz=mat2(c,-s,s,c)*p.xz; p.xy=mat2(cos(uAt.w*.7),-sin(uAt.w*.7),sin(uAt.w*.7),cos(uAt.w*.7))*p.xy; p+=uAt.xyz;
        vec4 q=look(p); gl_Position=vec4(q.xy,0.,max(q.w,.0001)); if(q.w<.03) gl_Position=vec4(5.,5.,0.,1.);
        float wave=exp(-pow((aPos.w-uPulse)*5.,2.))+.8*exp(-pow((aPos.w-uPulse2)*5.,2.));
        vec3 col=mix(vec3(.36,.36,.95),vec3(1.,.52,.88),clamp(wave,0.,1.)); float a=(.30+wave*1.2)*step(aPos.w,uGrow);
        if(uMode>.5){ float f=fract(aPos.w*7.+uTime*.35); float g=exp(-pow((f-.5)*9.,2.))*uGlow; col=mix(vec3(.45,.40,.95),vec3(1.,.55,.9),g); a=.16+.6*g; vec3 n=normalize(p*vec3(1.6,1.3,1.)); a*=smoothstep(-.1,.6,dot(n,normalize(uEye-p))); }
        a*=uAlpha*(1.-smoothstep(3.5,11.,q.w)); vC=vec4(col,a);
      }`, 'precision mediump float; varying vec4 vC; void main(){ gl_FragColor=vec4(vC.rgb*vC.a,0.); }');

    const segs = growNeuron();
    const ln = new Float32Array(segs.length * 8); segs.forEach((g, i) => ln.set([...g.a, g.pa, ...g.b, g.pb], i * 8));
    N = innerWidth < 900 ? 18000 : 32000;
    const seed = new Float32Array(N * 4), neu = new Float32Array(N * 4), bra = new Float32Array(N * 4), nor = new Float32Array(N * 4), map = new Float32Array(N * 4), tint = new Float32Array(N * 3);
    const cum = []; let total = 0; for (const g of segs) { total += Math.hypot(g.a[0] - g.b[0], g.a[1] - g.b[1], g.a[2] - g.b[2]) * (0.35 + g.r * 22); cum.push(total); }
    const pickSeg = () => { const t = rnd() * total; let a = 0, b = cum.length - 1; while (a < b) { const m = (a + b) >> 1; if (cum[m] < t) a = m + 1; else b = m; } return segs[a]; };
    for (let i = 0; i < N; i++) {
      seed.set([rnd(), rnd(), rnd(), rnd()], i * 4);
      const w = rnd();
      if (w < 0.16) { const u = rnd() * TAU, v = Math.acos(2 * rnd() - 1), r = 0.15 * (0.84 + 0.16 * Math.sin(u * 3) * Math.sin(v * 2)) * Math.cbrt(0.25 + rnd() * 0.75); neu.set([Math.sin(v) * Math.cos(u) * r, Math.cos(v) * r, Math.sin(v) * Math.sin(u) * r, 0.02 + r * 0.5], i * 4); }
      else if (w < 0.74) { const g = pickSeg(), t = rnd(), j = g.r * (0.5 + rnd() * 0.9); neu.set([...g.a.map((x, k) => x + (g.b[k] - x) * t + gauss() * j), g.pa + (g.pb - g.pa) * t], i * 4); }
      else { const u = rnd() * TAU, v = Math.acos(2 * rnd() - 1), r = 1.6 + rnd() * 6; neu.set([Math.sin(v) * Math.cos(u) * r, Math.cos(v) * r * 0.7, Math.sin(v) * Math.sin(u) * r, -1], i * 4); }
      const q = brainPoint(); bra.set([...q.p, q.lobe], i * 4); nor.set([...q.n, q.lit], i * 4);
      map.set([0, 0, 2, 0], i * 4); tint.set([1, 1, 1], i * 3);
    }
    // threads between neighbouring points of the brain
    const cell = 0.085, grid = new Map(), K = Math.min(N, 15000), wires = [];
    const id = (x, y, z) => (Math.round(x / cell) + 50) * 10000 + (Math.round(y / cell) + 50) * 100 + Math.round(z / cell) + 50;
    for (let i = 0; i < K; i++) { const k = id(bra[i * 4], bra[i * 4 + 1], bra[i * 4 + 2]); (grid.get(k) || grid.set(k, []).get(k)).push(i); }
    for (const l of grid.values()) for (let i = 0; i + 1 < l.length && i < 7; i++) { const a = l[i] * 4, b = l[i + 1] * 4, s = rnd(); wires.push(bra[a], bra[a + 1], bra[a + 2], s, bra[b], bra[b + 1], bra[b + 2], s + 0.03); }
    const others = Array.from({ length: 34 }, (_, i) => { const a = i * 2.39996, r = 1.7 + Math.sqrt(i) * 0.72; return { at: [Math.cos(a) * r, (rnd() - 0.5) * 2.6, Math.sin(a) * r * 0.9 - 0.4, rnd() * TAU], d: 0.25 + r * 0.17 }; });
    film = { points, lines, B: { aSeed: [buf(seed), 4], aNeu: [buf(neu), 4], aBrain: [buf(bra), 4], aNor: [buf(nor), 4], aMap: [buf(map), 4], aTint: [buf(tint), 3] }, neuron: buf(ln), nN: segs.length * 2, wires: buf(new Float32Array(wires)), nW: wires.length / 4, others, map, tint, bra, draw: N, reach: Math.max(...segs.map((g) => g.pb)) };
  }
  /* send every point to a real dot on your map */
  function aim() {
    if (!film || !mapOf) return;
    let pts; try { pts = mapOf(); } catch { pts = []; }
    if (!pts.length) pts = [[innerWidth / 2, innerHeight / 2, 60, '#F6F4EF', 1]];
    const pick = []; pts.forEach((p, i) => { for (let k = 0; k < p[4]; k++) pick.push(i); });
    const rgb = pts.map((p) => { const n = parseInt(p[3].slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; });
    const you = pts[0], side = Math.PI / 2, cs = Math.cos(side), sn = Math.sin(side), rest = pts.length > 1;
    for (let i = 0; i < N; i++) {
      if (!rest || i % 5 < 3) {                                    // most of it stays a brain, inside the You orb
        const b = i * 4, x = film.bra[b] * cs - film.bra[b + 2] * sn, q = you[2] * 0.7; film.map.set([you[0] + x * q, you[1] - you[2] * 0.12 - film.bra[b + 1] * q, 1.5, 0], b); film.tint.set([0.34, 0.22, 0.5], i * 3); continue;
      }
      const j = pick[Math.floor(Math.random() * pick.length)], p = pts[j], a = Math.random() * TAU, wide = p[2] > 12, r = wide ? p[2] * (0.94 + Math.random() * 0.1) : p[2] * Math.sqrt(Math.random());
      film.map.set([p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r, 2, 0], i * 4); film.tint.set(rgb[j].map((c) => c * (wide ? 0.42 : 0.34)), i * 3);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, film.B.aMap[0]); gl.bufferData(gl.ARRAY_BUFFER, film.map, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, film.B.aTint[0]); gl.bufferData(gl.ARRAY_BUFFER, film.tint, gl.DYNAMIC_DRAW);
  }
  function size() { DPR = Math.min(1.5, devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR; }

  let mx = 0, my = 0, ex = 0, ey = 0, slow = 0, frames = 0, last = T0, running = true, aimed = false;
  addEventListener('pointermove', (e) => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; }, { passive: true });
  addEventListener('resize', () => { if (running && film) { size(); if (aimed) aim(); } });

  function camera(eye, at, roll) {
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); }, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const z = unit(sub(eye, at)), x = unit(cross([Math.sin(roll), Math.cos(roll), 0], z)), y = cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
  }
  const orbit = (yaw, pitch, d, at = [0, 0, 0]) => [at[0] + Math.sin(yaw) * Math.cos(pitch) * d, at[1] + Math.sin(pitch) * d, at[2] + Math.cos(yaw) * Math.cos(pitch) * d];

  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const dt = now - last; last = now; frames++;
    if (frames > 20 && phase !== 'film') { slow = slow * 0.95 + (dt > 34 ? 1 : 0) * 0.05; if (slow > 0.7 && film.draw > 12000) { film.draw = Math.round(film.draw * 0.6); slow = 0; } }
    const age = (now - T0) / 1000, e = phase === 'film' ? (now - t1) / 1000 : 0, on = phase === 'film';
    ex += (mx - ex) * 0.05; ey += (my - ey) * 0.05;
    const grow = ease(age / 3.6) * (film.reach + 0.2);
    // acts
    const kPull = on ? ease((e - ACT.pull) / (ACT.brain - ACT.pull - 0.6)) : 0, kBrain = on ? clamp((e - ACT.brain) / (ACT.glow - ACT.brain)) : 0, kGlow = on ? ease((e - ACT.glow + 1) / 1.4) : 0, kMap = on ? clamp((e - ACT.land) / (ACT.open - ACT.land)) : 0;
    const idle = (age * 0.62) % 3.4 - 0.2, fire = on && e < ACT.pull + 2.4 ? e * 1.55 : idle, fire2 = on && e < ACT.pull + 2.4 ? e * 1.55 - 0.75 : idle - 1.7;
    let eye, at, roll = 0;
    if (kBrain <= 0) {
      const yaw = 0.35 + age * 0.06 + ex * 0.5 + kPull * 0.9, push = on ? 1 - 0.42 * ease(e / ACT.pull) * (1 - kPull) : 1, d = lerp(2.7 * push, 6.6, kPull);
      at = [lerp(0.12, 0, kPull), lerp(-0.18, 0, kPull), 0]; eye = orbit(yaw, 0.1 - ey * 0.35 + kPull * 0.22, d, at); roll = kPull * 0.05;
    } else {
      const b = e - ACT.brain, k = ease(b / 3.4), base = 0.35 + (t1 - T0) / 1000 * 0.06 + ACT.brain * 0.06 + 0.9, side = Math.PI / 2 + Math.floor(base / TAU) * TAU;
      const yaw = lerp(base, side, k) + Math.sin(clamp(b - 1.5, 0, 9) * 0.28) * 0.62 + ex * 0.4;
      at = [0, lerp(0, -0.05, k), 0]; eye = orbit(yaw, lerp(0.32, 0.12, k) - ey * 0.25, lerp(6.6, 2.75, k), at); roll = lerp(0.05, 0, k);
    }
    const cam = camera(eye, at, roll), fade = on ? 1 - ease((e - ACT.open) / (ACT.end - ACT.open)) : ease(age / 1.2);
    gl.viewport(0, 0, cv.width, cv.height); const bgA = on ? 1 - ease((e - ACT.open + 0.5) / 1.2) : 1; gl.clearColor(0.020 * bgA, 0.022 * bgA, 0.058 * bgA, bgA); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.disable(gl.DEPTH_TEST);
    const L = film.lines; gl.useProgram(L.p); gl.uniformMatrix4fv(L.u.uCam, false, cam); gl.uniform1f(L.u.uAspect, W / H); gl.uniform3fv(L.u.uEye, eye); gl.uniform1f(L.u.uTime, age); gl.uniform1f(L.u.uGlow, kGlow);
    const strokes = (b, n) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(L.a.aPos); gl.vertexAttribPointer(L.a.aPos, 4, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.LINES, 0, n); };
    const gone = 1 - ease(kBrain * 2.2);
    if (gone > 0) {
      gl.uniform1f(L.u.uMode, 0); gl.uniform4f(L.u.uAt, 0, 0, 0, 0); gl.uniform1f(L.u.uGrow, grow); gl.uniform1f(L.u.uPulse, fire); gl.uniform1f(L.u.uPulse2, fire2); gl.uniform1f(L.u.uAlpha, gone * fade); strokes(film.neuron, film.nN);
      if (kPull > 0) for (const o of film.others) { const q = (e - ACT.pull) * 1.15 - o.d * 2.1; gl.uniform4fv(L.u.uAt, o.at); gl.uniform1f(L.u.uGrow, clamp((e - ACT.pull + 0.4 - o.d * 0.5) * 2.2, 0, film.reach + 0.2)); gl.uniform1f(L.u.uPulse, q * 1.7); gl.uniform1f(L.u.uPulse2, q * 1.7 - 2.1); gl.uniform1f(L.u.uAlpha, 0.8 * gone); strokes(film.neuron, film.nN); }
    }
    const wires = ease((e - ACT.glow + 1.2) / 1.5) * (1 - ease(kMap * 2.6)); if (on && wires > 0) { gl.uniform1f(L.u.uMode, 1); gl.uniform4f(L.u.uAt, 0, 0, 0, 0); gl.uniform1f(L.u.uAlpha, wires); strokes(film.wires, film.nW); }
    const P = film.points; gl.useProgram(P.p); gl.uniformMatrix4fv(P.u.uCam, false, cam); gl.uniform1f(P.u.uAspect, W / H); gl.uniform3fv(P.u.uEye, eye); gl.uniform2f(P.u.uRes, W, H);
    for (const [k, v] of Object.entries({ uTime: age, uGrow: grow, uBrain: kBrain, uMap: kMap, uPulse: fire, uPulse2: fire2, uGlow: kGlow, uPx: DPR * (H / 900) * Math.sqrt(N / film.draw), uFade: fade })) if (P.u[k]) gl.uniform1f(P.u[k], v);
    for (const [k, [b, n]] of Object.entries(film.B)) if (P.a[k] != null && P.a[k] >= 0) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(P.a[k]); gl.vertexAttribPointer(P.a[k], n, gl.FLOAT, false, 0, 0); }
    gl.drawArrays(gl.POINTS, 0, film.draw);
    for (const k in P.a) gl.disableVertexAttribArray(P.a[k]);
    if (on && next && !handed && e > ACT.glow + 2.4) { hand(); return; }
    if (on && !next && !aimed && e > ACT.land - 0.6) { aimed = true; aim(); }
    if (on && !handed && !fadeAt && e > ACT.open - 0.35) { fadeAt = now; opened(); gate.classList.add('open'); }
    if (on && (handed ? now - handed > 900 : e > ACT.end)) finish();
  }
  /* the brain fades straight into the introduction of 2.8; your workspace opens when that is over */
  function hand() { handed = performance.now(); NeuroLaunch.play({ auto: true, over: true, done: opened }); if (window.NeuronVoice) NeuronVoice.fullscreen(true); }
  function finish() { if (!running && !gate.isConnected) return; running = false; phase = 'done'; gate.remove(); if (gl) { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } if (window.NeuronVoice && !handed) NeuronVoice.fullscreen(false); }
  function cutTo() { if (phase === 'done' || fadeAt || handed) return; fadeAt = performance.now(); opened(); gate.classList.add('open', 'cut'); setTimeout(finish, 650); }

  function enter() {
    if (phase === 'film' || phase === 'done') return;
    if (phase !== 'ready') { want = true; return; }
    gate.classList.add('leaving');
    if (!film) { phase = 'film'; cutTo(); return; }
    phase = 'film'; t1 = performance.now(); next = !switched && !!window.NeuroLaunch && NeuroLaunch.wanted(); if (next) NeuroLaunch.prepare();
    if (window.NeuronVoice && !switched) NeuronVoice.fullscreen(true);
    setTimeout(() => gate.classList.add('playing'), 1500);
    setTimeout(() => { if (!fadeAt && !handed) cutTo(); }, (ACT.open + 4) * 1000);           // whatever happens, the door opens
  }
  btn.addEventListener('click', enter);
  skip.addEventListener('click', cutTo);
  addEventListener('keydown', (e) => {
    if (phase === 'done' || fadeAt || handed) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (phase === 'ready') enter(); cutTo(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopImmediatePropagation(); enter(); }
  }, true);

  function ready(points) {
    if (phase !== 'load') return;
    mapOf = points || mapOf; bar.style.transform = 'scaleX(1)';
    const go = () => { phase = 'ready'; gate.classList.add('ready'); btn.disabled = false; if (switched) { enter(); cutTo(); } else if (want || instant()) enter(); else btn.focus({ preventScroll: true }); };
    setTimeout(go, switched ? 0 : film ? Math.max(0, 2600 - (performance.now() - T0)) : 0);
  }
  setTimeout(() => { if (phase === 'load') ready(); }, 25000);

  /* dive: streaks from a point, used when you open a dot */
  function warp(x, y, color = '#A78BFA', ms = 700) {
    if (reduce) return;
    const c = document.createElement('canvas'), d = Math.min(2, devicePixelRatio || 1); c.className = 'warp-layer'; c.width = innerWidth * d; c.height = innerHeight * d; document.body.appendChild(c);
    const g = c.getContext('2d'), rays = Array.from({ length: 70 }, () => ({ a: Math.random() * TAU, r: 10 + Math.random() * 40, v: 0.6 + Math.random() * 1.5, w: 0.6 + Math.random() * 1.6, c: Math.random() < 0.6 ? color : '#F6F4EF' })), t0 = performance.now();
    (function step(now) {
      const e = (now - t0) / ms; if (e >= 1) { c.remove(); return; }
      g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, innerWidth, innerHeight); g.globalAlpha = 1 - e; g.lineCap = 'round';
      for (const r of rays) { const q = r.r + e * e * 900 * r.v, l = 8 + e * 90 * r.v; g.strokeStyle = r.c; g.lineWidth = r.w; g.beginPath(); g.moveTo(x + Math.cos(r.a) * q, y + Math.sin(r.a) * q); g.lineTo(x + Math.cos(r.a) * (q + l), y + Math.sin(r.a) * (q + l)); g.stroke(); }
      requestAnimationFrame(step);
    })(t0);
  }

  window.NeuroIntro = { status: (_, p) => { bar.style.transform = `scaleX(${p || 0})`; }, title: (t) => { titleEl.textContent = t; }, ready, entered, warp, enter, skip: cutTo, brain: (n) => Array.from({ length: n }, brainPoint), at: (s) => { t1 = performance.now() - s * 1000; } };
  if (gl) { try { size(); build(); requestAnimationFrame(frame); } catch (err) { console.warn('Intro without 3D:', err.message); film = null; } }
})();
