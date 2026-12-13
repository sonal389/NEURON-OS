/* Introducing Neuron 2.8 Aatvan: every feature, one by one, in live 3D. It is not a video.
 * Thousands of lights build each feature, then fly apart and become the next. Drag to turn it, press the button to try it, or jump with the row below.
 * Plain WebGL, no libraries, the same light as intro.js. Without WebGL it works the same, only without the shapes.
 */
(() => {
  'use strict';
  const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v), ease = (x) => { x = clamp(x); return x * x * x * (x * (x * 6 - 15) + 10); };
  const CW = 1000, CH = 800, SC = 0.5;             // the drawing board the flat shapes are cut from, and how finely it is read
  let live = null;

  /* ───────── cutting shapes: points in space. w = brightness + colour (0 violet to blue, 1 green, 2 pink, 3 amber) ───────── */
  function cut(draw, N, { k = 0.0036, depth = 0.15, tint = 0, z = 0 } = {}) {
    const w = CW * SC, h = CH * SC, c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.scale(SC, SC); g.fillStyle = g.strokeStyle = '#fff'; g.lineJoin = g.lineCap = 'round'; draw(g);
    const d = g.getImageData(0, 0, w, h).data, edge = [], inner = [], out = [], q = k / SC;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const p = (y * w + x) * 4 + 3; if (d[p] > 128) (d[p - 4] > 128 && d[p + 4] > 128 && d[p - w * 4] > 128 && d[p + w * 4] > 128 ? inner : edge).push(x, y); }
    for (let i = 0; i < N; i++) {
      const r = Math.random(), from = r < 0.62 || !inner.length ? edge : inner, j = Math.floor(Math.random() * (from.length / 2)) * 2, x = (from[j] - w / 2 + Math.random() - 0.5) * q, y = -(from[j + 1] - h / 2 + Math.random() - 0.5) * q;
      if (r < 0.34) out.push([x, y, z + (Math.random() < 0.7 ? 1 : -1) * depth, 0.95 + tint]);                            // the bright rim
      else if (r < 0.62) out.push([x, y, z + (Math.random() * 2 - 1) * depth, 0.34 + tint]);                               // the walls
      else out.push([x, y, z + (Math.random() < 0.7 ? 1 : -1) * depth, 0.2 + Math.random() * 0.22 + tint]);                // front and back
    }
    return out;
  }
  const ball = (N, r, at = [0, 0, 0], tint = 0, lum = () => 0.5) => Array.from({ length: N }, () => { const u = Math.random() * TAU, c = 2 * Math.random() - 1, s = Math.sqrt(1 - c * c), n = [s * Math.cos(u), c, s * Math.sin(u)]; return [at[0] + n[0] * r, at[1] + n[1] * r, at[2] + n[2] * r, clamp(lum(n), 0.06, 0.95) + tint]; });
  const beam = (N, a, b, lum = 0.5, tint = 0) => Array.from({ length: N }, () => { const t = Math.random(); return a.map((v, i) => v + (b[i] - v) * t + (Math.random() - 0.5) * 0.016).concat(lum + tint); });
  const hoop = (N, r, tilt, lum, tint = 0) => Array.from({ length: N }, () => { const a = Math.random() * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r; return [x, z * Math.sin(tilt), z * Math.cos(tilt), lum + tint]; });
  const part = (N, list) => list.flatMap(([share, f]) => f(Math.round(N * share)));
  const P = (d) => (g) => g.fill(new Path2D(d)), R = (x, y, w, h, r) => (g) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };

  const SHAPES = {
    name: (N) => cut((g) => { g.font = '800 420px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('2.8', CW / 2, CH / 2); }, N, { depth: 0.24, k: 0.0042 }),
    tasks: (N) => part(N, [[0.58, (n) => cut(P('M230 190h170l50 60h300q30 0 30 30v300q0 30-30 30H230q-30 0-30-30V220q0-30 30-30z'), n, { depth: 0.2 })], [0.42, (n) => cut((g) => { g.lineWidth = 72; g.beginPath(); g.moveTo(365, 430); g.lineTo(465, 525); g.lineTo(640, 320); g.stroke(); }, n, { depth: 0.1, tint: 1, z: 0.42 })]]),
    map: (N) => { const o = [[1.25, 0.6, 0.2, 2], [-1.15, 0.75, -0.3, 1], [-1.2, -0.65, 0.4, 3], [1.1, -0.8, -0.4, 0], [0.05, 1.2, 0.5, 0], [0.1, -1.2, -0.1, 2]], rim = (n) => 0.2 + (1 - Math.abs(n[2])) * 0.7; return part(N, [[0.34, (n) => ball(n, 0.56, [0, 0, 0], 0, rim)], [0.5, (n) => o.flatMap(([x, y, z, t]) => ball(Math.round(n / 6), 0.27, [x, y, z], t, rim))], [0.16, (n) => o.flatMap(([x, y, z, t]) => beam(Math.round(n / 6), [0, 0, 0], [x, y, z], 0.6, t))]]); },
    chat: (N) => part(N, [[0.62, (n) => cut(P('M230 180h540q60 0 60 60v250q0 60-60 60H470L330 680V550H230q-60 0-60-60V240q0-60 60-60z'), n, { depth: 0.2 })], [0.38, (n) => cut(P('M500 235l34 96 96 34-96 34-34 96-34-96-96-34 96-34z'), n, { depth: 0.1, tint: 2, z: 0.4, k: 0.0036 })]]),
    models: (N) => part(N, [[0.4, (n) => cut(R(270, 170, 460, 460, 60), n, { depth: 0.14 })], [0.22, (n) => cut(R(400, 300, 200, 200, 34), n, { depth: 0.12, z: 0.34, tint: 1 })], [0.38, (n) => cut((g) => { for (let i = 0; i < 4; i++) { const q = 232 + i * 98; for (const [x, y, w, h] of [[q, 80, 42, 100], [q, 620, 42, 100], [180, q - 2, 100, 42], [720, q - 2, 100, 42]]) g.fillRect(x + (w === 42 ? 100 - 5 : 0) * 0.5, y + (h === 42 ? -5 + 0 : 0), w, h); } }, n, { depth: 0.05 })]]),
    modes: (N) => part(N, [[0.5, (n) => ball(n, 0.78, [0, 0, 0], 0, () => 0.5).map((p) => (p[0] + p[1] * 0.35 > 0 ? [p[0], p[1], p[2], 3.75] : [p[0], p[1], p[2], 0.24 + Math.random() * 0.2]))], [0.3, (n) => Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * TAU, c = Math.cos(a), s = Math.sin(a), sun = c + s * 0.35 > 0; return beam(Math.round(n / 12), [c * 1.02, s * 1.02, 0], [c * (sun ? 1.42 : 1.2), s * (sun ? 1.42 : 1.2), 0], sun ? 0.9 : 0.3, sun ? 3 : 0); }).flat()], [0.2, (n) => hoop(n, 1.72, 1.25, 0.5)]]),
    stalk: (N) => part(N, [[0.5, (n) => cut((g) => { g.lineWidth = 42; g.beginPath(); g.moveTo(140, 400); g.quadraticCurveTo(500, 60, 860, 400); g.quadraticCurveTo(500, 740, 140, 400); g.closePath(); g.stroke(); }, n, { depth: 0.14 })], [0.34, (n) => ball(n, 0.5, [0, 0, 0.06], 0, (q) => 0.25 + (1 - Math.abs(q[2])) * 0.65)], [0.16, (n) => ball(n, 0.22, [0, 0, 0.42], 2, () => 0.9)]]),
    files: (N) => part(N, [[0.3, (n) => cut(R(360, 130, 380, 500, 40), n, { depth: 0.07, z: -0.32 })], [0.46, (n) => cut(P('M290 190h260l130 130v340q0 40-40 40H290q-40 0-40-40V230q0-40 40-40z'), n, { depth: 0.09, z: 0.12 })], [0.24, (n) => cut((g) => { g.lineWidth = 26; for (const [y, x] of [[410, 590], [490, 560], [570, 600]]) { g.beginPath(); g.moveTo(330, y); g.lineTo(x, y); g.stroke(); } }, n, { depth: 0.04, z: 0.3, tint: 1 })]]),
    create: (N) => part(N, [[0.5, (n) => cut(P('M400 190l330-70v400a100 84 0 1 1-60-76V240l-210 46v300a100 84 0 1 1-60-76z'), n, { depth: 0.17 })], [0.26, (n) => cut(P('M235 140l24 66 66 24-66 24-24 66-24-66-66-24 66-24z'), n, { depth: 0.08, tint: 2, z: 0.2 })], [0.24, (n) => hoop(n, 1.65, 1.2, 0.5, 2)]]),
    terminal: (N) => part(N, [[0.55, (n) => cut(R(170, 170, 660, 460, 56), n, { depth: 0.16 })], [0.45, (n) => cut((g) => { g.lineWidth = 50; g.beginPath(); g.moveTo(300, 310); g.lineTo(410, 400); g.lineTo(300, 490); g.moveTo(480, 490); g.lineTo(660, 490); g.stroke(); }, n, { depth: 0.08, z: 0.36, tint: 1 })]]),
  };
  const ICON = {
    tasks: 'M4 7V5.5h5.5L11.5 8H20v11H4zM8.5 13.5l2.5 2.5 4.5-5', map: 'M12 14.6a2.6 2.6 0 100-5.2 2.6 2.6 0 000 5.2zM5 7a1.8 1.8 0 100-3.6A1.8 1.8 0 005 7zM19 7a1.8 1.8 0 100-3.6A1.8 1.8 0 0019 7zM5 20.6A1.8 1.8 0 105 17a1.8 1.8 0 000 3.6zM19 20.6a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6zM6.4 6.6l3.6 3.4M17.6 6.6L14 10M6.4 17.4L10 14M17.6 17.4L14 14', chat: 'M4 5h16v11H10l-4 4v-4H4zM12 7.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5L8.500 11l2.500-1z', models: 'M7 7h10v10H7zM10 10h4v4h-4zM9.500 7V4M14.500 7V4M9.500 20v-3M14.500 20v-3M7 9.500H4M7 14.500H4M20 9.500h-3M20 14.500h-3',
    modes: 'M12 16.500a4.500 4.500 0 100-9 4.500 4.500 0 000 9zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400', stalk: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 14.800a2.800 2.800 0 100-5.600 2.800 2.800 0 000 5.600z', files: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6', create: 'M9 18V6l10-2v12M9 18a2.500 2.500 0 11-5 0 2.500 2.500 0 015 0zM19 16a2.500 2.500 0 11-5 0 2.500 2.500 0 015 0z', terminal: 'M3.500 5h17v14h-17zM7 9.500l3 2.500-3 2.500M12 15h5',
  };
  /* what is on the page: id, name, new in 2.8?, what it does, the button, and what the button does */
  const tab = (id) => () => { const b = document.querySelector(`.ws-tab[data-tab="${id}"]`); if (b) b.click(); }, nav = (id) => () => { const b = document.querySelector(`#sidebar [data-nav="${id}"]`); if (b) b.click(); };
  const here = () => new URLSearchParams(location.search).get('space') === 'tasks', T = () => window.NeuroTasks;
  const FEATURES = [
    ['tasks', 'Task Manager', 1, 'Type a task, with a time if you like. Mark it done or do it later. See your tasks as a chart, or in order in 3D folders.', 'Open Task Manager', () => { if (!here()) T().go(true); }],
    ['modes', 'Light and dark', 1, 'Two modes for the whole app. Choose the other one here, or any time in Settings.', 'Switch the mode', () => window.NeuroLook.set(window.NeuroLook.light ? 'dark' : 'light')],
    ['stalk', 'Stalk mode', 1, 'Your dots hide. Move your mouse over a domain and they all come out.', 'Turn it on', () => { const N = window.Neuron; if (N) N.setStalk(true); }],
    ['models', 'AI models', 1, 'One app, many AIs: Claude, GPT, Gemini, Mistral, NVIDIA, Hugging Face and more. Several are free to use.', 'See the models', nav('models')],
    ['map', 'Your brain', 0, 'Everything you keep becomes a dot. Dots live in domains, and you draw the links between them.', 'Go to the map', () => { if (here()) T().go(false); }],
    ['chat', 'AI workspace', 0, 'Ask about your own notes and files, or tell it to change your brain for you.', 'Start a chat', tab('chat')],
    ['files', 'Files and notes', 0, 'Drop in a PDF, a Word file or a note. It is read, filed and ready to search.', 'Open files', tab('files')],
    ['create', 'Music and pictures', 0, 'Play full songs and make pictures without leaving the app.', 'Open music', tab('music')],
    ['terminal', 'Terminal', 0, 'A real command line beside your brain. Only you can type in it, never the AI.', 'Open the terminal', tab('terminal')],
  ];

  /* the shapes are cut while the first film plays, one at a time, so nothing stops when their turn comes */
  const COUNT = innerWidth < 900 ? 11000 : 20000, cutOut = new Map();
  function points(id) { let l = cutOut.get(id); if (l) return l; l = SHAPES[id](COUNT); while (l.length < COUNT) l.push(l[Math.floor(Math.random() * l.length)]); l.length = COUNT; cutOut.set(id, l); return l; }
  function prepare() { const todo = Object.keys(SHAPES), step = () => { const id = todo.shift(); if (!id) return; points(id); setTimeout(step, 260); }; setTimeout(step, 400); }
  const wanted = () => { try { return localStorage.getItem('neuro.intro28') !== 'off'; } catch { return true; } };

  /* the brain at the end of the first film, in the same place and the same size */
  function brainLike(N) { const t = Math.PI / 2 - 0.45, c = Math.cos(t), s = Math.sin(t), k = 1.7; return window.NeuroIntro.brain(N).map((q) => [(q.p[0] * c - q.p[2] * s) * k, q.p[1] * k + 0.1, (q.p[2] * c + q.p[0] * s) * k, 0.1 + q.lit * 0.55 + (q.lobe === 2 ? 2 : 0)]); }

  function stage(cv, first = 'dust') {
    const gl = cv.getContext('webgl', { alpha: false, antialias: true, powerPreference: 'high-performance' }); if (!gl) return null;
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const prog = (v, f) => { const p = gl.createProgram(), u = {}, a = {}; gl.attachShader(p, sh(gl.VERTEX_SHADER, v)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return { p, u: (n) => (n in u ? u[n] : (u[n] = gl.getUniformLocation(p, n))), a: (n) => (n in a ? a[n] : (a[n] = gl.getAttribLocation(p, n))) }; };
    const LOOK = 'uniform mat4 uCam; uniform vec2 uShift; uniform float uAspect,uFloor; vec4 look(vec3 p){ if(uFloor>.5) p.y=-2.75-p.y; vec3 v=(uCam*vec4(p,1.)).xyz; return vec4(v.x*2.1/uAspect-v.z*uShift.x, v.y*2.1-v.z*uShift.y, v.z, -v.z); }';
    const D = prog(`precision highp float; ${LOOK}
      attribute vec4 aFrom,aTo,aSeed; uniform float uMix,uTime,uSweep,uPx,uFade,uGlow; varying vec4 vC;
      vec3 paint(float w,vec3 p){ float t=floor(w+.02); vec3 c=mix(vec3(.50,.34,1.),vec3(.25,.78,1.),smoothstep(-1.5,1.5,p.x+p.y*.5)); return t<.5?c:t<1.5?vec3(.28,1.,.58):t<2.5?vec3(1.,.48,.86):vec3(1.,.74,.28); }
      void main(){
        float k=clamp(uMix*1.55-aSeed.x*.55,0.,1.); k=k*k*(3.-2.*k); float s=k*(1.-k)*4.; vec3 p=mix(aFrom.xyz,aTo.xyz,k);
        float an=s*(.8+aSeed.y*1.6); p.xz=mat2(cos(an),-sin(an),sin(an),cos(an))*p.xz; p+=s*(aSeed.yzx-.5)*vec3(1.7,1.4,1.7); p+=.006*sin(uTime*2.+aSeed.xyz*40.);      // they fly round as they change places
        vec4 q=look(p); float w=max(q.w,.02); gl_Position=vec4(q.xy,0.,w); if(q.w<.05) gl_Position=vec4(9.,9.,0.,1.);
        float l=mix(fract(aFrom.w+.02)-.02,fract(aTo.w+.02)-.02,k); vec3 col=mix(paint(aFrom.w,p),paint(aTo.w,p),k);
        float sweep=exp(-pow((p.x+p.y*.35-uSweep)*2.6,2.)); col=mix(col,vec3(1.,.94,1.),clamp(sweep*.85+s*.25,0.,1.));
        float a=(l*(.75+.25*sin(uTime*3.+aSeed.y*60.))+sweep*.6*l+s*.28)*(uFloor>.5?.045:1.)*smoothstep(.1,.9,w)*(1.-smoothstep(8.,15.,w));
        gl_PointSize=clamp((2.6+aSeed.z*2.2+l*1.4+sweep*2.6+s*2.)*(1.+uGlow*7.)*uPx*2.9/w,1.,(uGlow>.5?64.:34.)*uPx); vC=vec4(col,a*uFade*(uGlow>.5?.1:1.4));
      }`, 'precision mediump float; varying vec4 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,.1,d); a=a*a*.7+smoothstep(.42,.12,d)*.65; gl_FragColor=vec4(vC.rgb*vC.a*a,1.); }');
    const Q = prog(`precision highp float; ${LOOK} attribute vec4 aPos; uniform float uTime,uAlpha,uSweep; varying vec4 vC;
      void main(){ vec4 q=look(aPos.xyz); gl_Position=vec4(q.xy,0.,max(q.w,.02)); if(q.w<.05) gl_Position=vec4(9.,9.,0.,1.);
        float run=exp(-pow((fract(aPos.w*5.-uTime*.22)-.5)*9.,2.)), sweep=exp(-pow((aPos.x+aPos.y*.35-uSweep)*2.6,2.));
        vC=vec4(mix(mix(vec3(.45,.34,1.),vec3(.25,.72,1.),smoothstep(-1.5,1.5,aPos.x)),vec3(1.,.6,.95),run),(.16+run*.5+sweep*.5)*uAlpha*(uFloor>.5?.05:1.)); }`, 'precision mediump float; varying vec4 vC; void main(){ gl_FragColor=vec4(vC.rgb*vC.a,1.); }');

    const N = COUNT, SKY = 1200, buf = (d) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); return b; };
    const far = (n, a, b) => Array.from({ length: n }, () => { const u = Math.random() * TAU, v = Math.acos(2 * Math.random() - 1), r = a + Math.random() * b; return [Math.sin(v) * Math.cos(u) * r, Math.cos(v) * r * 0.7, Math.sin(v) * Math.sin(u) * r, 0.15 + Math.random() * 0.4]; }), flat = (l) => { const f = new Float32Array(l.length * 4); l.forEach((p, i) => f.set(p, i * 4)); return f; };
    const sky = buf(flat(far(SKY, 3.4, 7))), seed = buf(Float32Array.from({ length: N * 4 }, () => Math.random())), made = new Map();
    function shape(id) {
      let m = made.get(id); if (m) return m; const l = id === 'dust' ? far(N, 2.5, 6) : id === 'brain' ? brainLike(N) : points(id); m = { pts: buf(flat(l)), n: 0 };
      if (id !== 'dust' && id !== 'brain') {                                                                            // threads between neighbours: the skeleton
        const cell = 0.055, grid = new Map(), o = []; for (let i = 0; i < N; i += 3) { const p = l[i], k = (Math.round(p[0] / cell) + 128) * 65536 + (Math.round(p[1] / cell) + 128) * 256 + Math.round(p[2] / cell) + 128; (grid.get(k) || grid.set(k, []).get(k)).push(p); }
        for (const g of grid.values()) for (let i = 0; i + 1 < g.length && i < 4; i++) { const s = Math.random(); o.push(...g[i].slice(0, 3), s, ...g[i + 1].slice(0, 3), s + 0.03); } m.lines = buf(new Float32Array(o)); m.n = o.length / 4;
      }
      made.set(id, m); return m;
    }
    let W = 1, H = 1, DPR = 1, draw = N, slow = 0, low = 1, from = shape(first), to = from, t0 = -9, next = null, spin = 0, spun = 0; const size = () => { DPR = Math.min(1.5, devicePixelRatio || 1) * low; W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR; }; size();
    function camera(eye) {
      const l = Math.hypot(...eye), z = eye.map((v) => v / l), h = Math.hypot(z[0], z[2]) || 1, x = [z[2] / h, 0, -z[0] / h], y = [z[1] * x[2], z[2] * x[0] - z[0] * x[2], -z[1] * x[0]];
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, 0, 0, -l, 1]);
    }
    const bind = (loc, b) => { if (loc < 0) return; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0); };
    return {
      size, warm: shape, show(id) { next = id; }, end() { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); },
      render(e, dt, yaw, pitch, fade, sx, sy) {
        slow = slow * 0.94 + (dt > 24 ? 0.06 : 0); if (slow > 0.55 && low > 0.5) { low *= 0.75; draw = Math.round(draw * 0.8); size(); slow = 0; }          // a slower computer gets a lighter picture, not a stuttering one
        if (next && e - t0 > 0.75) { const s = shape(next); next = null; if (s !== to) { from = to; to = s; t0 = e; spun = spin; } }
        const mix = clamp((e - t0) / 1.35), still = clamp(1 - (1 - mix) * 6), sweep = -2.6 + clamp((e - t0 - 1.2) / 1.2) * 5.6, aspect = W / H, d = 4.7 * Math.max(1, aspect < 1 ? 1.25 / aspect * 0.8 : 1); spin = spun + ease(mix) * TAU;
        const a = yaw + spin, cam = camera([Math.sin(a) * Math.cos(pitch) * d, Math.sin(pitch) * d, Math.cos(a) * Math.cos(pitch) * d]);
        gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(0.018 * fade, 0.02 * fade, 0.055 * fade, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        const all = (p, floor) => { gl.useProgram(p.p); gl.uniformMatrix4fv(p.u('uCam'), false, cam); gl.uniform2f(p.u('uShift'), sx, sy); gl.uniform1f(p.u('uAspect'), aspect); gl.uniform1f(p.u('uFloor'), floor); gl.uniform1f(p.u('uTime'), e); gl.uniform1f(p.u('uSweep'), sweep); };
        { const floor = 0;
          if (to.n && still > 0) { all(Q, floor); gl.uniform1f(Q.u('uAlpha'), still * fade); bind(Q.a('aPos'), to.lines); gl.drawArrays(gl.LINES, 0, to.n); }
          all(D, floor); gl.uniform1f(D.u('uMix'), mix); gl.uniform1f(D.u('uPx'), DPR * (H / 900) * Math.sqrt(N / draw)); gl.uniform1f(D.u('uFade'), fade); gl.uniform1f(D.u('uGlow'), 0);
          bind(D.a('aSeed'), seed); bind(D.a('aFrom'), from.pts); bind(D.a('aTo'), to.pts); gl.drawArrays(gl.POINTS, 0, draw);
          if (!floor) { gl.uniform1f(D.u('uGlow'), 1); gl.drawArrays(gl.POINTS, 0, Math.round(draw * 0.09)); gl.uniform1f(D.u('uGlow'), 0); gl.uniform1f(D.u('uMix'), 1); bind(D.a('aFrom'), sky); bind(D.a('aTo'), sky); gl.drawArrays(gl.POINTS, 0, SKY); }
        }
      },
    };
  }

  /* ═════════ one feature after another ═════════ */
  const STAY = 4600;                                   // how long each one stays, in milliseconds
  function play({ auto = false, over = false, done = null } = {}) {
    if (live) return; if (auto && !wanted()) { if (done) done(); return; }
    const s = document.createElement('div'), $ = (q) => s.querySelector(q), calm = matchMedia('(prefers-reduced-motion: reduce)').matches; s.className = 'nv' + (over ? ' over' : ''); s.setAttribute('role', 'dialog'); s.setAttribute('aria-label', 'Introducing Neuron 2.8 Aatvan');
    const STEPS = [['name', 'Neuron 2.8 Aatvan', 0, 'Here is everything it can do.', '', null], ...FEATURES, ['name', 'All yours', 0, 'You can see this again any time in Settings.', 'Open my brain', () => {}]], END = STEPS.length - 1;
    s.innerHTML = `<canvas></canvas><div class="nv-hold" aria-hidden="true"></div>
      <div class="nv-show" aria-live="polite"><em></em><h2></h2><p></p><button class="nv-try"></button></div>
      <div class="nv-bar"><button class="nv-pause" aria-label="Pause"><svg viewBox="0 0 24 24"><path class="a" d="M8.5 6v12M15.5 6v12"/><path class="b" d="M8.5 5.500v13l10-6.500z"/></svg></button>
        <nav>${FEATURES.map(([id, name], i) => `<button class="nv-t" data-i="${i + 1}" aria-label="${name}" title="${name}"><svg viewBox="0 0 24 24"><path d="${ICON[id]}"/></svg><u></u></button>`).join('')}</nav></div>
      <button class="nv-go">Skip</button>`;
    document.body.appendChild(s);
    let film = null; try { film = stage($('canvas'), over && window.NeuroIntro ? 'brain' : 'dust'); } catch (e) { console.warn('2.8 without 3D:', e.message); } s.classList.toggle('flat', !film);
    const t0 = performance.now(); let last = t0, raf = 0, shut = false, outAt = 0, at = -1, yaw = 0.45, pitch = 0.14, vy = 0, idle = 1e4, hold = null, warm = 0, age = 0, run = !calm, rest = false;
    const dots = [...s.querySelectorAll('.nv-t')];
    function show(i) {
      i = clamp(i, 0, END); if (i === at) return; at = i; age = 0; const f = STEPS[i], p = $('.nv-show');
      dots.forEach((b, k) => { const me = k + 1 === i; b.classList.toggle('on', me); b.classList.toggle('past', k + 1 < i); if (me) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); b.style.removeProperty('--p'); });
      p.classList.remove('in'); void p.offsetWidth; $('.nv-show em').textContent = i === 0 ? 'Introducing' : f[2] ? 'New in 2.8' : ''; $('.nv-show h2').textContent = f[1]; $('.nv-show p').textContent = f[3]; $('.nv-try').textContent = f[4]; $('.nv-try').hidden = !f[4]; p.classList.add('in'); p.classList.toggle('later', i > 0);
      $('.nv-go').hidden = i === END; if (film) { if (over && i === 0) setTimeout(() => film.show(f[0]), 450); else film.show(f[0]); }
    }
    const going = (on) => { run = on; s.classList.toggle('paused', !on); $('.nv-pause').setAttribute('aria-label', on ? 'Pause' : 'Play'); if (on && at === END) show(0); };
    show(0); going(run);
    s.addEventListener('click', (e) => {
      const t = e.target.closest('.nv-t'); if (t) { show(+t.dataset.i); return; }
      if (e.target.closest('.nv-pause')) { going(!run); return; }
      if (e.target.closest('.nv-try')) { const f = STEPS[at]; if (f[0] === 'modes') { f[5](); return; } close(); f[5](); return; }
      if (e.target.closest('.nv-go')) close();
    });
    $('.nv-try').addEventListener('pointerenter', () => { rest = true; }); $('.nv-try').addEventListener('pointerleave', () => { rest = false; });
    /* drag to turn it */
    $('.nv-hold').addEventListener('pointerdown', (e) => { hold = { id: e.pointerId, x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); s.classList.add('turning'); });
    $('.nv-hold').addEventListener('pointermove', (e) => { if (!hold || hold.id !== e.pointerId) return; const dx = e.clientX - hold.x, dy = e.clientY - hold.y; hold.x = e.clientX; hold.y = e.clientY; yaw -= dx * 0.008; vy = -dx * 0.008; pitch = clamp(pitch + dy * 0.006, -0.5, 1.1); idle = 0; });
    for (const k of ['pointerup', 'pointercancel']) $('.nv-hold').addEventListener(k, () => { hold = null; s.classList.remove('turning'); });
    const size = () => film && film.size(); addEventListener('resize', size);
    function frame(now) {
      raf = requestAnimationFrame(frame); const e = (now - t0) / 1000, dt = Math.min(60, now - last); last = now; idle += dt;
      if (run && !hold && !rest && idle > 2500) { age += dt; if (at) dots[at - 1] && dots[at - 1].style.setProperty('--p', clamp(age / STAY).toFixed(3)); if (age > (at === END ? 3400 : at ? STAY : 4000)) { if (at === END) close(); else show(at + 1); } }
      if (!film) return;
      if (!hold) { yaw += vy; vy *= 0.94; if (!calm) { const k = clamp((idle - 1800) / 2500) * 0.025; yaw += (Math.sin(e * 0.5) * 0.5 - Math.atan2(Math.sin(yaw), Math.cos(yaw))) * k; pitch += (0.14 - pitch) * k; } }
      const wide = innerWidth >= 900; film.render(e, dt, yaw, pitch, Math.min(over ? 1 : ease(e / 0.8), outAt ? 1 - ease((now - outAt) / 600) : 1), wide ? -0.36 * (over ? ease((e - 0.5) / 1.5) : 1) : 0, wide ? 0.05 : 0.34);
      if (warm < FEATURES.length && e > 1.6 + warm * 0.35) film.warm(FEATURES[warm++][0]);               // cut the other shapes one by one, between frames
    }
    raf = requestAnimationFrame(frame);
    function close() {
      if (shut) return; shut = true; outAt = performance.now(); if (done) done(); if (over && window.NeuronVoice) NeuronVoice.fullscreen(false); s.classList.add('out'); removeEventListener('keydown', key, true); removeEventListener('resize', size);
      setTimeout(() => { cancelAnimationFrame(raf); if (film) film.end(); s.remove(); live = null; }, 700);
    }
    function key(e) {
      const inside = e.target.closest && e.target.closest('.nv');
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); show(at + (e.key === 'ArrowRight' ? 1 : -1)); } else if (e.key === ' ' && !inside) { e.preventDefault(); going(!run); }
      if (!inside) e.stopImmediatePropagation();
    }
    addEventListener('keydown', key, true); requestAnimationFrame(() => s.classList.add('in')); live = { close, show };
  }
  window.NeuroLaunch = { play, prepare, wanted, show: (i) => live && live.show(i), get playing() { return !!live; } };
})();
