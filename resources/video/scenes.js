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
      } else if (s.typ === 'bild' || s.typ === 'clip') {
        const head = headEl(s.titel, s.zeile2); if (head) node.appendChild(head);
        const ratio = asset?.ratio || 9 / 16;
        const phone = ratio < 0.7;
        const top = motifTop(head);
        const avail = (TALL ? H - 160 : H - 60) - top;
        let w = phone ? (TALL ? 600 : 470) : 920, h = w / ratio;
        if (!phone && h > avail) { h = avail; w = h * ratio; }
        const r = ringsEl(top + Math.min(h, avail) / 2); node.appendChild(r);
        const wrap = el('div', 'p3d');
        Object.assign(wrap.style, { left: (1080 - w) / 2 + 'px', top: top + 'px', width: w + 'px', height: h + 'px' });
        const fr = el('div', 'frame' + (phone ? ' phone' : ''));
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
          const flat = FLAT || FULL ? 0 : 1;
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
          THREE: window.THREE
        };
        let fn = null;
        const set = (v) => {
          fn = typeof v === 'function' ? v : v && typeof v.frame === 'function' ? v.frame.bind(v) : null;
          if (!fn) throw fail('js muss eine Funktion (l, d) => { … } zurückgeben (oder ein Promise darauf)', '');
        };
        let r0;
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
          try { r1 = fn(l, d); } catch (e) { throw fail(e, ` bei ${l.toFixed(2)} s`); }
          if (r1 && typeof r1.then === 'function') throw fail('Die Bild-Funktion muss sofort malen und darf kein Promise zurückgeben (Laden gehört in den Aufbau).', '');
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
    const outroAt = scenes[scenes.length - 1].s.typ === 'outro' ? scenes[scenes.length - 1].a : Infinity;
    window.render = (t) => {
      const waits = scenes.filter((sc) => sc.need && t >= sc.a - 0.1 && t < sc.b + 0.1).map((sc) => sc.need(Math.max(0, t - sc.a))).filter(Boolean);
      return waits.length ? Promise.all(waits).then(() => draw(t)) : draw(t);
    };
    const draw = (t) => {
      scenes.forEach((sc, i) => {
        if (shot(sc.node, t, sc.a, sc.b, enterOf(i), i === scenes.length - 1 ? 'schnitt' : enterOf(i + 1), H)) sc.draw(t, Math.max(0, t - sc.a), sc.b - sc.a);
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
    const fonts = ['500', '600', '700', '800', '900'].map((w) => document.fonts.load(`${w} 100px Inter`, 'Aä€0'));
    window.__ready = Promise.all([...fonts, ...loads]).then(() => { aufbauFertig = true; }).then(() => document.fonts.ready).then(() => Promise.resolve(window.render(0))).then(() => true);
    return true;
  };
})();
