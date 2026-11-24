// Szenen-Vorlagen. BaxOS setzt window.PLAN (Drehbuch + Zeitplan + Dateipfade) und ruft dann window.__init().
// Danach ist window.render(t) eine reine Funktion der Zeit (darf auf nachgeladene Clip-Bilder warten).
// Look nach Thomas' Referenzen: Text baut sich Wort für Wort auf (TikTok-Referenz), Handy kippt in 3D vor
// blauen Ringen (Claude-Referenz), Strichzeichnungen als Motiv, harte Schnitte mit Whip.
(() => {
  const { $, $$, clamp, lerp, prog, eOut, eInOut, shot, rise, slam, de } = K;
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html !== undefined) n.innerHTML = html; return n; };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const words = (s) => String(s ?? '').split(' ').filter(Boolean).map((w) => `<span class="w">${esc(w)}</span>`).join(' ');
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="#30D158" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';

  // Wortaufbau: jedes Wort kommt grau und leicht versetzt, wird dann weiß. Gibt das Ende des Aufbaus zurück.
  const build = (root, l, start = 0.05, step = 0.13) => {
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
          const ry = phone ? lerp(-34, 0, k) + lerp(0, cam === 'schwenk' ? 16 : 9, p) * (cam === 'ruhig' ? 0.3 : 1) : lerp(-14, 0, k) + lerp(0, 5, p);
          const rx = phone ? lerp(16, 6, k) - lerp(0, 4, p) : lerp(10, 3, k);
          const float = Math.sin(l * 1.6) * 8;
          const z = cam === 'rein' ? lerp(1, 1.08, p) : cam === 'raus' ? lerp(1.1, 1, p) : 1.02;
          wrap.style.opacity = clamp(k * 1.5).toFixed(3);
          wrap.style.transform = `translateY(${((1 - k) * 160 + float).toFixed(1)}px) perspective(1800px) rotateY(${ry.toFixed(2)}deg) rotateX(${rx.toFixed(2)}deg) scale(${(lerp(0.9, 1, k) * z).toFixed(4)})`;
          if (s.typ === 'clip') sc.clip(l);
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
    const outroAt = scenes[scenes.length - 1].s.typ === 'outro' ? scenes[scenes.length - 1].a : Infinity;
    window.render = (t) => {
      const waits = scenes.filter((sc) => sc.need && t >= sc.a - 0.1 && t < sc.b + 0.1).map((sc) => sc.need(Math.max(0, t - sc.a))).filter(Boolean);
      return waits.length ? Promise.all(waits).then(() => draw(t)) : draw(t);
    };
    const draw = (t) => {
      scenes.forEach((sc, i) => {
        const enter = i === 0 ? 'cut' : 'whip';
        const exit = i === scenes.length - 1 ? 'cut' : 'whip';
        if (shot(sc.node, t, sc.a, sc.b, enter, exit)) sc.draw(t, Math.max(0, t - sc.a), sc.b - sc.a);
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
    window.__ready = Promise.all([...fonts, ...loads]).then(() => document.fonts.ready).then(() => Promise.resolve(window.render(0))).then(() => true);
    return true;
  };
})();
