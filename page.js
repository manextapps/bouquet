"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const PREVIEW = navigator.userAgent.includes("BouquetPreview");
  const petalOf = s => FLOWERS[s.flower].petal, isBloom = s => FLOWERS[s.flower].type === 0;
  const canvas = $("scene");
  let gift = null;

  const picture = src => new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i); i.onerror = no; i.src = src;
  });

  // ---- Drawing. Both painters take the same list: { img, uv: [x, y, w, h] in 0..1, cols, rows, pts, shade, alpha } ----

  function glPainter() {
    const gl = canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: true }) || canvas.getContext("webgl", { antialias: false, premultipliedAlpha: true });
    if (!gl) return null;
    const two = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
    const prog = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, "attribute vec2 p;attribute vec2 t;uniform vec2 r;uniform vec4 v;varying vec2 u;void main(){vec2 q=(p*v.z+v.xy)/r;gl_Position=vec4(q.x*2.-1.,1.-q.y*2.,0,1);u=t;}"],
      [gl.FRAGMENT_SHADER, "precision mediump float;varying vec2 u;uniform sampler2D s;uniform vec2 k;void main(){vec4 c=texture2D(s,u);gl_FragColor=vec4(c.rgb*k.x,c.a)*k.y;}"],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    const at = n => gl.getUniformLocation(prog, n), uR = at("r"), uV = at("v"), uK = at("k");
    const aP = gl.getAttribLocation(prog, "p"), aT = gl.getAttribLocation(prog, "t");
    gl.enableVertexAttribArray(aP); gl.enableVertexAttribArray(aT);
    const bufP = gl.createBuffer(), bufT = gl.createBuffer(), bufI = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufI);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    const textures = new Map();
    const texture = img => {
      if (textures.has(img)) return textures.get(img);
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (two) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, two ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      textures.set(img, t);
      return t;
    };
    let uvs = new Float32Array(0), all = new Float32Array(0);
    return {
      live: true,
      warm: texture,
      draw(list, view) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        let points = 0;
        for (const d of list) points += (d.cols + 1) * (d.rows + 1);
        if (all.length < points * 2) { all = new Float32Array(points * 2); uvs = new Float32Array(points * 2); }
        const index = [];
        let o = 0;
        for (const d of list) {
          const first = o / 2;
          d.from = index.length;
          for (let r = 0; r <= d.rows; r++) for (let c = 0; c <= d.cols; c++) {
            const i = (r * (d.cols + 1) + c) * 2;
            all[o] = d.pts[i]; all[o + 1] = d.pts[i + 1];
            uvs[o] = d.uv[0] + d.uv[2] * c / d.cols; uvs[o + 1] = d.uv[1] + d.uv[3] * r / d.rows;
            o += 2;
            if (r < d.rows && c < d.cols) {
              const n = first + r * (d.cols + 1) + c, m = n + d.cols + 1;
              index.push(n, n + 1, m, n + 1, m + 1, m);
            }
          }
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, bufP); gl.bufferData(gl.ARRAY_BUFFER, all.subarray(0, o), gl.DYNAMIC_DRAW); gl.vertexAttribPointer(aP, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, bufT); gl.bufferData(gl.ARRAY_BUFFER, uvs.subarray(0, o), gl.DYNAMIC_DRAW); gl.vertexAttribPointer(aT, 2, gl.FLOAT, false, 0, 0);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.DYNAMIC_DRAW);
        gl.uniform2f(uR, canvas.width, canvas.height);
        gl.uniform4f(uV, view.x, view.y, view.s, 0);
        for (const d of list) {
          if (d.alpha <= 0) continue;
          gl.bindTexture(gl.TEXTURE_2D, texture(d.img));
          gl.uniform2f(uK, d.shade, d.alpha);
          gl.drawElements(gl.TRIANGLES, d.cols * d.rows * 6, gl.UNSIGNED_SHORT, d.from * 2);
        }
      },
    };
  }

  // For the rare browser without WebGL: the same grid drawn triangle by triangle, as a still picture.
  function flatPainter() {
    const g = canvas.getContext("2d");
    return {
      live: false,
      warm() {},
      draw(list, view) {
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height);
        for (const d of list) {
          const iw = d.img.naturalWidth, ih = d.img.naturalHeight, w = d.cols + 1;
          const P = n => [d.pts[n * 2] * view.s + view.x, d.pts[n * 2 + 1] * view.s + view.y, (d.uv[0] + d.uv[2] * (n % w) / d.cols) * iw, (d.uv[1] + d.uv[3] * Math.floor(n / w) / d.rows) * ih];
          for (let r = 0; r < d.rows; r++) for (let c = 0; c < d.cols; c++) {
            const n = r * w + c;
            for (const t of [[n, n + 1, n + w], [n + 1, n + w + 1, n + w]]) {
              const [a, b, e] = t.map(P);
              const det = (b[2] - a[2]) * (e[3] - a[3]) - (e[2] - a[2]) * (b[3] - a[3]);
              const area = (b[0] - a[0]) * (e[1] - a[1]) - (e[0] - a[0]) * (b[1] - a[1]);
              if (Math.abs(det) < 1e-6 || Math.abs(area) < .05) continue;
              const m = i => [((b[i] - a[i]) * (e[3] - a[3]) - (e[i] - a[i]) * (b[3] - a[3])) / det, ((e[i] - a[i]) * (b[2] - a[2]) - (b[i] - a[i]) * (e[2] - a[2])) / det];
              const [xu, xv] = m(0), [yu, yv] = m(1), mx = (a[0] + b[0] + e[0]) / 3, my = (a[1] + b[1] + e[1]) / 3;
              g.save(); g.beginPath();
              for (const p of [a, b, e]) { const l = Math.hypot(p[0] - mx, p[1] - my) || 1; g.lineTo(p[0] + (p[0] - mx) / l * .8, p[1] + (p[1] - my) / l * .8); }
              g.clip();
              g.globalAlpha = d.alpha;
              g.setTransform(xu, yu, xv, yv, a[0] - xu * a[2] - xv * a[3], a[1] - yu * a[2] - yv * a[3]);
              g.drawImage(d.img, 0, 0); g.restore();
            }
          }
        }
      },
    };
  }

  // ---- The scene ----

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const part = (t, from, length) => clamp((t - from) / length, 0, 1);
  const out3 = t => 1 - (1 - t) ** 3;
  const over = (t, k) => 1 + (k + 1) * (t - 1) ** 3 + k * (t - 1) ** 2;
  const mix = (a, b, t) => a + (b - a) * t;

  // Opening scenes: 0 petals, 1 hearts, 2 butterflies, 3 snow, 4 stars. Kinds from 10 up are places on bits.webp.
  const SIZE = [9, 10, 9, 7, 6], FALL = [112, 96, 112, 58, 46], HEARTS = [10, 11], SNOW = 14, STAR = 15;

  class Scene {
    constructor(bouquet) {
      this.b = bouquet; this.wrap = WRAPS[bouquet.wrap]; this.bow = bouquet.wrap === 1 ? null : RIBBONS[bouquet.ribbon];
      this.images = {}; this.small = {}; this.petals = []; this.t0 = 0; this.raf = 0; this.touch = null; this.wake = 0;
      const n = bouquet.stems.length;
      this.stems = bouquet.stems.map((s, i) => ({
        s, i, lean: leanOf(s.x, s.y), reach: Math.hypot(s.x - SPACE.tieX, s.y - SPACE.tieY),
        start: 420 + 900 * i / Math.max(n, 6), phase: (i * 2.399) % 6.283, dx: 0, dy: 0, vx: 0, vy: 0,
        pts: new Float32Array((COLS + 1) * (ROWS + 1) * 2), shade: shadeOf(i, n),
      }));
      this.fanEnd = 420 + 900 * Math.max(n - 1, 0) / Math.max(n, 6) + 950;
      this.tieAt = this.fanEnd - 430;
      this.noteAt = this.fanEnd - 80;
      this.top = Math.min(200, ...bouquet.stems.map(s => {
        const f = FLOWERS[s.flower], a = leanOf(s.x, s.y) + s.turn * Math.PI / 180;
        return s.y - Math.hypot(f.rx * s.size * Math.sin(a), f.ry * s.size * Math.cos(a));
      }));
      this.painter = glPainter() || flatPainter();
      canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); cancelAnimationFrame(this.raf); });
      canvas.addEventListener("webglcontextrestored", () => { this.painter = glPainter() || flatPainter(); this.kick(); });
    }

    // The picture of a part: the sharp one once it is here, a small one until then.
    source(key) { return { img: this.images[key] || this.small[key], uv: [0, 0, 1, 1] }; }

    // Only the pictures this bouquet needs. The small ones open the show, the sharp ones follow.
    async load() {
      const keys = [...new Set(this.b.stems.map(s => FLOWERS[s.flower].key)), `${this.wrap.key}_back`, `${this.wrap.key}_front`];
      const get = (k, small) => picture(`art/${small ? "s/" : ""}${k}.webp`).then(img => {
        (small ? this.small : this.images)[k] = img; this.painter.warm(img); this.kick();
      });
      const loose = this.b.scene > 0 && this.b.scene < 5 ? ["petals", "bits"] : ["petals"];
      const bow = this.bow ? get(this.bow.key) : null;
      await Promise.all([bow, ...keys.map(k => get(k, true).catch(() => get(k)))]);
      this.sharp = Promise.all([...keys, ...loose].map(k => get(k).catch(() => {})));
    }

    layout() {
      const vw = document.documentElement.clientWidth, vh = window.innerHeight;
      const head = document.querySelector("#gift header").offsetHeight + 22;
      const foot = $("card").offsetHeight + (PREVIEW ? 24 : 36 + $("back").offsetHeight - $("again").offsetHeight);
      const tall = this.wrap.rect[1] + this.wrap.rect[3] - this.top;
      const wide = (Math.min(vw, 560) - 24) / SPACE.w;
      const s = clamp((vh - head - foot - 22) / tall, Math.min(wide, 236 / tall), Math.min(wide, 1.3));
      const stage = $("stage");
      stage.style.height = `${Math.round(tall * s + 22)}px`;
      const top = stage.getBoundingClientRect().top + window.scrollY, h = Math.min(top + tall * s + 150, Math.max(document.body.scrollHeight, vh));
      const dpr = Math.min(window.devicePixelRatio || 1, vw > 900 ? 2 : 3);
      canvas.style.height = `${h}px`;
      canvas.width = Math.round(vw * dpr); canvas.height = Math.round(h * dpr);
      this.css = { s, x: vw / 2 - 201 * s, y: top + 12 - this.top * s, vw, vh, h };
      this.view = { s: s * dpr, x: this.css.x * dpr, y: this.css.y * dpr };
      window.sceneView = this.css;
    }

    // Grid for a plain rectangle: cinched towards the ribbon while the paper is loose.
    sheet(key, loose, dy, grow, alpha) {
      const [x, y, w, h] = this.wrap.rect, pts = new Float32Array(3 * 9 * 2), mid = x + w / 2;
      for (let r = 0, o = 0; r <= 8; r++) for (let c = 0; c <= 2; c++) {
        const v = r / 8, flare = 1 + loose * (1 - v) * (1 - v);
        pts[o++] = mid + (c / 2 - .5) * w * grow * flare;
        pts[o++] = y + h - (1 - v) * h * grow * (1 - loose * .12) + dy;
      }
      return { ...this.source(key), cols: 2, rows: 8, pts, shade: 1, alpha };
    }

    ribbon(size, dy, alpha) {
      const [x, y, w, h] = this.bow.rect, pts = [], cx = SPACE.tieX, cy = SPACE.tieY;
      for (const v of [0, 1]) for (const u of [0, 1]) pts.push(cx + (x + u * w - cx) * size, cy + (y + v * h - cy) * (.6 + .4 * size) + dy);
      return { ...this.source(this.bow.key), cols: 1, rows: 1, pts, shade: 1, alpha };
    }

    addPetals(count, x, y, kinds, burst) {
      for (let i = 0; i < count && this.petals.length < 60; i++) {
        const a = Math.random() * 6.283, v = burst ? 40 + Math.random() * 90 : 0;
        this.petals.push({
          kind: kinds[Math.floor(Math.random() * kinds.length)],
          x: x + (burst ? 0 : (Math.random() - .5) * 460), y: y - (burst ? 0 : Math.random() * 260),
          vx: Math.cos(a) * v, vy: burst ? Math.sin(a) * v - 70 : 90, size: SIZE[this.b.scene] * (1 + Math.random()),
          spin: Math.random() * 6.283, rate: (Math.random() - .5) * 3.4, flip: Math.random() * 6.283, flap: 2.2 + Math.random() * 2.6, age: 0,
          depth: .75 + Math.random() * .5,
        });
      }
    }

    movePetals(dt) {
      const floor = (this.css.h - this.css.y) / this.css.s;
      for (const p of this.petals) {
        p.age += dt; p.flip += p.flap * dt; p.spin += p.rate * dt;
        p.vx += (Math.sin(p.age * 1.7 + p.flap * 5) * 26 - p.vx) * 1.6 * dt;
        p.vy += (FALL[this.b.scene] * p.depth + 24 * Math.cos(p.flip * 2) - p.vy) * 1.8 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.alpha = (p.kind === STAR ? .55 + .45 * Math.sin(p.age * 3 + p.flap * 9) : 1) * Math.min(1, p.age * 5) * clamp((floor - p.y) / 60, 0, 1);
      }
      this.petals = this.petals.filter(p => p.y < floor);
    }

    list(t, still) {
      const items = [], b = this.b;
      const rise = still ? 1 : over(part(t, 0, 620), 1.1), seen = still ? 1 : part(t, 0, 160);
      const settle = still ? 1 : part(t, this.tieAt, 520);
      const loose = still ? 0 : .16 * (1 - over(settle, 2.2)), hop = still ? 0 : Math.sin(settle * Math.PI) * -5;
      const dy = (1 - rise) * 46 + hop, grow = mix(.82, 1, rise);
      items.push(this.sheet(`${this.wrap.key}_back`, loose, dy, grow, seen));
      const air = still ? 0 : part(t, this.fanEnd - 300, 900) * clamp((this.wake + 45000 - t) / 4000, 0, 1);
      for (const e of this.stems) {
        const s = e.s, g = still ? 1 : part(t, e.start, 950);
        if (g <= 0) continue;
        const open = over(g, 1.25), wide = out3(part(g, .12, .88)), fan = out3(part(g, .1, .9));
        const wind = Math.sin(t / 1500 + e.phase) * .011 * air + Math.sin(t / 2350 + s.x / 70) * .012 * air;
        const lean = e.lean * mix(.12, 1, fan) + wind, reach = mix(34, e.reach, open);
        const now = {
          flower: s.flower, flip: s.flip, size: s.size * mix(.26, 1, out3(part(g, 0, .9))),
          x: SPACE.tieX + Math.sin(lean) * reach + e.dx, y: SPACE.tieY - Math.cos(lean) * reach + e.dy + hop,
          turn: s.turn + (1 - fan) * (e.i % 2 ? 34 : -34) + Math.sin(t / 1250 + e.phase * 2) * 1.5 * air + e.dx * .5,
        };
        meshOf(now, e.pts, 0, mix(.5, 1, wide));
        items.push({ ...this.source(FLOWERS[s.flower].key), cols: COLS, rows: ROWS, pts: e.pts, shade: e.shade, alpha: Math.min(1, g * 25) });
      }
      items.push(this.sheet(`${this.wrap.key}_front`, loose, dy, grow, seen));
      const tied = still ? 1 : part(t, this.tieAt + 60, 460);
      if (this.bow && tied > 0) items.push(this.ribbon(mix(.45, 1, over(tied, 2)), hop, Math.min(1, tied * 6)));
      for (const f of this.flyers) items.push(...this.butterfly(f, t, still));
      if (!still) for (const p of this.petals) {
        const img = p.kind < 10 ? this.images.petals : this.images.bits;
        if (!img) continue;
        const c = Math.cos(p.spin), n = Math.sin(p.spin), w = p.size * p.depth, h = w * (p.kind >= SNOW ? 1 : mix(.28, 1, Math.abs(Math.cos(p.flip)))), pts = [];
        for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) pts.push(p.x + (u * w * c - v * h * n), p.y + (u * w * n + v * h * c));
        items.push({ img, uv: [p.kind % 10 / 6, 0, 1 / 6, 1], cols: 1, rows: 1, pts, shade: .9 + .1 * Math.cos(p.flip), alpha: p.alpha });
      }
      return items;
    }

    // Butterflies come in from the side, settle on a flower and fold their wings slowly. A touch sends them round again.
    makeFlyers() {
      this.flyers = [];
      if (this.b.scene !== 2) return;
      const seats = this.b.stems.filter(isBloom).sort((a, b) => a.y - b.y || a.x - b.x);
      const chosen = [seats[0], seats[Math.floor(seats.length * .45)], seats[seats.length - 1]].filter((s, i, all) => s && all.indexOf(s) === i);
      chosen.forEach((s, i) => this.flyers.push({ s, i, from: this.fanEnd - 700 + i * 650, side: i % 2 ? 1 : -1, turn: (i % 2 ? .5 : -.45) + i * .1, size: 30 - i * 3 }));
    }

    butterfly(f, t, still) {
      if (!this.images.bits) return [];
      const g = still ? 1 : part(t, f.from, 3400);
      if (g <= 0) return [];
      const away = 1 - (1 - (1 - g) ** 2) ** 1.5, e = this.stems.find(e => e.s === f.s);
      const x = f.s.x + e.dx + f.side * away * 260 + Math.sin(g * 11 + f.i) * 46 * away, y = f.s.y + e.dy - f.s.size * .04 - Math.sin(g * Math.PI) * 74 + Math.cos(g * 13) * 26 * away;
      const beat = g < 1 ? Math.abs(Math.cos(t / 62 + f.i)) : still ? .92 : .5 + .5 * Math.abs(Math.cos(t / 900 + f.i));
      const a = f.turn + Math.sin(g * 9) * .5 * away, c = Math.cos(a), n = Math.sin(a), w = f.size * mix(.25, 1, beat), h = f.size, pts = [];
      for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) pts.push(x + u * w * c - v * h * n, y + u * w * n + v * h * c);
      return [{ img: this.images.bits, uv: [(2 + f.i % 2) / 6, 0, 1 / 6, 1], cols: 1, rows: 1, pts, shade: 1, alpha: Math.min(1, g * 12) }];
    }

    // What falls through the picture: at the start, and for snow and stars as long as the scene is awake.
    fall(t, dt, kinds) {
      const up = -this.css.y / this.css.s - 8, scene = this.b.scene;
      if (!this.rained && t > 500) {
        this.rained = true;
        if (scene === 1) this.addPetals(15, 200, up, HEARTS, false);
        else if (scene === 3) this.addPetals(26, 200, up, [SNOW], false);
        else if (scene === 4) this.addPetals(20, 200, up, [STAR], false);
        else if (scene !== 2) this.addPetals(16, 200, up, kinds, false);
      }
      if (!this.burst && t > this.tieAt + 200) {
        this.burst = true;
        for (const e of this.stems) if (isBloom(e.s) && e.s.y < 150 && scene !== 2 && scene !== 3) this.addPetals(1, e.s.x, e.s.y - 30, scene === 1 ? HEARTS : scene === 4 ? [STAR] : [petalOf(e.s)], true);
      }
      if ((scene === 3 || scene === 4) && t > 2500 && t < this.wake + 38000 && Math.random() < dt * (scene === 3 ? 5 : 3)) this.addPetals(1, 200, up + 130, [scene === 3 ? SNOW : STAR], false);
    }

    spring(dt) {
      for (const e of this.stems) {
        let tx = 0, ty = 0;
        if (this.touch) {
          const dx = e.s.x - this.touch.x, dy = e.s.y - this.touch.y, d = Math.hypot(dx, dy) || 1, f = clamp(1 - d / 105, 0, 1);
          tx = dx / d * 20 * f; ty = dy / d * 14 * f;
        }
        e.vx += ((tx - e.dx) * 95 - e.vx * 9) * dt; e.vy += ((ty - e.dy) * 95 - e.vy * 9) * dt;
        e.dx += e.vx * dt; e.dy += e.vy * dt;
      }
    }

    play() {
      cancelAnimationFrame(this.raf);
      this.t0 = 0; this.last = 0; this.wake = 0; this.petals = []; this.rained = this.burst = false; this.makeFlyers();
      const late = [$("card"), $("back")];
      this.still = calm.matches || !this.painter.live;
      if (this.still) {
        this.draw(); late.forEach(e => e.classList.add("in"));
        window.sceneDone = true;
        return;
      }
      late.forEach(e => e.classList.remove("in"));
      window.sceneDone = false;
      const kinds = [...new Set(this.b.stems.map(s => petalOf(s)))].filter((k, _, all) => k !== 5 || all.length === 1);
      const frame = now => {
        if (!this.t0) { this.t0 = now; this.last = now; }
        const t = now - this.t0, dt = Math.min((now - this.last) / 1000, .05);
        this.last = now; this.t = t;
        this.fall(t, dt, kinds);
        if (t > this.noteAt && !late[0].classList.contains("in")) late.forEach(e => e.classList.add("in"));
        if (t > this.fanEnd + 600) window.sceneDone = true;
        this.movePetals(dt); this.spring(dt);
        this.painter.draw(this.list(t, false), this.view);
        window.sceneFrames = (window.sceneFrames || 0) + 1;
        const moving = this.touch || this.petals.length || t < this.wake + 45000 || this.stems.some(e => Math.abs(e.vx) + Math.abs(e.vy) > .5);
        this.raf = moving ? requestAnimationFrame(frame) : 0;
        if (!moving) this.painter.draw(this.list(1e6, true), this.view);
      };
      this.frame = frame;
      this.raf = requestAnimationFrame(frame);
    }

    draw() { this.painter.draw(this.list(1e6, true), this.view); }

    // Something changed: redraw a still picture, or wake a scene that went to sleep.
    kick() {
      if (!this.view || !this.ready) return;
      if (this.still) this.draw();
      else if (!this.raf && this.frame) { this.wake = this.t || 0; this.last = performance.now(); this.t0 = this.last - (this.t || 0); this.raf = requestAnimationFrame(this.frame); }
    }

    point(e, tapped) {
      if (this.still || !this.css) return;
      const x = (e.pageX - this.css.x) / this.css.s, y = (e.pageY - this.css.y) / this.css.s;
      this.touch = { x, y }; this.wake = this.t || 0;
      if (tapped && this.t > this.fanEnd) {
        const near = this.stems.filter(s => Math.hypot(s.s.x - x, s.s.y - y) < s.s.size * .24).pop();
        if (near) this.addPetals(5, x, y, this.b.scene === 1 ? HEARTS : [petalOf(near.s)], true);
        const f = near && this.flyers.find(f => f.s === near.s);
        if (f && this.t > f.from + 3400) f.from = this.t - 700;
      }
      this.kick();
    }
  }

  // ---- Words. Everything from the link goes in as text, never as markup. ----

  const name = text => { const e = document.createElement("bdi"); e.textContent = text; return e; };

  function sorry(kind) {
    const words = {
      empty: ["There are no flowers here yet", "Open the full link you were sent and your bouquet will be waiting."],
      damaged: ["This link got cut short", "Part of it went missing on the way. Ask for the link again and copy all of it."],
      newer: ["This bouquet is still on its way", "It has something this page does not know yet. Close the page and open the link again in a little while."],
      pictures: ["The flowers did not load", "Check your connection, then open the link again."],
    }[kind];
    $("sorry-title").textContent = words[0]; $("sorry-text").textContent = words[1];
    $("sorry").hidden = false; $("gift").hidden = true; canvas.hidden = true;
  }

  async function open() {
    const read = readBouquet(location.hash);
    if (read.error) return sorry(read.error);
    const b = read.bouquet, to = b.to.trim(), from = b.from.trim();
    $("hello").replaceChildren(...(to ? [name(to), ", this is for you."] : ["This is for you."]));
    $("sender").replaceChildren(...(from ? ["A bouquet from ", name(from)] : ["Someone made you a bouquet"]));
    $("note").textContent = b.text.trim();
    const signed = [];
    if (to) signed.push("To ", name(to));
    // A note that already ends in "Love, Tom" is not signed twice.
    if (from && !b.text.trim().endsWith(", " + from)) signed.push(...(to ? ["\u00a0 · \u00a0"] : []), "From ", name(from));
    $("signed").replaceChildren(...signed);
    $("signed").hidden = !signed.length;
    $("card").className = b.look;
    $("card").hidden = !b.text.trim();
    $("card").classList.add("late"); $("back").classList.add("late");
    $("gift").hidden = false;
    gift = new Scene(b);
    window.scene = gift;
    gift.layout();
    try { await gift.load(); } catch (e) { return sorry("pictures"); }
    gift.ready = true;
    gift.layout();
    gift.play();
    if (document.fonts) document.fonts.ready.then(() => { gift.layout(); if (gift.still) gift.draw(); });
  }

  // The app is for Android. Everyone else still gets something to do.
  function reply() {
    const button = $("reply"), line = $("other");
    if (/Android/i.test(navigator.userAgent)) return;
    const phone = /iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1;
    line.hidden = false;
    line.textContent = "Bouquets are made in an app for Android phones.";
    if (phone && navigator.share) {
      line.textContent += " A few words back will mean just as much.";
      $("reply-text").textContent = "Say thank you";
      button.removeAttribute("href"); button.setAttribute("role", "button"); button.tabIndex = 0;
      const send = () => navigator.share({ text: "Thank you for the flowers! They made my day." }).catch(() => {});
      button.addEventListener("click", send);
      button.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); send(); } });
    } else if (phone) button.hidden = true;
    else $("reply-text").textContent = "See the app on Google Play";
  }
  reply();
  if (PREVIEW) document.documentElement.classList.add("preview");
  $("again").addEventListener("click", () => { window.scrollTo({ top: 0, behavior: calm.matches ? "auto" : "smooth" }); if (gift) gift.play(); });
  addEventListener("hashchange", () => location.reload());
  // A web view or a tab in the background can start with a size of zero or a wrong one. Address bars that slide away do not count.
  const fit = () => {
    if (!gift || !gift.css) return;
    const c = gift.css;
    if (document.documentElement.clientWidth === c.vw && Math.abs(window.innerHeight - c.vh) < 130) return;
    gift.layout(); gift.kick();
  };
  addEventListener("resize", fit);
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(fit).observe(document.documentElement);
  const stage = $("stage");
  stage.addEventListener("pointerdown", e => gift && gift.point(e, true));
  stage.addEventListener("pointermove", e => gift && gift.point(e, false));
  for (const n of ["pointerup", "pointercancel", "pointerleave"]) stage.addEventListener(n, () => { if (gift) gift.touch = null; });
  open();
})();
