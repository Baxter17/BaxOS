// Szenen-Vorlagen. BaxOS setzt window.PLAN (Drehbuch + Zeitplan + Dateipfade) und ruft dann window.__init().
// Danach ist window.render(t) eine reine Funktion der Zeit (darf auf nachgeladene Clip-Bilder warten).
// Look nach Thomas' Referenzen: Text baut sich Wort für Wort auf (TikTok-Referenz), Handy kippt in 3D vor
// blauen Ringen (Claude-Referenz), Strichzeichnungen als Motiv, harte Schnitte mit Whip.
(() => {
  const { $, $$, clamp, lerp, prog, eOut, eInOut, shot, rise, slam, de } = K;
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html !== undefined) n.innerHTML = html; return n; };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const words = (s) => String(s ?? '').split(' ').filter(Boolean).map((w) => `<span class="w">${esc(w)}</span>`).join(' ');
  const POINTER = '<svg viewBox="0 0 24 24" fill="#fff" stroke="#0b0b10" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 14a8 8 0 0 1-8 8"/><path d="M18 11v-1a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/><path d="M14 10V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1"/><path d="M10 9.5V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v10"/><path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg>';
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="#30D158" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';

  // Wortaufbau: jedes Wort kommt grau und leicht versetzt, wird dann weiß. Gibt das Ende des Aufbaus zurück.
  let STEP = 1;
  const build = (root, l, start = 0.05, step = 0.13) => {
    step *= STEP;
    const ws = $$('.w', root);
    ws.forEach((w, i) => {
      const a = start + i * step;
      const k = eOut(prog(l, a, a + 0.22));
      const white = prog(l, a + 0.12, a + 0.4);
      w.style.opacity = clamp(k * 1.6).toFixed(3);
      w.style.transform = `translateY(${((1 - k) * 26).toFixed(1)}px)`;
      const g = Math.round(lerp(120, 255, white));
      w.style.color = `rgb(${g},${g},${g})`;
    });
    return start + ws.length * step + 0.3;
  };

  // Blaue Ringe, die vom Motiv nach außen laufen (Claude-Referenz).
  const ringsEl = (cy) => {
    const r = el('div', 'rings');
    r.style.top = cy + 'px';
    for (let i = 0; i < 5; i++) r.appendChild(el('i'));
    return r;
  };
  const rings = (r, l) => $$('i', r).forEach((c, i) => {
    const p = ((l / 2.6) + i / 5) % 1;
    c.style.transform = `translate(-50%, -50%) scale(${lerp(0.25, 1.6, p).toFixed(4)})`;
    c.style.opacity = (Math.sin(p * Math.PI) * 0.55).toFixed(3);
  });

  // Finishing über das ganze Video (stil.finish), wie das Compositing eines Studios: Farblook, Überstrahlung,
  // Lichtschein, Staub, Vignette. Reine Funktion der Zeit (fester Zufall), damit jedes Bild gleich bleibt.
  const finishing = (F, W, H) => {
    document.body.classList.add('finish');
    const S = Math.min(W, H) / 1080;
    const look = $('#f-look'), leak = $('#f-leak'), staub = $('#f-staub'), vig = $('#f-vig');
    const ton = { kuehl: '61,123,217', warm: '217,138,61' }[F.look];
    if (ton) { look.style.background = `rgb(${ton})`; look.style.opacity = '0.15'; } else look.style.display = 'none';
    if (F.ueberstrahlung > 0) {
      // SVG-Filter auf den Szenen (nicht auf Untertiteln und Finishing-Ebenen): Lichter ab etwa 75 % Helligkeit leuchten.
      $('#f-bloom-nah').setAttribute('stdDeviation', String(Math.round(18 * S)));
      $('#f-bloom-weit').setAttribute('stdDeviation', String(Math.round(90 * S)));
      $$('.f-bloom-k').forEach((f) => f.setAttribute('slope', (1.6 * F.ueberstrahlung).toFixed(3)));
      // Der Filterbereich richtet sich nach dem Kasten: #shots bekommt die Größe der Bühne (sonst 0 × 0).
      const sh = $('#shots');
      sh.style.position = 'absolute';
      sh.style.inset = '0';
      sh.style.filter = 'url(#f-bloom)';
    }
    if (F.vignette > 0) vig.style.background = `radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 52%, rgba(0,0,0,${(0.7 * F.vignette).toFixed(3)}) 100%)`;
    else vig.style.display = 'none';
    if (!(F.lichtschein > 0)) leak.style.display = 'none';
    // Staub: weiche Lichtpunkte in verschiedenen Tiefen (hinten klein und langsam, vorne groß, unscharf, schneller).
    let a = 0x9e3779b9;
    const rnd = () => { a = (a + 0x6D2B79F5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
    const punkte = [];
    const n = Math.round(46 * (F.staub || 0));
    for (let i = 0; i < n; i++) {
      const tief = rnd();
      const d = Math.max(2, Math.round((2 + tief * tief * 34) * S));
      const e = el('i');
      e.style.width = e.style.height = d + 'px';
      if (tief > 0.75) e.style.filter = `blur(${Math.round(tief * 6 * S)}px)`;
      staub.appendChild(e);
      punkte.push({ e, d, x: rnd() * W, y: rnd() * H, v: (12 + tief * 60) * S, op: 0.15 + rnd() * 0.5 * (1 - tief * 0.5), f: 0.3 + rnd() * 0.9, ph: rnd() * 6.283, dx: (10 + rnd() * 30) * S });
    }
    if (!n) staub.style.display = 'none';
    const lf = F.look === 'warm' ? '255,196,140' : F.look === 'kuehl' ? '150,200,255' : '255,248,240';
    return (t) => {
      if (F.lichtschein > 0) {
        const x1 = 18 + 14 * Math.sin(t * 0.31), y1 = 8 + 10 * Math.cos(t * 0.23), x2 = 84 + 10 * Math.cos(t * 0.27), y2 = 78 + 8 * Math.sin(t * 0.19);
        const puls = 0.6 + 0.4 * Math.sin(t * 0.55 + 1.3) ** 2, L = F.lichtschein;
        leak.style.background = `radial-gradient(60% 42% at ${x1.toFixed(2)}% ${y1.toFixed(2)}%, rgba(255,255,255,${(0.55 * L * puls).toFixed(3)}), rgba(${lf},${(0.25 * L * puls).toFixed(3)}) 45%, rgba(${lf},0) 75%), radial-gradient(45% 35% at ${x2.toFixed(2)}% ${y2.toFixed(2)}%, rgba(${lf},${(0.35 * L).toFixed(3)}), rgba(${lf},0) 70%)`;
      }
      for (const q of punkte) {
        const span = H + q.d * 2;
        const y = (((q.y - t * q.v) % span) + span) % span - q.d;
        const x = q.x + Math.sin(t * q.f + q.ph) * q.dx;
        q.e.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        q.e.style.opacity = (q.op * (0.55 + 0.45 * Math.sin(t * q.f * 2.1 + q.ph))).toFixed(3);
      }
    };
  };

  // GSAP-Plugins (resources/video/gsap): einmal anmelden. SplitText meldet sich beim ersten Teilen selbst an.
  const G = window.gsap;
  if (G) G.registerPlugin(...[window.SplitText, window.DrawSVGPlugin, window.MorphSVGPlugin, window.MotionPathPlugin, window.CustomEase, window.EasePack && window.EasePack.SlowMo].filter(Boolean));
  // TEMPO-KURVEN: benannte Kurven gegen das „alles gleich schnell“. In GSAP als ease: 'rampe', sonst api.kurve('rampe')(k).
  // rampe: langsam los, in der Mitte sehr schnell, weich landen (Speed-Ramp). anlauf: erst ein Stück zurück, dann los
  // (Antizipation). akzent: schießt etwa 10 % über und setzt sich. einrasten: über, kurz zurück, fest (straffe Feder).
  // stopp: explodiert los und steht hart, ohne Überschwingen.
  const KURVEN = {
    rampe: '.8,0,.2,1',
    anlauf: 'M0,0 C0.15,0 0.25,-0.1 0.35,-0.1 0.5,-0.1 0.55,1 1,1',
    akzent: 'M0,0 C0.12,0.6 0.2,1.12 0.42,1.1 0.6,1.08 0.7,1 1,1',
    einrasten: 'M0,0 C0.1,0.7 0.18,1.15 0.32,1.12 0.45,1.09 0.5,0.97 0.62,0.98 0.75,0.99 0.85,1 1,1',
    stopp: '.05,.9,.1,1'
  };
  if (G && window.CustomEase) for (const [n, k] of Object.entries(KURVEN)) window.CustomEase.create(n, k);
  // Text in Zeilen, Wörter, Buchstaben teilen (SplitText). Ohne autoSplit, damit nichts nachträglich neu teilt.
  const teilen = (n, o = {}) => {
    if (!window.SplitText) throw new Error('SplitText fehlt (resources/video/gsap).');
    if (!n || (n.length === 0 && typeof n !== 'string')) throw new Error('api.teilen: Element fehlt.');
    const opt = { type: o.type || o.art || 'words,chars', aria: 'none' };
    const maske = o.mask || o.maske;
    if (maske) {
      if (!['lines', 'words', 'chars'].includes(maske)) throw new Error("api.teilen: mask ist 'lines', 'words' oder 'chars'.");
      opt.mask = maske;
    }
    for (const k of ['linesClass', 'wordsClass', 'charsClass', 'tag', 'smartWrap', 'ignore']) if (o[k] !== undefined) opt[k] = o[k];
    return window.SplitText.create(n, opt);
  };
  window.__init = async () => {
    const P = window.PLAN;
    // Stil aus dem Video-Editor. Ohne Angabe alles wie bisher.
    const ST = P.stil || {};
    if (ST.ringe === false) document.body.classList.add('no-rings');
    if (ST.leuchten === false) document.body.classList.add('no-glow');
    if (ST.koernung === false) document.body.classList.add('no-grain');
    if (ST.motion === 'dynamisch') { K.tempo(0.7); STEP = 0.75; }
    const FLAT = ST.darstellung === 'flach', FULL = ST.darstellung === 'vollbild';
    // Seitenverhältnis jeder Karte vorab, damit der Rahmen passt.
    await Promise.all(P.assets.map(async (a) => {
      if (!a) return;
      const im = new Image(); im.src = a.src || (a.frames || [])[0] || '';
      try { await im.decode(); a.ratio = im.naturalWidth / im.naturalHeight; } catch { /* bleibt 9:16 */ }
    }));
    const H = P.h, TALL = H > 1500;
    const fin = ST.finish ? finishing(ST.finish, P.w, H) : null;
    // Filmkorn lebt: jedes Bild ein anderer Ausschnitt des Rauschens (fester Versatz je Bildnummer).
    const grain = $('#grain');
    const TOP = TALL ? 230 : 100;            // Text oben (Paid-Safe-Area im 9:16)
    const SUBY = TALL ? 1400 : 1130;         // Untertitel, nur mit Erzähler
    const stage = $('#stage'), root = $('#shots'), subs = $('#subs');
    stage.style.height = H + 'px';
    subs.style.top = SUBY + 'px';
    const loads = [];
    const img = (src) => { const im = new Image(); im.src = src; loads.push(im.decode().catch(() => undefined)); return im; };

    // Text oben: Versalien, mittig, baut sich Wort für Wort auf.
    const headEl = (text, sub) => {
      if (!text) return null;
      const c = el('div', 'head');
      c.style.top = TOP + 'px';
      c.innerHTML = `<div class="hl">${words(text)}</div>${sub ? `<div class="hs">${words(sub)}</div>` : ''}`;
      return c;
    };
    const motifTop = (head) => (head ? TOP + (TALL ? 330 : 250) : (TALL ? 300 : 140));

    // 3D: WebGL malt in eine Leinwand außerhalb des DOM, das Bild wird je Frame in eine sichtbare 2D-Fläche
    // kopiert. So kommt es auch ohne Grafikkarte (Software-WebGL) sicher im abgefilmten Bild an.
    // Höchstens 8 3D-Flächen je Video (Chromium hält nur gut ein Dutzend WebGL-Kontexte), nur beim Aufbau.
    let dreiN = 0, aufbauFertig = false, kontextWeg = false;
    const drei = (host, opt = {}) => {
      const T = window.THREE;
      if (aufbauFertig) throw new Error('api.drei nur beim Aufbau aufrufen, nicht in der Bild-Funktion.');
      if (++dreiN > 8) throw new Error('Höchstens 8 3D-Flächen (api.drei oder modell-Szenen) pro Video.');
      if (!T) throw new Error('3D ist in dieser Vorlage nicht verfügbar.');
      const w = opt.w || 1080, h = opt.h || H;
      const gl = document.createElement('canvas'); gl.width = w; gl.height = h;
      const out = el('canvas', 'drei'); out.width = w; out.height = h;
      if (opt.left !== undefined) out.style.left = opt.left + 'px';
      if (opt.top !== undefined) out.style.top = opt.top + 'px';
      host.appendChild(out);
      let r;
      try { r = new T.WebGLRenderer({ canvas: gl, antialias: true, alpha: true, preserveDrawingBuffer: true }); }
      catch (e) { throw new Error('3D braucht WebGL, das auf diesem Rechner gerade nicht verfügbar ist (Grafiktreiber?).'); }
      r.setPixelRatio(1); r.setSize(w, h, false);
      r.outputColorSpace = T.SRGBColorSpace; r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = opt.belichtung || 1;
      const scene = new T.Scene();
      scene.environment = new T.PMREMGenerator(r).fromScene(new T.RoomEnvironment(), 0.04).texture;
      const camera = new T.PerspectiveCamera(opt.fov || 30, w / h, 0.01, 500);
      camera.position.set(0, 0, 6);
      gl.addEventListener('webglcontextlost', () => { kontextWeg = true; });
      const c2 = out.getContext('2d');
      return { THREE: T, renderer: r, scene, camera, canvas: out, render() {
        if (kontextWeg) throw new Error('Die 3D-Fläche hat ihren WebGL-Kontext verloren (zu viele 3D-Flächen oder Grafiktreiber).'); r.render(scene, camera); c2.clearRect(0, 0, w, h); c2.drawImage(gl, 0, 0); } };
    };
    // GLB aus dem Plan (Base64) laden. Antwort wie GLTFLoader: { scene, animations, … }.
    const modell = (asset, id) => {
      const url = asset && asset.glbs && asset.glbs[id];
      if (!url) return Promise.reject(new Error(`3D-Modell ${id} ist in dieser Szene nicht angegeben (modelle bzw. karte).`));
      return fetch(url)
        .then((r) => { if (!r.ok) throw new Error('nicht ladbar'); return r.arrayBuffer(); })
        .then((bin) => new Promise((res, rej) => new window.THREE.GLTFLoader().parse(bin, '', res, (e) => rej(e))))
        .catch((e) => { throw new Error(`3D-Modell ${id}: ${(e && e.message) || e}`); });
    };
    // Zufall mit festem Startwert (gleiches Bild bei gleicher Zeit).
    const zufall = (seed = 1) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
    // Bewegungsunschärfe für GSAP-Ziele: setzt tl auf l - 1/60 und l, misst x/y/scale und verwischt per SVG-Filter
    // in Bewegungsrichtung (wie ein Kameraverschluss). Rückgabe (l) => {} setzt die Zeitleiste auf l.
    const SVGNS = 'http://www.w3.org/2000/svg';
    let mbN = 0;
    const bewegt = (host, si, tl, ziele, staerke) => {
      const G = window.gsap;
      const list = (typeof ziele === 'string' ? $$(ziele, host) : Array.isArray(ziele) ? ziele : [ziele]).filter(Boolean);
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute';
      host.appendChild(svg);
      const fx = list.map((n) => {
        const id = `mb-${si}-${mbN++}`;
        const f = document.createElementNS(SVGNS, 'filter');
        f.setAttribute('id', id); f.setAttribute('x', '-60%'); f.setAttribute('y', '-60%'); f.setAttribute('width', '220%'); f.setAttribute('height', '220%');
        f.setAttribute('color-interpolation-filters', 'sRGB');
        const g = document.createElementNS(SVGNS, 'feGaussianBlur');
        g.setAttribute('stdDeviation', '0 0');
        f.appendChild(g); svg.appendChild(f);
        return { n, id, g, on: false };
      });
      const zahl = (v, d) => { const x = Number(v); return Number.isFinite(x) ? x : d; };
      const read = () => list.map((n) => [zahl(G.getProperty(n, 'x'), 0), zahl(G.getProperty(n, 'y'), 0), zahl(G.getProperty(n, 'scale'), 1), zahl(G.getProperty(n, 'rotation'), 0)]);
      // Nie genau 0: ein set() bei 0 greift erst, wenn die Zeitleiste über 0 hinaus gesetzt wird.
      return (l) => {
        tl.seek(Math.max(1e-4, l - 1 / 60), false);
        const a = read();
        tl.seek(Math.max(1e-4, l), false);
        const b = read();
        fx.forEach((m, k) => {
          const w = m.n.offsetWidth || 200, h = m.n.offsetHeight || 200;
          const ds = Math.abs(b[k][2] - a[k][2]), dr = Math.abs(b[k][3] - a[k][3]) * Math.PI / 180;
          const sx = Math.min(70, (Math.abs(b[k][0] - a[k][0]) + ds * w * 0.5 + dr * w * 0.3) * staerke);
          const sy = Math.min(70, (Math.abs(b[k][1] - a[k][1]) + ds * h * 0.5 + dr * h * 0.3) * staerke);
          const on = sx + sy > 0.35;
          if (on) m.g.setAttribute('stdDeviation', `${sx.toFixed(2)} ${sy.toFixed(2)}`);
          if (on !== m.on) { m.n.style.filter = on ? `url(#${m.id})` : ''; m.on = on; }
        });
      };
    };
    const zerlegen = (n, art) => {
      const t = n.textContent;
      n.innerHTML = art === 'c' ? [...t].map((c) => (c === ' ' ? ' ' : '<span class="c">' + esc(c) + '</span>')).join('') : t.split(' ').map((w) => '<span class="w">' + esc(w) + '</span>').join(' ');
      return [...n.querySelectorAll(art === 'c' ? '.c' : '.w')];
    };
    // ImmoMVP-Bausteine (resources/video/immo-kit.js, erzeugt aus resources/video/motive/_kit).
    let immoN = 0;
    const immoKit = () => {
      const K = window.IMMO_KIT;
      if (!K) throw new Error('Die ImmoMVP-Bausteine fehlen (immo-kit.js).');
      if (!document.getElementById('immo-kit-css')) { const st = document.createElement('style'); st.id = 'immo-kit-css'; st.textContent = `.immo-kit{${K.css}}`; document.head.appendChild(st); }
      return K;
    };
    const eur0 = (v) => Math.round(v).toLocaleString('de-DE') + ' €';
    const eur2 = (v) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    const kuerzel = (name) => String(name).split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
    const txt = (v, max, d) => (v === undefined || v === null ? d : String(v).slice(0, max));
    const betrag = (v, d) => { const x = Number(v); return Number.isFinite(x) && x >= 0 && x < 1e8 ? x : d; };
    // Mitteilung wie auf dem iPhone (Glas, App-Symbol, Titel, Zeit, Text) fällt von oben ins Bild und geht wieder.
    let mitteilungN = 0;
    const immoMitteilung = (K, handy, n, vorgabe) => (tl, at = 0, o = {}) => {
      if (!tl || typeof tl.seek !== 'function') throw new Error('h.mitteilung: erstes Argument ist die Zeitleiste (api.zeitleiste()).');
      const m = el('div');
      m.style.cssText = 'position:absolute;left:10px;right:10px;top:54px;z-index:45;display:flex;gap:11px;align-items:center;padding:12px 14px 12px 12px;border-radius:24px;background:linear-gradient(180deg,rgba(58,58,66,0.96),rgba(40,40,46,0.96));-webkit-backdrop-filter:blur(24px) saturate(1.5);backdrop-filter:blur(24px) saturate(1.5);box-shadow:inset 0 1px 0 rgba(255,255,255,0.12),0 14px 34px rgba(0,0,0,0.5);font-family:Inter;color:#fff;visibility:hidden';
      const logo = K.logo.replace(/\{\{id\}\}/g, 'm' + n + '_' + (++mitteilungN));
      m.innerHTML = `<span style="width:40px;height:40px;flex:none;border-radius:10px;overflow:hidden;display:block">${logo}</span><span style="flex:1;min-width:0;display:flex;flex-direction:column;gap:1px"><span style="display:flex;align-items:baseline;gap:8px"><b style="flex:1;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(txt(o.titel, 30, 'ImmoMVP'))}</b><span style="font-size:12px;color:rgba(235,235,245,0.6)">${esc(txt(o.zeit, 12, 'jetzt'))}</span></span><span style="font-size:14px;line-height:18px;color:rgba(235,235,245,0.92)">${esc(txt(o.text, 90, vorgabe))}</span></span>`;
      handy.appendChild(m);
      // Startzustand ab 0 fest (beim Zurückspulen stellt GSAP sonst den Zustand vor dem ersten Abspielen her).
      tl.set(m, { yPercent: -170, autoAlpha: 0, scale: 0.94 }, 0)
        .fromTo(m, { yPercent: -170, autoAlpha: 0, scale: 0.94 }, { yPercent: 0, autoAlpha: 1, scale: 1, duration: 0.55, ease: 'expo.out', immediateRender: false }, at);
      const bleibt = Number(o.dauer ?? 2.4);
      // Abgang frühestens nach dem Auftritt (überlappende Tweens hingen sonst von der Suchrichtung ab).
      if (bleibt > 0) tl.fromTo(m, { yPercent: 0, autoAlpha: 1 }, { yPercent: -170, autoAlpha: 0, duration: 0.35, ease: 'power3.in', immediateRender: false }, at + Math.max(0.6, bleibt));
      return m;
    };
    const immoHandy = (o, api) => {
      const K = immoKit(), n = ++immoN;
      const wrap = el('div', 'immo-kit');
      const dark = el('div', 'dark');
      dark.innerHTML = (o.ansicht === 'nebenkosten' ? K.nebenkosten : K.dashboard).replace(/\{\{id\}\}/g, 'k' + n);
      wrap.appendChild(dark);
      const q = (sel) => dark.querySelector(sel), qa = (sel) => [...dark.querySelectorAll(sel)];
      const handy = q('.handy'), spalte = q('.spalte');
      if (o.ansicht === 'nebenkosten') {
        const D = [['Lindenstraße 12', 'Appenweier · 6 Einheiten', 11207.4], ['Kastanienallee 7', 'Offenburg · 1 Einheit', 2318.9], ['Hauptstraße 38', 'Offenburg · 3 Einheiten', 9802.12], ['Mühlenweg 4', 'Achern · 2 Einheiten', 5635.3]];
        const O = (Array.isArray(o.objekte) && o.objekte.length ? o.objekte.slice(0, 4) : D.map(([name, ort, b]) => ({ name, ort, betrag: b }))).map((x) => ({ name: txt(x.name, 22, ''), ort: txt(x.ort, 26, ''), betrag: betrag(x.betrag, 0) }));
        const jahr = txt(o.jahr, 6, '2025');
        const ks = q('.spalte > .kopf span span'); if (ks) ks.textContent = 'Abrechnung ' + jahr;
        const jk = q('.leiste .taste'); if (jk && jk.firstChild) jk.firstChild.textContent = jahr;
        const fr = q('.leiste > span'); if (fr && fr.lastChild) fr.lastChild.textContent = txt(o.frist, 24, 'Frist 31.12.2026');
        qa('.nkz').forEach((r, i) => { if (i >= O.length) return void r.remove(); const t = r.querySelectorAll(':scope > span')[1].children; t[0].textContent = O[i].name; t[1].textContent = O[i].ort; r.querySelector('.num').textContent = eur2(O[i].betrag); if (i === O.length - 1) r.style.borderBottom = 'none'; });
        const kosten = betrag(o.kosten, 28963.72), vz = betrag(o.vorauszahlungen, 30300), erg = vz - kosten;
        q('.k1').textContent = eur2(kosten); q('.k2').textContent = eur2(vz);
        q('.k2-s').textContent = Math.round(betrag(o.einheiten, 12)) + ' Einheiten · ' + O.length + ' Objekte';
        q('.k3').textContent = eur2(Math.abs(erg)); q('.k3-s').textContent = erg >= 0 ? 'Guthaben Mieter' : 'Nachzahlung Mieter';
        q('.k4').textContent = '1 von ' + O.length;
        const lab = q('.ob > div'); if (lab) lab.textContent = O.length + ' OBJEKTE';
        const pille = q('.pille'); if (pille && pille.lastChild) pille.lastChild.textContent = txt(o.knopf, 26, 'Abrechnungen versenden');
        const toast = q('.toast'); if (toast && toast.lastChild) toast.lastChild.textContent = O.length + ' ' + txt(o.meldung, 26, 'Abrechnungen versendet');
        const ring = q('.ring-f'); if (ring) ring.style.strokeDashoffset = String(157.08 * (1 - 1 / O.length));
        return { el: wrap, handy, spalte, kopf: q('.spalte > .kopf'), leiste: q('.spalte > .leiste'), kennzahlen: q('.kz'), objekte: q('.ob'), zeilen: qa('.nkz'), inArbeit: qa('.c-o'), erstellt: qa('.c-g'), ring, ringUmfang: 157.08, knopf: pille, meldung: toast, tabbar: q('.tabbar'), werte: { kosten: q('.k1'), vorauszahlungen: q('.k2'), ergebnis: q('.k3'), stand: q('.k4'), standText: q('.k4-s') }, eur: eur2,
          mitteilung: immoMitteilung(K, handy, n, `Abrechnung ${jahr}: ${O.length} Objekte bereit`) };
      }
      const D = [['Jana Weber', 'Lindenstraße 12 · EG', 850], ['Tim Albers', 'Kastanienallee 7', 1120], ['Karl Meyer', 'Lindenstraße 12 · OG', 790]];
      const M = (Array.isArray(o.mieter) && o.mieter.length ? o.mieter.slice(0, 3) : D.map(([name, objekt, b]) => ({ name, objekt, betrag: b }))).map((x) => ({ name: txt(x.name, 22, ''), objekt: txt(x.objekt, 26, ''), betrag: betrag(x.betrag, 0) }));
      const kopf = q('.spalte > .kopf');
      if (kopf && kopf.firstElementChild && kopf.firstElementChild.firstElementChild) kopf.firstElementChild.firstElementChild.textContent = txt(o.datum, 28, 'Samstag, 28. November');
      const karten = [...spalte.querySelectorAll(':scope > section, :scope > div > section')];
      const om = karten[0];
      [...om.querySelectorAll('.graviert > div')].forEach((r, i) => {
        if (i >= M.length) return void r.remove();
        const z = r.children, a = z[1].children[0].children, b = z[1].children[1].children;
        z[0].textContent = kuerzel(M[i].name); a[0].textContent = M[i].name; a[1].textContent = eur0(M[i].betrag); b[0].textContent = M[i].objekt;
        if (i === M.length - 1) r.style.borderBottom = 'none';
      });
      const summe = M.reduce((t, m) => t + m.betrag, 0);
      om.querySelector('.num').textContent = eur0(summe);
      const splash = q('.splash');
      if (splash && !o.splash) splash.remove();
      const cash = karten.find((k) => k.textContent.includes('Cashflow'));
      const zeilen = [...om.querySelectorAll('.graviert > div')], betragEl = om.querySelector('.num');
      // Zahlungen: jede Zeile, die bezahlt wird, zieht ihren Betrag von der Summe ab (stimmige Zahlen). Die Summe
      // zählt nach jedem Bild aus der Zeit (die Szene ruft bild(l) selbst auf).
      const zahlungen = [], zaehlEase = window.gsap.parseEase('power3.out');
      let summeText = null;
      const bild = (l) => {
        let rest = summe;
        for (const z of zahlungen) rest -= z.betrag * zaehlEase(clamp((l - z.t) / z.dauer));
        const t = eur0(Math.max(0, rest));
        if (t !== summeText) { betragEl.textContent = t; summeText = t; }
      };
      const bezahlt = (tl, i, at = 0, o = {}) => {
        const G = window.gsap;
        if (!tl || typeof tl.seek !== 'function') throw new Error('h.bezahlt: erstes Argument ist die Zeitleiste (api.zeitleiste()).');
        const r = zeilen[i];
        if (!r) throw new Error(`h.bezahlt: Zeile ${i} gibt es nicht (0 bis ${zeilen.length - 1}).`);
        if (zahlungen.some((z) => z.i === i)) throw new Error(`h.bezahlt: Zeile ${i} ist schon bezahlt.`);
        const av = r.children[0], unten = r.children[1].children[1], punkt = unten.children[1], seit = unten.children[2];
        const haken = r.querySelector('a[aria-label="Zahlung buchen"]');
        // Haken im Kreis mit den Initialen und das Wort „Bezahlt“ am Platz von „seit …“.
        av.style.position = 'relative';
        av.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" style="position:absolute;inset:8px;overflow:visible" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" pathLength="1" style="stroke-dasharray:1;stroke-dashoffset:1"></path></svg>');
        const pfad = av.lastElementChild.firstElementChild;
        unten.style.position = 'relative';
        const wort = el('span');
        wort.textContent = txt(o.text, 20, 'Bezahlt');
        wort.style.cssText = 'position:absolute;right:0;top:0;bottom:0;display:flex;align-items:center;color:var(--green);font-weight:600;opacity:0';
        unten.appendChild(wort);
        const t = Number(at) || 0;
        if (o.tippen !== false && haken && api && api.vorlage && api.vorlage.tippen) api.vorlage.tippen(tl, haken, t);
        tl.fromTo(haken, { color: '#5AB0FF' }, { color: '#30D158', duration: 0.2, ease: 'power2.out', immediateRender: false }, t + 0.06)
          .fromTo(av, { backgroundColor: '#1C1C1E', color: 'rgba(255,255,255,1)' }, { backgroundColor: '#30D158', color: 'rgba(255,255,255,0)', duration: 0.22, ease: 'power2.out', immediateRender: false }, t + 0.08)
          .fromTo(pfad, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.3, ease: 'power2.inOut', immediateRender: false }, t + 0.16)
          .to(punkt, { backgroundColor: '#30D158', scale: 1.8, duration: 0.1, ease: 'power2.out' }, t + 0.1)
          .to(punkt, { scale: 1, duration: 0.22, ease: 'power2.out' }, t + 0.2)
          .fromTo(seit, { opacity: 1, y: 0 }, { opacity: 0, y: -6, duration: 0.18, ease: 'power2.in', immediateRender: false }, t + 0.1)
          .fromTo(wort, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out', immediateRender: false }, t + 0.2);
        zahlungen.push({ i, t: t + 0.12, dauer: 0.6, betrag: M[i].betrag });
        if (o.weg !== false) {
          const w = t + Number(o.stehen ?? 0.9);
          tl.set(r, { overflow: 'hidden' }, w)
            .fromTo(r, { opacity: 1, x: 0 }, { opacity: 0, x: 24, duration: 0.3, ease: 'power2.in', immediateRender: false }, w)
            .to(r, { height: 0, minHeight: 0, borderBottomWidth: 0, duration: 0.4, ease: 'power3.inOut' }, w + 0.18);
        }
        if (api && typeof api.jedesBild === 'function') api.jedesBild(bild);
        return { zeile: r, haken, wort };
      };
      return { el: wrap, handy, spalte, kopf, karten, offeneMieten: om, zeilen, haken: [...om.querySelectorAll('a[aria-label="Zahlung buchen"]')], erinnern: [...om.querySelectorAll('a[aria-label="Erinnern"]')], mahnungen: om.querySelector('a.taste'), betrag: betragEl, summe, mieter: M, cashflow: cash, cashflowLinie: cash ? cash.querySelector('svg path') : null, splash: o.splash ? splash : null, splashLogo: o.splash && splash ? splash.querySelector('.logo-gross') : null, tabbar: q('.tabbar'), eur: eur0,
        bezahlt, bild, mitteilung: immoMitteilung(K, handy, n, `Miete offen: ${M[0] ? M[0].name + ' · ' + eur0(M[0].betrag) : 'neue Zahlung'}`) };
    };
    const immoLogo = (o) => {
      const K = immoKit(), n = ++immoN;
      const wrap = el('div', 'immo-kit');
      const g = Number(o.groesse) > 0 ? Number(o.groesse) : 220;
      wrap.style.cssText = `width:${g}px;height:${g}px;border-radius:${(g * 0.227).toFixed(1)}px`;
      wrap.innerHTML = K.logo.replace(/\{\{id\}\}/g, 'l' + n);
      const strich = (c) => { const p = wrap.querySelector(c); const len = p.getTotalLength ? p.getTotalLength() : 400; p.style.strokeDasharray = String(len); return { el: p, laenge: len }; };
      // Striche in Zeichenreihenfolge: Dach, Haus, Pfeilschaft, Pfeilspitze. Zum Zeichnen strokeDashoffset von laenge auf 0.
      return { el: wrap, striche: [strich('.lg-h2'), strich('.lg-h1'), strich('.lg-a1'), strich('.lg-a2')], glanz: wrap.querySelector('.lg-glow') };
    };
    // Glühende Funken: feste Startwerte, Lage nur aus der Zeit (jedes Bild einzeln berechenbar).
    const funken = (host, o) => {
      const c = el('canvas'); c.width = 1080; c.height = H;
      c.style.cssText = `position:absolute;inset:0;pointer-events:none;mix-blend-mode:screen;z-index:${o.z ?? 5}`;
      host.appendChild(c);
      const x = c.getContext('2d'), r = zufall(o.seed || 7), n = o.anzahl || 70, farbe = o.farbe || '#ff2a2a';
      const ps = Array.from({ length: n }, () => ({ x: r() * 1080, y: r() * H, vx: (r() - 0.5) * 60, vy: -(30 + r() * 140) * (o.steigen ?? 1), s: 1.5 + r() * 5, ph: r() * 10, f: 0.5 + r() * 2.5 }));
      return (l, staerke = 1) => {
        x.clearRect(0, 0, 1080, H);
        x.globalCompositeOperation = 'lighter';
        for (const p of ps) {
          const px = ((p.x + p.vx * l + Math.sin(l * p.f + p.ph) * 14) % 1080 + 1080) % 1080;
          const py = ((p.y + p.vy * l) % H + H) % H;
          const a = (0.35 + 0.65 * Math.abs(Math.sin(l * p.f * 1.7 + p.ph))) * staerke;
          if (a <= 0.01) continue;
          const g = x.createRadialGradient(px, py, 0, px, py, p.s * 5);
          g.addColorStop(0, `rgba(255,255,255,${(a * 0.9).toFixed(3)})`);
          g.addColorStop(0.25, farbe);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          x.globalAlpha = a; x.fillStyle = g;
          x.beginPath(); x.arc(px, py, p.s * 5, 0, Math.PI * 2); x.fill();
        }
        x.globalAlpha = 1;
      };
    };
    // Objekt mittig auf den Ursprung, größte Kante = groesse. Gibt eine Gruppe zurück.
    const einpassen = (obj, groesse = 2) => {
      const T = window.THREE;
      const box = new T.Box3().setFromObject(obj);
      const sz = box.getSize(new T.Vector3()), c = box.getCenter(new T.Vector3());
      obj.position.sub(c);
      const g = new T.Group(); g.add(obj);
      g.scale.setScalar(groesse / Math.max(sz.x, sz.y, sz.z, 1e-6));
      return g;
    };
    // Kameraabstand, bei dem obj ganz ins Bild passt (enger Bildwinkel zählt; rand > 1 lässt Luft).
    const abstand = (camera, obj, rand = 0.75) => {
      const T = window.THREE;
      const sph = new T.Box3().setFromObject(obj).getBoundingSphere(new T.Sphere());
      const v = (camera.fov * Math.PI) / 360;
      const h = Math.atan(Math.tan(v) * camera.aspect);
      return (sph.radius * rand) / Math.sin(Math.min(v, h));
    };
    // Eingebaute Animation eines Modells zeitgenau abspielen: gibt (l) => {} zurück.
    const animation = (gltf, obj, name) => {
      const T = window.THREE;
      const clip = (gltf.animations || []).find((a) => !name || a.name === name) || (gltf.animations || [])[0];
      if (!clip) return () => {};
      const mixer = new T.AnimationMixer(obj);
      mixer.clipAction(clip).play();
      return (l) => mixer.setTime(l);
    };
    const federn = (x, k = 0.5) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.exp(-6 * x) * Math.cos((10 + 8 * k) * x));

    // Takt für eine Szene: Schläge (und Achtel) relativ zum Szenenbeginn, nur innerhalb der Szene.
    const taktFuer = (sc) => {
      const T = P.takt;
      const leer = { schlaege: [], achtel: [], periode: 0, bpm: 0, gemessen: false, naechster: (l) => l };
      if (!T || !Array.isArray(T.schlaege) || !T.schlaege.length) return leer;
      const rel = (x) => Math.round((x - sc.a) * 1000) / 1000;
      const d = sc.b - sc.a;
      const schlaege = T.schlaege.map(rel).filter((x) => x >= -1e-6 && x < d);
      const achtel = T.schlaege.slice(0, -1).map((x, k) => rel((x + T.schlaege[k + 1]) / 2)).filter((x) => x >= 0 && x < d);
      return Object.freeze({ schlaege, achtel, periode: T.periode, bpm: T.bpm, gemessen: !!T.gemessen, naechster: (l) => schlaege.reduce((a, b) => (Math.abs(b - l) < Math.abs(a - l) ? b : a), l) });
    };
    const scenes = P.szenen.map((s, i) => {
      const node = el('div', 'shot');
      root.appendChild(node);
      const sc = { s, node, a: P.zeit.szenen[i].a, b: P.zeit.szenen[i].b, draw: () => {} };
      const asset = P.assets[i] || null;
      node.appendChild(el('div', 'glow'));
      if (s.typ === 'hook' || s.typ === 'aussage') {
        if (asset) { const bg = el('div', 'bg'); bg.style.backgroundImage = `url("${asset.src}")`; node.insertBefore(bg, node.firstChild); sc.bg = bg; }
        const r = ringsEl(H * 0.5); node.appendChild(r);
        const big = el('div', 'big' + (s.typ === 'aussage' ? ' aus' : ''));
        big.innerHTML = `<div class="hl">${words(s.text)}</div>${s.zeile2 ? `<div class="hs">${words(s.zeile2)}</div>` : ''}`;
        node.appendChild(big);
        sc.draw = (t, l, d) => {
          big.style.top = ((H - big.offsetHeight) / 2 - (TALL ? 40 : 10)) + 'px';
          const done = build(big, l, 0.04, s.typ === 'hook' ? 0.16 : 0.12);
          // Kleiner Stoß, wenn der Satz steht, dann langsames Heranfahren.
          const punch = prog(l, done - 0.1, done + 0.2);
          big.style.transform = `scale(${(lerp(1, 1.04, Math.sin(punch * Math.PI)) * lerp(1, 1.05, eInOut(clamp(l / d)))).toFixed(4)})`;
          rings(r, l);
          if (sc.bg) sc.bg.style.transform = `scale(${lerp(1.04, 1.14, l / d).toFixed(4)})`;
        };
      } else if (s.typ === 'clip' && s.vollbild) {
        // 3D-Clip (z. B. aus Blender) füllt das ganze Bild: kein Rahmen, keine Neigung, keine Ringe.
        // Titel oben über einem weichen Verlauf, damit Text auch auf hellen Clips lesbar bleibt.
        // Durchsichtiger Clip (asset.alpha, PNG-Bilder): Figur frei über Leuchten und Ringen, mit weichem Schatten.
        const alpha = !!asset?.alpha;
        const ra = alpha ? ringsEl(H * 0.55) : null;
        if (ra) node.appendChild(ra);
        const cv = el('canvas'); cv.width = 1080; cv.height = H;
        Object.assign(cv.style, { position: 'absolute', left: '0', top: '0', width: '1080px', height: H + 'px' }, alpha ? { filter: 'drop-shadow(0 30px 50px rgba(0,0,0,.45))' } : {});
        node.appendChild(cv);
        const ctx = cv.getContext('2d');
        const head = headEl(s.titel, s.zeile2);
        if (head) {
          const shade = el('div');
          Object.assign(shade.style, { position: 'absolute', left: '0', right: '0', top: '0', height: Math.round(H * 0.34) + 'px', background: 'linear-gradient(180deg, rgba(0,0,0,.42), rgba(0,0,0,0))', pointerEvents: 'none' });
          node.appendChild(shade);
          node.appendChild(head);
        }
        const list = asset?.frames || [];
        const cache = new Map();
        const idx = (l) => Math.max(0, Math.min(list.length - 1, Math.floor(l * (asset.fps || 30))));
        const get = (k) => { if (!cache.has(k)) { const im = new Image(); im.src = list[k]; cache.set(k, { im, ready: im.decode().catch(() => undefined) }); } return cache.get(k); };
        sc.need = (l) => {
          if (!list.length) return null;
          const k0 = idx(l);
          for (const k of [...cache.keys()]) if (k < k0 - 2 || k > k0 + 20) cache.delete(k);
          for (let k = k0; k < Math.min(list.length, k0 + 12); k++) get(k);
          return get(k0).ready;
        };
        sc.draw = (t, l) => {
          if (head) build(head, l, 0.04, 0.1);
          if (ra) rings(ra, l);
          if (!list.length) return;
          const im = get(idx(l)).im;
          if (!im.naturalWidth) return;
          // Mit Alpha erst leeren, sonst bleiben die Bilder davor stehen.
          if (alpha) ctx.clearRect(0, 0, cv.width, cv.height);
          // Füllend (cover), mittig: ein 9:16-Clip passt genau, andere Formate werden beschnitten statt verzerrt.
          const q = Math.max(cv.width / im.naturalWidth, cv.height / im.naturalHeight);
          ctx.drawImage(im, (cv.width - im.naturalWidth * q) / 2, (cv.height - im.naturalHeight * q) / 2, im.naturalWidth * q, im.naturalHeight * q);
        };
      } else if (s.typ === 'bild' || s.typ === 'clip') {
        const head = headEl(s.titel, s.zeile2); if (head) node.appendChild(head);
        const ratio = asset?.ratio || 9 / 16;
        // Durchsichtiger Clip: kein Rahmen und kein Handy, die Figur steht frei und so groß wie der Platz erlaubt.
        const alpha = s.typ === 'clip' && !!asset?.alpha;
        const phone = ratio < 0.7 && !alpha;
        const top = motifTop(head);
        const avail = (TALL ? H - 160 : H - 60) - top;
        let w = phone ? (TALL ? 600 : 470) : 920, h = w / ratio;
        if (alpha) { h = avail; w = h * ratio; if (w > 1000) { w = 1000; h = w / ratio; } }
        else if (!phone && h > avail) { h = avail; w = h * ratio; }
        const r = ringsEl(top + Math.min(h, avail) / 2); node.appendChild(r);
        const wrap = el('div', 'p3d');
        Object.assign(wrap.style, { left: (1080 - w) / 2 + 'px', top: top + 'px', width: w + 'px', height: h + 'px' });
        const fr = el('div', 'frame' + (phone ? ' phone' : ''));
        if (alpha) Object.assign(fr.style, { background: 'transparent', border: '0', borderRadius: '0', boxShadow: 'none', overflow: 'visible', filter: 'drop-shadow(0 30px 50px rgba(0,0,0,.45))' });
        wrap.appendChild(fr);
        node.appendChild(wrap);
        if (phone && top + h > H - 40) node.appendChild(el('div', 'botfade'));
        let inner;
        if (s.typ === 'bild') { inner = img(asset ? asset.src : ''); fr.appendChild(inner); }
        else {
          inner = el('canvas'); inner.width = Math.round(w); inner.height = Math.round(h);
          fr.appendChild(inner);
          const ctx = inner.getContext('2d');
          // Clip-Bilder nur im gleitenden Fenster laden (Speicher), render wartet auf das gebrauchte Bild.
          const list = asset?.frames || [];
          const cache = new Map();
          const idx = (l) => Math.max(0, Math.min(list.length - 1, Math.floor(l * (asset.fps || 30))));
          const get = (k) => { if (!cache.has(k)) { const im = new Image(); im.src = list[k]; cache.set(k, { im, ready: im.decode().catch(() => undefined) }); } return cache.get(k); };
          sc.need = (l) => {
            if (!list.length) return null;
            const k0 = idx(l);
            for (const k of [...cache.keys()]) if (k < k0 - 2 || k > k0 + 20) cache.delete(k);
            for (let k = k0; k < Math.min(list.length, k0 + 12); k++) get(k);
            return get(k0).ready;
          };
          sc.clip = (l) => {
            if (!list.length) return;
            const im = get(idx(l)).im;
            if (!im.naturalWidth) return;
            if (alpha) ctx.clearRect(0, 0, inner.width, inner.height);
            const q = Math.max(inner.width / im.naturalWidth, inner.height / im.naturalHeight);
            ctx.drawImage(im, (inner.width - im.naturalWidth * q) / 2, (inner.height - im.naturalHeight * q) / 2, im.naturalWidth * q, im.naturalHeight * q);
          };
        }
        const cam = s.kamera || 'rein';
        sc.draw = (t, l, d) => {
          if (head) build(head, l, 0.04, 0.1);
          rings(r, l);
          const k = eOut(prog(l, 0.0, 0.5));
          const p = eInOut(clamp(l / d));
          // 3D: kippt beim Reinkommen, dreht langsam weiter, schwebt leicht.
          // Durchsichtige Figur kippt nicht wie eine Karte, sie schwebt nur.
          const flat = FLAT || FULL || alpha ? 0 : 1;
          const ry = flat * (phone ? lerp(-34, 0, k) + lerp(0, cam === 'schwenk' ? 16 : 9, p) * (cam === 'ruhig' ? 0.3 : 1) : lerp(-14, 0, k) + lerp(0, 5, p));
          const rx = flat * (phone ? lerp(16, 6, k) - lerp(0, 4, p) : lerp(10, 3, k));
          const float = Math.sin(l * 1.6) * 8;
          const z = cam === 'rein' ? lerp(1, 1.08, p) : cam === 'raus' ? lerp(1.1, 1, p) : 1.02;
          wrap.style.opacity = clamp(k * 1.5).toFixed(3);
          wrap.style.transform = `translateY(${((1 - k) * 160 + float).toFixed(1)}px) perspective(1800px) rotateY(${ry.toFixed(2)}deg) rotateX(${rx.toFixed(2)}deg) scale(${(lerp(0.9, 1, k) * z).toFixed(4)})`;
          if (s.typ === 'clip') sc.clip(l);
        };
      } else if (s.typ === 'screen') {
        // Produkt-Szene (Claude-Referenz): großer Satz, Handy in 3D daneben, Screens wechseln im Handy,
        // optional tippt ein Finger, am Ende fährt die Kamera auf eine Stelle.
        const right = s.seite !== 'links';
        const ratio = asset?.ratio || 0.46;
        const isPhone = ratio < 0.7;
        let pw = isPhone ? (TALL ? 700 : 520) : (TALL ? 1040 : 820), ph = pw / ratio;
        // Vollbild: Rahmen im Seitenverhältnis des Screens, damit Tippen und Zoom die gewählte Stelle treffen.
        if (FULL) { pw = 1080; ph = 1080 / ratio; }
        const head = el('div', 'side-head' + (FULL ? ' full' : right ? '' : ' r'));
        head.style.top = (TOP + 10) + 'px';
        head.innerHTML = `<div class="hl">${words(s.text)}</div>`;
        node.appendChild(head);
        // Hohe Screens ragen unten hinaus; die Stelle (Tippen/Zoom) bleibt im Bild.
        const fp = s.tipp || s.zoom;
        const ptop = FULL ? (ph <= H ? (H - ph) / 2 : Math.max(H - ph, Math.min(0, H * 0.55 - (fp ? fp.y : 0) * ph))) : isPhone ? (TALL ? 560 : 400) : (TALL ? 700 : 460);
        const r = ringsEl(ptop + Math.min(ph, H - ptop) * 0.45); r.style.left = (right ? 690 : 390) + 'px'; if (!FULL) node.appendChild(r);
        const wrap = el('div', 'p3d');
        const pleft = FULL ? 0 : isPhone ? (right ? 1080 - pw + 20 : -20) : (1080 - pw) / 2 + (right ? 90 : -90);
        Object.assign(wrap.style, { left: pleft + 'px', top: ptop + 'px', width: pw + 'px', height: ph + 'px' });
        const fr = el('div', 'frame' + (FULL ? ' full' : isPhone ? ' phone' : ''));
        wrap.appendChild(fr);
        node.appendChild(wrap);
        // Vollbild: Satz unten über einem dunklen Verlauf, damit er den Kopf des Screens nicht überdeckt.
        if (FULL) { const tf = el('div', 'fullfade'); tf.style.height = Math.round(H * 0.5) + 'px'; node.appendChild(tf); head.style.top = Math.round(H * (TALL ? 0.68 : 0.64)) + 'px'; }
        if (!FULL && ptop + ph > H - 40) node.appendChild(el('div', 'botfade'));
        const srcs = asset?.srcs?.length ? asset.srcs : asset ? [asset.src] : [];
        const ims = srcs.map((src) => { const im = img(src); im.className = 'scr'; fr.appendChild(im); return im; });
        let finger = null, ripple = null;
        if (s.tipp) {
          ripple = el('div', 'ripple'); Object.assign(ripple.style, { left: s.tipp.x * 100 + '%', top: s.tipp.y * 100 + '%' }); fr.appendChild(ripple);
          finger = el('div', 'finger', POINTER); fr.appendChild(finger);
        }
        sc.draw = (t, l, d) => {
          build(head, l, 0.04, 0.12);
          rings(r, l);
          const k = eOut(prog(l, 0, 0.5));
          // Screens nacheinander: jeder neue schiebt sich von unten ins Handy.
          const n = Math.max(1, ims.length);
          const zoomFrom = s.zoom ? d * 0.6 : d;
          const seg = (s.zoom ? zoomFrom : d) / n;
          ims.forEach((im, j) => {
            const a = j * seg;
            const e = j === 0 ? 1 : eInOut(prog(l, a - 0.15, a + 0.25));
            im.style.transform = `translateY(${((1 - e) * 100).toFixed(2)}%)`;
            im.style.zIndex = String(j + 1);
            im.style.opacity = j === 0 || l >= a - 0.15 ? '1' : '0';
          });
          // Tippen auf dem letzten Screen: Finger kommt von unten rechts, drückt, Welle.
          if (finger) {
            const ta = (n - 1) * seg + Math.min(0.6, seg * 0.35);
            const m = eInOut(prog(l, ta, ta + 0.45));
            const press = prog(l, ta + 0.45, ta + 0.6);
            const rel = prog(l, ta + 0.6, ta + 0.8);
            const sc2 = 1 - 0.12 * (press - rel * press);
            finger.style.left = `calc(${(lerp(1.15, s.tipp.x, m) * 100).toFixed(2)}% - 30px)`;
            finger.style.top = `calc(${(lerp(1.2, s.tipp.y, m) * 100).toFixed(2)}% - 8px)`;
            finger.style.opacity = (l < ta ? 0 : clamp(m * 2) * (1 - prog(l, ta + 1.4, ta + 1.7))).toFixed(3);
            finger.style.transform = `scale(${sc2.toFixed(3)})`;
            const rp = prog(l, ta + 0.5, ta + 1.1);
            ripple.style.opacity = (rp > 0 && rp < 1 ? (1 - rp) * 0.9 : 0).toFixed(3);
            ripple.style.transform = `translate(-50%, -50%) scale(${lerp(0.2, 2.4, eOut(rp)).toFixed(3)})`;
          }
          // Kamera: Handy kippt rein, dreht langsam, am Ende Zoom auf die Stelle.
          const p = eInOut(clamp(l / d));
          const zm = s.zoom ? eInOut(prog(l, zoomFrom, d - 0.2)) : 0;
          const dir = right ? 1 : -1;
          const tilt = FLAT || FULL ? 0 : 1;
          const ry = (lerp(-38, -16, k) + lerp(0, 8, p)) * dir * (1 - zm) * tilt;
          const rx = lerp(14, 6, k) * (1 - zm) * tilt;
          const float = Math.sin(l * 1.5) * 10 * (1 - zm) * (FULL ? 0 : 1);
          let tx = FULL ? 0 : (1 - k) * 260 * dir, ty = FULL ? 0 : (1 - k) * 120 + float, z = FULL ? lerp(1.0, 1.06, p) : lerp(0.88, 1, k);
          if (s.zoom) {
            // Die Zoom-Stelle wandert in die Bildmitte, das Handy wird groß.
            const cx = pleft + s.zoom.x * pw, cy = ptop + s.zoom.y * ph;
            const big = lerp(1, 2.1, zm);
            wrap.style.transformOrigin = `${(s.zoom.x * 100).toFixed(1)}% ${(s.zoom.y * 100).toFixed(1)}%`;
            tx += (540 - cx) * zm; ty += (H * 0.55 - cy) * zm; z *= big;
            if (FULL) { tx = 0; ty = 0; }
            head.style.opacity = (1 - zm).toFixed(3);
          }
          wrap.style.opacity = clamp(k * 1.5).toFixed(3);
          wrap.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) perspective(1800px) rotateY(${ry.toFixed(2)}deg) rotateX(${rx.toFixed(2)}deg) rotateZ(${(dir * lerp(-3, 0, k) * (1 - zm) * tilt).toFixed(2)}deg) scale(${z.toFixed(4)})`;
        };
      } else if (s.typ === 'symbol') {
        const head = headEl(s.text); node.appendChild(head);
        const cy = TALL ? 1060 : 820;
        const r = ringsEl(cy); node.appendChild(r);
        const sym = el('div', 'sym');
        sym.style.top = (cy - 230) + 'px';
        sym.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round">${(window.SYMBOLS[s.symbol] || '').replace(/\/>/g, ' pathLength="1"/>')}</svg>`;
        node.appendChild(sym);
        const ground = el('div', 'ground'); ground.style.top = (cy + 270) + 'px'; node.appendChild(ground);
        const parts = $$('path, circle, rect, line, polyline, polygon', sym);
        sc.draw = (t, l, d) => {
          build(head, l, 0.04, 0.11);
          rings(r, l);
          // Strichzeichnung zeichnet sich, Teil für Teil.
          parts.forEach((p, k) => {
            const a = 0.1 + k * 0.07;
            const q = eInOut(prog(l, a, a + 0.45));
            p.style.strokeDasharray = '1';
            p.style.strokeDashoffset = (1 - q).toFixed(4);
          });
          const pop = eOut(prog(l, 0.2, 0.6));
          const bob = Math.sin(l * 2.2) * 10;
          sym.style.transform = `translateY(${bob.toFixed(1)}px) scale(${lerp(0.85, 1, pop).toFixed(4)}) rotate(${(Math.sin(l * 1.3) * 3).toFixed(2)}deg)`;
          sym.style.opacity = clamp(pop * 1.5).toFixed(3);
          ground.style.transform = `translateX(-50%) scaleX(${eOut(prog(l, 0.15, 0.7)).toFixed(4)})`;
        };
      } else if (s.typ === 'zahl') {
        if (asset) { const bg = el('div', 'bg'); bg.style.backgroundImage = `url("${asset.src}")`; node.insertBefore(bg, node.firstChild); }
        const head = headEl(s.titel); if (head) node.appendChild(head);
        const r = ringsEl(H * 0.52); node.appendChild(r);
        const z = el('div', 'zahl ' + (s.farbe || ''));
        z.innerHTML = `<div class="lab">${esc(s.label)}</div><div class="val"></div><div class="bar"><i></i></div>`;
        node.appendChild(z);
        const val = $('.val', z);
        // Zahl zählt hoch, wenn sie sich lesen lässt („8.470 €“, „480,00 €“, „53%“). Reine Ganzzahlen (2026) zählen nicht.
        const m = /^([^\d-]*)(-?[\d.]+(?:,\d+)?)(.*)$/.exec(s.wert);
        const plain = m && !m[1].trim() && !m[3].trim() && /^\d+$/.test(m[2]);
        const num = m && !plain ? parseFloat(m[2].replace(/\./g, '').replace(',', '.')) : NaN;
        const dec = m && m[2].includes(',') ? m[2].split(',')[1].length : 0;
        val.style.fontSize = Math.min(190, Math.floor(1700 / Math.max(4, s.wert.length))) + 'px';
        sc.draw = (t, l) => {
          const k = eOut(prog(l, 0.3, 1.3));
          val.textContent = isNaN(num) ? s.wert : `${m[1]}${de(num * k, dec)}${m[3]}`;
          $('.bar i', z).style.width = (k * 100).toFixed(1) + '%';
          z.style.top = ((H - z.offsetHeight) / 2 + (head ? 60 : -20)) + 'px';
          if (head) build(head, l, 0.04, 0.1);
          rings(r, l);
          const e = eOut(prog(l, 0.1, 0.5));
          z.style.opacity = e.toFixed(3);
          z.style.transform = `translateY(${((1 - e) * 80).toFixed(1)}px) perspective(1600px) rotateX(${lerp(24, 0, e).toFixed(2)}deg)`;
        };
      } else if (s.typ === 'liste') {
        const head = headEl(s.titel); node.appendChild(head);
        const ls = el('div', 'liste');
        ls.innerHTML = s.punkte.map((p) => `<div class="item"><div class="ok">${CHECK}</div><span>${esc(p)}</span></div>`).join('');
        node.appendChild(ls);
        sc.draw = (t, l, d) => {
          ls.style.top = motifTop(head) + 'px';
          build(head, l, 0.04, 0.1);
          const step = Math.min(0.45, (d * 0.55) / s.punkte.length);
          $$('.item', ls).forEach((it, k) => {
            const e = eOut(prog(l, 0.35 + k * step, 0.35 + k * step + 0.3));
            it.style.opacity = e.toFixed(3);
            it.style.transform = `translateX(${((1 - e) * -120).toFixed(1)}px)`;
          });
        };
      } else if (s.typ === 'frei') {
        // FREIE SZENE: Markup und Stil des Teams, Code als window.__FREI[i] (von BaxOS vorab gesetzt).
        // Kamera der Szene: ein langsamer Push mit leichter Drift, damit nie ein Bild stillsteht (abschaltbar mit "kamera": "aus").
        const cam = el('div', 'frei-cam');
        const host = el('div', 'frei frei-' + i);
        cam.appendChild(host);
        host.innerHTML = s.html || '';
        if (s.css) { const st = document.createElement('style'); st.textContent = `.frei-${i}{${s.css}}`; document.head.appendChild(st); }
        const map = (asset && asset.map) || {};
        $$('[data-karte]', host).forEach((n) => {
          const u = map[n.getAttribute('data-karte')];
          if (!u) return;
          if (n.tagName === 'IMG') { n.src = u; loads.push(n.decode().catch(() => undefined)); }
          else n.style.backgroundImage = `url("${u}")`;
        });
        node.appendChild(cam);
        const head = s.text ? headEl(s.text) : null; if (head) node.appendChild(head);
        const camOn = s.kamera !== 'aus';
        const fail = (e, wo) => new Error(`Szene ${i + 1} (frei)${wo}: ${(e && e.message) || e}`);
        const f = window.__FREI && window.__FREI[i];
        if (typeof f !== 'function') throw fail('Code fehlt', '');
        const zaehler = { bewegt: 0, funken: 0 };
        const nachBild = [];
        const massstab = () => { const w = host.getBoundingClientRect().width; return w > 0 && host.offsetWidth > 0 ? w / host.offsetWidth : 1; };
        const api = {
          W: 1080, H, TALL, TOP, dauer: sc.b - sc.a,
          bild: (id) => map[id] || '',
          prog, lerp, clamp, eOut, eIn: K.eIn, eInOut, federn, rise, slam,
          aufbau: (n, l, start, step) => build(n, l, start, step), woerter: words, esc, el,
          // Schnitte innerhalb der Szene: grenzen in Sekunden, z. B. [0.7, 1.4] → { i: 0..2, l: Zeit seit Schnitt }.
          schnitt: (l, grenzen) => { let i = 0, a = 0; for (const g of [...grenzen].sort((x, y) => x - y)) { if (l >= g) { i++; a = g; } } return { i, l: l - a }; },
          // Kamerawackeln mit festem Muster (Stress, Aufprall): gibt { x, y, r } in px und Grad.
          wackeln: (l, staerke = 1) => ({ x: (Math.sin(l * 47) + Math.sin(l * 23.3)) * 6 * staerke, y: (Math.cos(l * 41) + Math.sin(l * 19.7)) * 5 * staerke, r: Math.sin(l * 31) * 0.6 * staerke }),
          ringe: (cy) => { const r = ringsEl(cy); host.appendChild(r); return (l) => rings(r, l); },
          symbol: (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${window.SYMBOLS[name] || ''}</svg>`,
          finger: POINTER, haken: CHECK,
          drei: (opt) => drei(host, opt), modell: (id) => modell(asset, id), einpassen, abstand, animation, zufall,
          THREE: window.THREE,
          // GSAP (pausiert, wird pro Bild gesetzt): const tl = api.zeitleiste(); … return (l) => tl.seek(l, false)
          gsap: window.gsap,
          // GSAP-Plugins: Text teilen (Zeilen mit Maske), Linien zeichnen (drawSVG), Formen verwandeln (morphSVG),
          // Bahnen (motionPath), eigene Kurven (CustomEase), große Zooms (ease 'expoScale(1, 12, power2.in)').
          SplitText: window.SplitText, CustomEase: window.CustomEase, MorphSVG: window.MorphSVGPlugin, DrawSVG: window.DrawSVGPlugin, MotionPath: window.MotionPathPlugin,
          teilen: (n, o) => teilen(typeof n === 'string' ? $$(n, host) : n, o || {}),
          verwuerfeln: (n, ziel, o) => window.baxVerwuerfeln(typeof n === 'string' ? $(n, host) : n, ziel, o || {}),
          zeitleiste: (opt) => window.gsap.timeline(Object.assign({ defaults: { ease: 'power3.out' } }, opt || {}, { paused: true })),
          // Echte Bewegungsunschärfe: misst die Bewegung der Ziele zwischen zwei Bildern und verwischt in Bewegungsrichtung.
          bewegt: (tl, ziele, staerke = 0.5) => { if (++zaehler.bewegt > 12) throw new Error('api.bewegt höchstens 12-mal je Szene, und nur beim Aufbau (nicht in der Bild-Funktion).'); return bewegt(host, i, tl, ziele, staerke); },
          // Leuchtende Funken (rot, blau …) als eigene Ebene: const f = api.funken({ farbe: '#ff2a2a' }); im Bild f(l).
          funken: (opt) => { if (++zaehler.funken > 3) throw new Error('api.funken höchstens 3-mal je Szene, und nur beim Aufbau (nicht in der Bild-Funktion).'); return funken(host, opt || {}); },
          // Text in Buchstaben ('c') oder Wörter ('w') zerlegen, gibt die Spans zurück (Klasse .c bzw. .w).
          zerlegen: (n, art) => zerlegen(n, art),
          // Schriftgröße so setzen, dass der Text breite px breit ist (höchstens max px Schrift). Erst im Bild aufrufen.
          fuellen: (n, breite, max) => { n.style.fontSize = '100px'; const r = document.createRange(); r.selectNodeContents(n); const k = breite * massstab() / Math.max(1, r.getBoundingClientRect().width); n.style.fontSize = Math.min(max || 400, 100 * k).toFixed(1) + 'px'; },
          // Aktuelle Skalierung der Szene durch Übergang und Kamera: Werte aus getBoundingClientRect durch massstab() teilen.
          massstab: () => massstab(),
          // Wörter scharf einblenden bzw. unscharf ausblenden (Werte aus dem Motion-Kanon).
          blurEin: (tl, els, at, step) => tl.fromTo(els, { opacity: 0, filter: 'blur(10px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.14, ease: 'power2.out', stagger: step ?? 0.067 }, at),
          blurAus: (tl, els, at) => tl.to(els, { opacity: 0, filter: 'blur(10px)', duration: 0.16, ease: 'power2.in', stagger: 0.025 }, at),
          // ImmoMVP-App (Design B, Handy 390 × 844) und Logo als stilneutrale Bauteile: in jeden Stil setzen (Laptop, Hand, 3D).
          immoHandy: (opt) => immoHandy(opt || {}, api),
          // Funktion (l) => {}, die nach jedem Bild dieser Szene läuft (Bausteine wie heraus und h.bezahlt melden sich selbst an).
          jedesBild: (f) => { if (typeof f !== 'function') throw new Error('api.jedesBild: eine Funktion (l) => {} angeben.'); if (!nachBild.includes(f)) nachBild.push(f); return f; },
          immoLogo: (opt) => immoLogo(opt || {}),
          // Werte eines Motivs (typ "motiv"), sonst {}.
          p: s.p || {},
          // Kurve als Funktion k (0 … 1) → Wert, für Bewegungen ohne Zeitleiste: api.kurve('akzent')(prog(l, 0.2, 0.5)).
          kurve: (name) => { const f = window.gsap && window.gsap.parseEase(name); if (typeof f !== 'function') throw new Error(`api.kurve: unbekannte Kurve „${name}“.`); return f; },
          // TAKT der Musik (Beat-Sync): Schläge in Szenenzeit. gemessen = aus der Musik dieses Renders (beim fertigen
          // Video), sonst aus dem Tempo der Musikbeschreibung (Probebilder). Ohne Tempo: leer.
          takt: taktFuer(sc)
        };
        // Vorlagen (resources/video/vorlagen.js): fertige Bausteine nach dem Motion-Leitfaden von HyperFrames.
        api.vorlage = window.BAX_VORLAGEN ? window.BAX_VORLAGEN(host, api) : {};
        let fn = null;
        const set = (v) => {
          fn = typeof v === 'function' ? v : v && typeof v.frame === 'function' ? v.frame.bind(v) : null;
          if (!fn) throw fail('js muss eine Funktion (l, d) => { … } zurückgeben (oder ein Promise darauf)', '');
        };
        // Fester Zufall je Szene: Aufbau und jedes Bild starten mit derselben Folge. So hängt der Zufall nicht davon ab,
        // welches Bild zuerst gemalt wird (Poster, Probebild, Kritik) oder wie viel Zufall andere Szenen verbraucht haben.
        const zufallSzene = () => { if (window.__zufallStart) window.__zufallStart(0x51ed + i * 7919); };
        let r0;
        zufallSzene();
        try { r0 = f(host, api); } catch (e) { throw fail(e, ' beim Start'); }
        if (r0 && typeof r0.then === 'function') loads.push(Promise.resolve(r0).then(set, (e) => { throw fail(e, ' beim Laden'); }));
        else set(r0);
        sc.draw = (t, l, d) => {
          if (head) build(head, l, 0.04, 0.12);
          if (camOn) {
            const p = clamp(l / Math.max(d, 0.1));
            cam.style.transform = `translate(${(Math.sin(l * 0.9) * 8).toFixed(1)}px, ${(Math.cos(l * 0.7) * 6).toFixed(1)}px) scale(${lerp(1.025, 1.07, eInOut(p)).toFixed(4)})`;
          }
          let r1;
          zufallSzene();
          try { r1 = fn(l, d); for (const f of nachBild) f(l, d); } catch (e) { throw fail(e, ` bei ${l.toFixed(2)} s`); }
          // Eine GSAP-Zeitleiste hat auch then(): (l) => tl.seek(l) ist erlaubt.
          if (r1 && typeof r1.then === 'function' && !(G && r1 instanceof G.core.Animation)) throw fail('Die Bild-Funktion muss sofort malen und darf kein Promise zurückgeben (Laden gehört in den Aufbau).', '');
        };
      } else if (s.typ === 'modell') {
        // 3D-MODELL: GLB aus dem Board, Kamera nach Wahl, eingebaute Animation läuft mit.
        const head = headEl(s.text); if (head) node.appendChild(head);
        const r = ringsEl(H * 0.55); node.appendChild(r);
        const v = drei(node, { fov: 28 });
        let obj = null, anim = () => {}, D = 6;
        loads.push(modell(asset, s.karte).then((g) => {
          obj = einpassen(g.scene, 2);
          obj.userData.k0 = obj.scale.x;
          v.scene.add(obj);
          // Unter dem Satz bleibt weniger Höhe: etwas mehr Abstand.
          D = abstand(v.camera, obj, head ? 0.8 : 0.72);
          anim = animation(g, g.scene);
        }));
        const kam = s.kamera || 'drehen';
        sc.draw = (t, l, d) => {
          if (head) build(head, l, 0.04, 0.12);
          rings(r, l);
          if (!obj) return;
          const p = clamp(l / Math.max(d, 0.1));
          const inn = eOut(prog(l, 0, 0.7));
          const y = head ? -0.25 : 0;
          obj.position.set(0, y + (1 - inn) * -0.6, 0);
          obj.scale.setScalar(obj.userData.k0 * lerp(0.82, 1, inn));
          let ry = 0, cz = D, cx = 0, cy = D * 0.06;
          if (kam === 'drehen') ry = lerp(-0.9, 0.9, eInOut(p)) + (1 - inn) * -0.8;
          else if (kam === 'heran') { cz = D * lerp(1.25, 0.88, eInOut(p)); ry = lerp(-0.35, 0.15, p); }
          else if (kam === 'schwenk') { cx = D * lerp(-0.4, 0.4, eInOut(p)); cz = D * 1.08; }
          else if (kam === 'flug') { cz = D * lerp(1.5, 1, eOut(p)); cy = D * lerp(0.4, 0.06, eOut(p)); ry = lerp(-1.6, 0.4, eOut(p)); }
          else ry = Math.sin(l * 0.8) * 0.12;
          obj.rotation.y = ry;
          v.camera.position.set(cx, cy, cz);
          v.camera.lookAt(0, y * 0.5, 0);
          anim(l);
          v.render();
        };
      } else if (s.typ === 'outro') {
        const r = ringsEl(H * 0.45); node.appendChild(r);
        const o = el('div', 'outro');
        o.innerHTML = (asset ? `<div class="logo"><img src="${asset.src}"></div>` : '') +
          `<div class="name">${esc(s.marke)}</div><div class="claim">${words(s.claim)}</div>` +
          (s.cta ? `<div class="cta">${esc(s.cta)}</div>` : '');
        node.appendChild(o);
        const url = s.url ? el('div', 'url', esc(s.url)) : null;
        if (url) { url.style.top = (H - (TALL ? 520 : 150)) + 'px'; node.appendChild(url); }
        if (asset) img(asset.src);
        sc.draw = (t, l) => {
          o.style.top = ((H - o.offsetHeight) / 2 - (TALL ? 120 : 30)) + 'px';
          rings(r, l);
          const logo = $('.logo', o); if (logo) slam(logo, l, 0.05, 0.28, 2.2);
          // Nach dem Aufbau nicht stillstehen: langsamer Push und leichtes Schweben.
          o.style.scale = lerp(1, 1.05, clamp((l - 0.6) / 4)).toFixed(4);
          if (logo && l > 0.5) logo.style.translate = `0 ${(Math.sin((l - 0.5) * 2.2) * 8).toFixed(1)}px`;
          slam($('.name', o), l, logo ? 0.2 : 0.05, 0.26, 1.6);
          build($('.claim', o), l, 0.45, 0.08);
          const cta = $('.cta', o); if (cta) rise(cta, l, 0.9, 0.32);
          if (url) rise(url, l, 1.1, 0.32, 30);
        };
      }
      return sc;
    });

    // Bildnummer als Marke in der untersten Zeile (BaxOS prüft damit, dass das gemalte Bild das richtige ist).
    const mark = el('div'); mark.id = 'mark';
    for (let b = 0; b < 16; b++) mark.appendChild(el('i'));
    stage.appendChild(mark);
    const bits = [...mark.children];
    window.__mark = (n) => bits.forEach((x, b) => { x.style.background = (n >> b) & 1 ? '#fff' : '#000'; });
    let lastSub = null;
    // Übergang in Szene i: aus dem Drehbuch, sonst abwechselnd zoom, schieben, kreis (die erste Szene ohne).
    const AUTO = ['zoom', 'schieben', 'zoom', 'kreis'];
    const enterOf = (i) => (i === 0 ? 'schnitt' : P.szenen[i].uebergang || AUTO[(i - 1) % AUTO.length]);
    // Länge des Übergangs in Szene i: eigene (uebergangDauer) oder die der Art, höchstens 90 % der kürzeren der beiden
    // Szenen. Sonst liefe eine 0,4-s-Szene ganz im Übergang, und drei Szenen stünden zugleich im Bild.
    const dauerIn = (i) => {
      if (!(i > 0 && i < scenes.length)) return undefined;
      const art = enterOf(i);
      if (art === 'schnitt' || art === 'abblende') return undefined;
      const eigen = P.szenen[i].uebergangDauer;
      const soll = eigen > 0 ? eigen : K.dauer(art);
      const max = 0.9 * Math.min(scenes[i].b - scenes[i].a, scenes[i - 1].b - scenes[i - 1].a);
      return eigen > 0 || soll > max ? Math.min(soll, max) : undefined;
    };
    const outroAt = scenes[scenes.length - 1].s.typ === 'outro' ? scenes[scenes.length - 1].a : Infinity;
    // Licht über dem Schnitt: weißer Blitz (blitz) bzw. Lichteinfall, der über das Bild wandert (lichtleck).
    const lichtSchnitte = scenes.map((sc, i) => ({ art: i ? enterOf(i) : 'schnitt', c: sc.a, d: dauerIn(i) })).filter((x) => x.art === 'blitz' || x.art === 'lichtleck');
    const blitzEl = $('#ue-blitz'), leckEl = $('#ue-leck');
    const kuehl = !!(ST.finish && ST.finish.look === 'kuehl');
    const [leck1, leck2] = leckEl ? [...leckEl.children] : [];
    if (leck1) {
      leck1.style.cssText += `;width:1700px;height:1700px;top:${Math.round(H * 0.08)}px;background:radial-gradient(circle,${kuehl ? 'rgba(120,190,255,.85)' : 'rgba(255,150,60,.85)'},rgba(0,0,0,0) 62%)`;
      leck2.style.cssText += `;width:1300px;height:1300px;top:${Math.round(H * 0.45)}px;background:radial-gradient(circle,${kuehl ? 'rgba(200,230,255,.7)' : 'rgba(255,214,160,.7)'},rgba(0,0,0,0) 62%)`;
    }
    const lichtMalen = (t) => {
      let fb = 0, fl = 0, pl = 0;
      for (const x of lichtSchnitte) {
        const k = K.licht(x.art, t, x.c, x.d);
        if (x.art === 'blitz') fb = Math.max(fb, k);
        else if (k > fl) { fl = k; const d = K.dauer(x.art, x.d); pl = clamp((t - (x.c - d / 2)) / d); }
      }
      if (blitzEl) { blitzEl.style.display = fb > 0.001 ? 'block' : 'none'; blitzEl.style.opacity = fb.toFixed(3); }
      if (leckEl) {
        leckEl.style.display = fl > 0.001 ? 'block' : 'none';
        leckEl.style.opacity = fl.toFixed(3);
        if (fl > 0.001) {
          leck1.style.transform = `translate(${lerp(-1500, 500, pl).toFixed(1)}px, 0)`;
          leck2.style.transform = `translate(${lerp(-700, 1100, pl).toFixed(1)}px, 0)`;
        }
      }
    };
    // GSAP läuft nie nach der Uhr: Zeitleisten setzt nur die Bild-Funktion (seek). Direkte gsap.to(...) stehen still.
    if (window.gsap) window.gsap.globalTimeline.pause();
    window.render = (t) => {
      const waits = scenes.filter((sc) => sc.need && t >= sc.a - 0.1 && t < sc.b + 0.1).map((sc) => sc.need(Math.max(0, t - sc.a))).filter(Boolean);
      return waits.length ? Promise.all(waits).then(() => draw(t)) : draw(t);
    };
    const draw = (t) => {
      if (fin) fin(t);
      if (lichtSchnitte.length) lichtMalen(t);
      if (grain) { const f = Math.round(t * 60); grain.style.transform = `translate(${-((f * 37) % 60)}px, ${-((f * 61) % 60)}px)`; }
      scenes.forEach((sc, i) => {
        const letzte = i === scenes.length - 1;
        if (shot(sc.node, t, sc.a, sc.b, enterOf(i), letzte ? 'schnitt' : enterOf(i + 1), H, dauerIn(i), letzte ? undefined : dauerIn(i + 1))) sc.draw(t, Math.max(0, t - sc.a), sc.b - sc.a);
      });
      // Untertitel (nur mit Erzähler): Stück wechselt hart, kurzer Einblend-Pop, im Outro aus.
      let cur = null;
      if (t < outroAt) for (const sb of P.zeit.subs) if (t >= sb[0] && t < sb[1]) { cur = sb; break; }
      const text = cur ? cur[2] : '';
      if (text !== lastSub) { subs.innerHTML = text ? `<span>${esc(text)}</span>` : ''; lastSub = text; }
      const k = cur ? eOut(prog(t, cur[0], cur[0] + 0.12)) : 0;
      subs.style.opacity = cur ? Math.max(0.001, k).toFixed(3) : '0';
      subs.style.transform = `scale(${lerp(0.94, 1, k).toFixed(3)})`;
    };
    // Schriften ausdrücklich laden: Szenen sind anfangs versteckt und lösen das Laden sonst nicht aus.
    const fonts = ['500', '600', '700', '800', '900'].map((w) => document.fonts.load(`${w} 100px Inter`, 'Aä€0'))
      .concat(['normal', 'italic'].map((st) => document.fonts.load(`${st} 400 100px "Instrument Serif"`, 'Aä€0').catch(() => undefined)));
    window.__ready = Promise.all([...fonts, ...loads]).then(() => { aufbauFertig = true; }).then(() => document.fonts.ready).then(() => Promise.resolve(window.render(0))).then(() => true);
    return true;
  };
})();
