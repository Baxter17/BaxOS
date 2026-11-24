// Szenen-Vorlagen. BaxOS setzt window.PLAN (Drehbuch + Zeitplan + Dateipfade) und ruft dann window.__init().
// Danach ist window.render(t) eine reine Funktion der Zeit.
(() => {
  const { $, $$, clamp, lerp, prog, eOut, eInOut, shot, cap, rise, slam, de } = K;
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html !== undefined) n.innerHTML = html; return n; };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="#30D158" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';

  window.__init = async () => {
    const P = window.PLAN;
    // Seitenverhältnis jeder Karte vorab, damit der Rahmen passt.
    await Promise.all(P.assets.map(async (a) => {
      if (!a) return;
      const im = new Image(); im.src = a.src || (a.frames || [])[0] || '';
      try { await im.decode(); a.ratio = im.naturalWidth / im.naturalHeight; } catch { /* bleibt 9:16 */ }
    }));
    const H = P.h, TALL = H > 1500;
    const TOP = TALL ? 250 : 110;             // Caption oben (Paid-Safe-Area im 9:16)
    const SUBY = TALL ? 1360 : 1110;          // Untertitel, oberhalb der unteren Safe-Area
    const stage = $('#stage'), root = $('#shots'), subs = $('#subs');
    stage.style.height = H + 'px';
    subs.style.top = SUBY + 'px';
    const loads = [];
    const img = (src) => { const im = new Image(); im.src = src; loads.push(im.decode().catch(() => undefined)); return im; };

    // Rahmen für Bild oder Clip: Platz zwischen Caption und Untertitel, Seitenverhältnis der Karte.
    const frameBox = (ratio, hasCap) => {
      const top = hasCap ? TOP + (TALL ? 260 : 250) : (TALL ? 260 : 120);
      if (ratio < 0.7) {
        // Hochformat (Handy-Screen): groß, steigt von unten ins Bild und darf unten auslaufen.
        const w = TALL ? 700 : 560, h = w / ratio;
        return { left: (1080 - w) / 2, top, w, h, bleed: true };
      }
      const bottom = SUBY - 40;
      const maxW = 900, maxH = bottom - top;
      let w = maxW, h = w / ratio;
      if (h > maxH) { h = maxH; w = h * ratio; }
      return { left: (1080 - w) / 2, top: top + (maxH - h) / 2, w, h };
    };
    const capEl = (s) => {
      if (!s.titel) return null;
      const c = el('div', 'cap');
      c.style.top = TOP + 'px';
      c.innerHTML = `<span class="ln">${esc(s.titel)}</span>${s.zeile2 ? `<span class="ln dim">${esc(s.zeile2)}</span>` : ''}`;
      return c;
    };

    const scenes = P.szenen.map((s, i) => {
      const node = el('div', 'shot');
      root.appendChild(node);
      const sc = { s, node, a: P.zeit.szenen[i].a, b: P.zeit.szenen[i].b, draw: () => {} };
      const asset = P.assets[i] || null;
      if (s.typ === 'hook') {
        if (asset) { const bg = el('div', 'bg'); bg.style.backgroundImage = `url("${asset.src}")`; node.appendChild(bg); sc.bg = bg; }
        node.appendChild(el('div', 'glow'));
        const big = el('div', 'big');
        big.innerHTML = s.text.split(' ').map((w) => `<span class="w">${esc(w)}</span>`).join('') + (s.zeile2 ? `<span class="sub">${esc(s.zeile2)}</span>` : '');
        node.appendChild(big);
        sc.draw = (t, l, d) => {
          big.style.top = ((H - big.offsetHeight) / 2 - (TALL ? 60 : 20)) + 'px';
          $$('.w', big).forEach((w, k) => slam(w, l, 0.05 + k * 0.14, 0.24, 1.7));
          const sub = $('.sub', big); if (sub) rise(sub, l, 0.2 + $$('.w', big).length * 0.14, 0.35);
          if (sc.bg) sc.bg.style.transform = `scale(${lerp(1.04, 1.12, l / d).toFixed(4)})`;
        };
      } else if (s.typ === 'bild' || s.typ === 'clip') {
        node.appendChild(el('div', 'glow'));
        const c = capEl(s); if (c) node.appendChild(c);
        const ratio = asset?.ratio || 9 / 16;
        const box = frameBox(ratio, !!c);
        const fr = el('div', 'frame' + (ratio < 0.7 ? ' phone' : ''));
        Object.assign(fr.style, { left: box.left + 'px', top: box.top + 'px', width: box.w + 'px', height: box.h + 'px' });
        node.appendChild(fr);
        if (box.bleed) { const fade = el('div', 'botfade'); node.appendChild(fade); }
        let inner;
        if (s.typ === 'bild') {
          inner = img(asset ? asset.src : '');
          fr.appendChild(inner);
        } else {
          inner = el('canvas'); inner.width = Math.round(box.w); inner.height = Math.round(box.h);
          fr.appendChild(inner);
          const ctx = inner.getContext('2d');
          // Clip-Bilder nur im gleitenden Fenster laden (Speicher), render wartet auf das gebrauchte Bild.
          const list = asset?.frames || [];
          const cache = new Map();
          const idx = (l) => Math.max(0, Math.min(list.length - 1, Math.floor(l * (asset.fps || 30))));
          const get = (i) => { if (!cache.has(i)) { const im = new Image(); im.src = list[i]; cache.set(i, { im, ready: im.decode().catch(() => undefined) }); } return cache.get(i); };
          sc.need = (l) => {
            if (!list.length) return null;
            const i = idx(l);
            for (const k of [...cache.keys()]) if (k < i - 2 || k > i + 20) cache.delete(k);
            for (let k = i; k < Math.min(list.length, i + 12); k++) get(k);
            return get(i).ready;
          };
          sc.clip = (l) => {
            if (!list.length) return;
            const im = get(idx(l)).im;
            if (!im.naturalWidth) return;
            const r = Math.max(inner.width / im.naturalWidth, inner.height / im.naturalHeight);
            const w = im.naturalWidth * r, h = im.naturalHeight * r;
            ctx.drawImage(im, (inner.width - w) / 2, (inner.height - h) / 2, w, h);
          };
        }
        sc.draw = (t, l, d) => {
          if (c) cap(c, l, 0.08);
          const k = eOut(prog(l, 0.05, 0.45));
          fr.style.opacity = k.toFixed(3);
          const p = eInOut(clamp(l / d));
          // Handy-Screen: steigt von unten auf und gleitet langsam weiter nach oben. Sonst: Kamera im Rahmen.
          const drift = box.bleed ? (1 - k) * 260 + lerp(0, TALL ? -160 : -40, p) : (1 - k) * 60;
          fr.style.transform = `translateY(${drift.toFixed(1)}px) scale(${lerp(0.96, 1, k).toFixed(4)})`;
          if (box.bleed && s.typ === 'bild') { inner.style.transform = 'none'; return; }
          const cam = s.kamera || 'rein';
          let sc2 = 1, tx = 0;
          if (cam === 'rein') sc2 = lerp(1, 1.1, p);
          else if (cam === 'raus') sc2 = lerp(1.12, 1, p);
          else if (cam === 'schwenk') { sc2 = 1.12; tx = lerp(-3, 3, p); }
          else sc2 = lerp(1, 1.02, p);
          if (s.typ === 'bild') inner.style.transform = `translateX(${tx}%) scale(${sc2.toFixed(4)})`;
          else sc.clip(l);
        };
      } else if (s.typ === 'zahl') {
        if (asset) { const bg = el('div', 'bg'); bg.style.backgroundImage = `url("${asset.src}")`; node.appendChild(bg); }
        node.appendChild(el('div', 'glow ' + (s.farbe || '')));
        const c = capEl(s); if (c) node.appendChild(c);
        const z = el('div', 'zahl ' + (s.farbe || ''));
        z.innerHTML = `<div class="lab">${esc(s.label)}</div><div class="val"></div><div class="bar"><i></i></div>`;
        node.appendChild(z);
        const val = $('.val', z);
        // Zahl zählt hoch, wenn sie sich lesen lässt („8.470 €“, „480,00 €“, „53%“, „A+“ bleibt stehen).
        const m = /^([^\d-]*)(-?[\d.]+(?:,\d+)?)(.*)$/.exec(s.wert);
        // Reine Ganzzahlen ohne Einheit (Jahreszahl, Nummer) zählen nicht, sonst würde aus 2026 „2.026“.
        const plain = m && !m[1].trim() && !m[3].trim() && /^\d+$/.test(m[2]);
        const num = m && !plain ? parseFloat(m[2].replace(/\./g, '').replace(',', '.')) : NaN;
        const dec = m && m[2].includes(',') ? m[2].split(',')[1].length : 0;
        const size = Math.min(190, Math.floor(1700 / Math.max(4, s.wert.length)));
        val.style.fontSize = size + 'px';
        sc.draw = (t, l) => {
          const k = eOut(prog(l, 0.3, 1.3));
          val.textContent = isNaN(num) ? s.wert : `${m[1]}${de(num * k, dec)}${m[3]}`;
          $('.bar i', z).style.width = (k * 100).toFixed(1) + '%';
          z.style.top = (c ? TOP + (TALL ? 380 : 290) : (H - z.offsetHeight) / 2 - 40) + 'px';
          if (c) cap(c, l, 0.08);
          rise(z, l, 0.1, 0.4, 70);
        };
      } else if (s.typ === 'liste') {
        node.appendChild(el('div', 'glow'));
        const c = capEl(s); node.appendChild(c);
        const ls = el('div', 'liste');
        ls.innerHTML = s.punkte.map((p) => `<div class="item"><div class="ok">${CHECK}</div><span>${esc(p)}</span></div>`).join('');
        node.appendChild(ls);
        sc.draw = (t, l, d) => {
          ls.style.top = (TOP + (TALL ? 330 : 270)) + 'px';
          cap(c, l, 0.08);
          const step = Math.min(0.55, (d * 0.6) / s.punkte.length);
          $$('.item', ls).forEach((it, k) => rise(it, l, 0.35 + k * step, 0.32, 60));
        };
      } else if (s.typ === 'aussage') {
        node.appendChild(el('div', 'glow'));
        const big = el('div', 'big aus');
        big.innerHTML = s.text.split(' ').map((w) => `<span class="w">${esc(w)}</span>`).join('') + (s.zeile2 ? `<span class="sub">${esc(s.zeile2)}</span>` : '');
        node.appendChild(big);
        sc.draw = (t, l) => {
          big.style.top = ((H - big.offsetHeight) / 2 - (TALL ? 80 : 30)) + 'px';
          cap(big, l, 0.05, '.w', 0.07, 0.3, 50);
          const sub = $('.sub', big); if (sub) rise(sub, l, 0.25 + $$('.w', big).length * 0.07, 0.35);
        };
      } else if (s.typ === 'outro') {
        node.appendChild(el('div', 'glow'));
        const o = el('div', 'outro');
        o.innerHTML = (asset ? `<div class="logo"><img src="${asset.src}"></div>` : '') +
          `<div class="name">${esc(s.marke)}</div><div class="claim">${esc(s.claim)}</div>` +
          (s.cta ? `<div class="cta">${esc(s.cta)}</div>` : '');
        node.appendChild(o);
        const url = s.url ? el('div', 'url', esc(s.url)) : null;
        if (url) { url.style.top = (H - (TALL ? 520 : 150)) + 'px'; node.appendChild(url); }
        if (asset) img(asset.src);
        sc.draw = (t, l) => {
          o.style.top = ((H - o.offsetHeight) / 2 - (TALL ? 120 : 30)) + 'px';
          const logo = $('.logo', o); if (logo) slam(logo, l, 0.05, 0.28, 2.2);
          slam($('.name', o), l, logo ? 0.2 : 0.05, 0.26, 1.6);
          rise($('.claim', o), l, 0.45, 0.32);
          const cta = $('.cta', o); if (cta) rise(cta, l, 0.65, 0.32);
          if (url) rise(url, l, 0.85, 0.32, 30);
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
      // Untertitel: Stück wechselt hart, kurzer Einblend-Pop, im Outro aus.
      let cur = null;
      if (t < outroAt) for (const sb of P.zeit.subs) if (t >= sb[0] && t < sb[1]) { cur = sb; break; }
      const text = cur ? cur[2] : '';
      if (text !== lastSub) { subs.innerHTML = text ? `<span>${esc(text)}</span>` : ''; lastSub = text; }
      const k = cur ? eOut(prog(t, cur[0], cur[0] + 0.12)) : 0;
      subs.style.opacity = cur ? Math.max(0.001, k).toFixed(3) : '0';
      subs.style.transform = `scale(${lerp(0.94, 1, k).toFixed(3)})`;
    };
    // Schriften ausdrücklich laden: Szenen sind anfangs versteckt und lösen das Laden sonst nicht aus.
    const fonts = ['500', '600', '700', '800'].map((w) => document.fonts.load(`${w} 100px Inter`, 'Aä€0'));
    window.__ready = Promise.all([...fonts, ...loads]).then(() => document.fonts.ready).then(() => Promise.resolve(window.render(0))).then(() => true);
    return true;
  };
})();
