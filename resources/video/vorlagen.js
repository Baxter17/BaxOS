// Vorlagen für freie Szenen (api.vorlage): fertige Bewegungs-Bausteine nach dem Motion-Leitfaden von HyperFrames
// (HeyGen, Apache-2.0) und den offiziellen GSAP-Skills (MIT), eigener Code. Jeder Baustein hängt an einer pausierten
// GSAP-Zeitleiste oder gibt eine Bild-Funktion (l) => {} zurück, damit jedes Bild nur von der Zeit abhängt.
// Bausteine, die messen (Zeilen, Lage von Elementen), erst im ersten Bild aufrufen.
window.BAX_VORLAGEN = (root, api) => {
  const G = window.gsap;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  // Elemente: Element, Liste oder Selektor (sucht nur in dieser Szene).
  const liste = (x) => (typeof x === 'string' ? [...root.querySelectorAll(x)] : Array.isArray(x) ? x : x && typeof x.length === 'number' ? [...x] : [x]).filter(Boolean);
  const eins = (x) => liste(x)[0] || null;
  const muss = (x, wer) => { const n = eins(x); if (!n) throw new Error(`api.vorlage.${wer}: Element fehlt.`); return n; };
  const zeit = (tl, wer) => { if (!tl || typeof tl.seek !== 'function') throw new Error(`api.vorlage.${wer}: erstes Argument ist die Zeitleiste (api.zeitleiste()).`); return tl; };
  // Lage eines Elements in Bühnen-Pixeln der Szene (ohne Skalierung durch Übergang oder Kamera).
  const lage = (n) => {
    const m = api.massstab(), h = root.getBoundingClientRect(), r = n.getBoundingClientRect();
    return { x: (r.left - h.left) / m, y: (r.top - h.top) / m, b: r.width / m, h: r.height / m };
  };
  const eur = (v, d) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
  // Zustand zu einem Zeitpunkt der Zeitleiste messen (ohne Ereignisse), danach zurück auf den alten Stand.
  // Bild-Funktionen dieser Vorlagen (heraus, auffaechern) laufen dabei mit, damit gehobene Karten am richtigen Ort sind.
  const eigene = [];
  const beiZeit = (tl, t, f) => {
    const alt = tl.time();
    tl.seek(Math.max(0, t), true);
    for (const g of eigene) g(Math.max(0, t));
    try { return f(); } finally { tl.seek(alt, true); for (const g of eigene) g(alt); }
  };
  // Messen geht erst im ersten Bild (beim Aufbau ist die Szene noch unsichtbar, alle Maße 0).
  const sichtbar = (L, wer) => { if (!(L.b > 0 || L.h > 0)) throw new Error(`api.vorlage.${wer}: das Element hat keine Größe. Im ersten Bild aufrufen (beim Aufbau ist die Szene noch unsichtbar) und nur sichtbare Elemente nehmen.`); return L; };
  // Kamera (nah, durchflug): bewegt root oder eine Ebene darin (kamera), Ursprung oben links. Jede Fahrt beginnt am
  // Stand der letzten Fahrt derselben Ebene.
  const kameraBereit = new WeakSet();
  const kamera = (k) => { if (!kameraBereit.has(k)) { if (k.style) k.style.transformOrigin = '0px 0px'; kameraBereit.add(k); } };
  const zahl = (v, d) => { const x = Number(v); return Number.isFinite(x) ? x : d; };
  const stand = (k) => {
    const sx = G.getProperty(k, 'scaleX');
    return { z: zahl(sx === undefined || sx === null || sx === '' ? G.getProperty(k, 'scale') : sx, 1) || 1, x: zahl(G.getProperty(k, 'x'), 0), y: zahl(G.getProperty(k, 'y'), 0) };
  };
  const kamStand = (tl, t, k = root) => beiZeit(tl, t, () => stand(k));
  const fahrten = new WeakMap();
  const fahrtFrei = (k, at, d, wer) => {
    const f = fahrten.get(k);
    if (f && at < f.ende - 1e-6) throw new Error(`api.vorlage.${wer}: die Fahrt bei ${at} s beginnt, bevor die letzte Kamerafahrt dieser Ebene endet (${f.ende.toFixed(2)} s). Fahrten derselben Ebene (nah, durchflug) nacheinander und in zeitlicher Reihenfolge aufrufen.`);
    fahrten.set(k, { ende: at + d });
  };
  const kamFahrt = (tl, k, von, ziel, at, d, basis) => {
    const ease = Math.abs(ziel.z - von.z) > 0.005 ? `expoScale(${von.z.toFixed(4)}, ${ziel.z.toFixed(4)}, ${basis})` : basis;
    tl.fromTo(k, { scale: von.z, x: von.x, y: von.y }, { scale: ziel.z, x: ziel.x, y: ziel.y, duration: d, ease, immediateRender: false }, at);
  };
  // Nach jedem Bild aufrufen (die Szene ruft sie selbst auf; ein eigener Aufruf in der Bild-Funktion schadet nicht).
  const jedesBild = (f) => { eigene.push(f); return typeof api.jedesBild === 'function' ? api.jedesBild(f) : f; };

  // 3D im Handy (heraus, auffaechern): .dark wird zur Bühne mit Perspektive um die Mitte des Handys. Gehobene
  // Elemente hängen als eigene Ebene in .dark (nicht vom Bildschirm beschnitten), an ihrem Platz bleibt ein Loch.
  const buehnen = new WeakMap();
  const buehne = (n, wer) => {
    const handy = n && n.closest ? n.closest('.handy:not(.bx-ebene)') : null;
    const dark = handy && handy.parentElement;
    if (!handy || !dark || !dark.classList.contains('dark')) throw new Error(`api.vorlage.${wer}: das Element liegt nicht in einem api.immoHandy.`);
    let b = buehnen.get(dark);
    if (b) return b;
    if (getComputedStyle(dark).position === 'static') dark.style.position = 'relative';
    dark.style.transformStyle = 'preserve-3d';
    b = { dark, handy, spalte: handy.querySelector('.spalte'), kipp: new Map(), tief: new Map(), ebenen: [] };
    b.setzen = () => {
      // Lage aller gehobenen Ebenen erst jetzt: dann haben alle Löcher (auch anderer Bausteine) ihre aktuelle Höhe.
      for (const e of b.ebenen) e.lage();
      let x = 0, y = 0, z = 0, hell = 1, blur = 0;
      for (const k of b.kipp.values()) { x += k.x; y += k.y; z += k.z; }
      for (const t of b.tief.values()) { hell = Math.min(hell, 1 - 0.4 * t.t); blur = Math.max(blur, t.blur * t.t); }
      dark.style.transformOrigin = `${(handy.offsetLeft + handy.offsetWidth / 2).toFixed(1)}px ${(handy.offsetTop + handy.offsetHeight / 2).toFixed(1)}px`;
      dark.style.transform = `perspective(1800px) rotateX(${x.toFixed(3)}deg) rotateY(${y.toFixed(3)}deg) rotateZ(${z.toFixed(3)}deg)`;
      handy.style.filter = hell < 0.999 || blur > 0.01 ? `brightness(${hell.toFixed(3)}) blur(${blur.toFixed(2)}px)` : '';
    };
    buehnen.set(dark, b);
    return b;
  };
  // Lage im Handy (px des Handys, ohne Drehung und Größe des Handys), Scrollen der Spalte (x/y) eingerechnet.
  const imHandy = (n, b) => {
    let x = 0, y = 0, e = n;
    while (e && e !== b.handy) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; }
    if (e !== b.handy) throw new Error('api.vorlage: ein gehobenes Element liegt nicht mehr im Handy (zwei Bausteine heben ineinander liegende Elemente?).');
    if (b.spalte && b.spalte.contains(n)) { x += zahl(G.getProperty(b.spalte, 'x'), 0); y += zahl(G.getProperty(b.spalte, 'y'), 0); }
    return { x: x + b.handy.offsetLeft, y: y + b.handy.offsetTop };
  };
  const ebenen = new WeakSet();
  const ebene = (n, b, wer) => {
    if (ebenen.has(n)) throw new Error(`api.vorlage.${wer}: dieses Element hebt schon ein anderer Baustein (heraus oder auffaechern).`);
    if (b.ebenen.some((e) => e.n.contains(n) || n.contains(e.n))) throw new Error(`api.vorlage.${wer}: ein Element liegt in einem anderen, das schon gehoben wird. Nur Elemente nebeneinander heben (Karten oder Zeilen, nicht beides).`);
    ebenen.add(n);
    const platz = document.createElement('div');
    if (n.classList.contains('karte')) platz.className = 'graviert';
    // Klasse handy (Schrift, Farben, Links wie im Handy), ohne Rahmen und Größe des Handys.
    const huelle = document.createElement('div');
    huelle.className = 'handy bx-ebene';
    huelle.style.cssText = 'position:absolute;left:0;top:0;width:auto;height:auto;border-radius:0;overflow:visible;background:none;box-shadow:none;pointer-events:none;visibility:hidden;transform-origin:50% 50%';
    b.dark.appendChild(huelle);
    const breite = n.style.width, boxArt = n.style.boxSizing;
    let draussen = false, wert = null;
    const e = {
      n, platz, huelle,
      // k = 0: an seinem Platz im Handy, sonst als Ebene darüber (z in px Richtung Kamera, dx/dy in px des Handys).
      setze(k, t) {
        if (!(k > 0)) {
          if (draussen) { platz.replaceWith(n); n.style.width = breite; n.style.boxSizing = boxArt; n.style.removeProperty('--sy'); huelle.style.visibility = 'hidden'; draussen = false; }
          wert = null;
          return;
        }
        if (!draussen) {
          const cs = getComputedStyle(n), w = n.offsetWidth;
          platz.style.cssText = `width:${w}px;flex:none;box-sizing:border-box;border-radius:${cs.borderTopLeftRadius};margin:${cs.margin}`;
          n.replaceWith(platz);
          // Breite wie im Handy (Rahmenbreite, auch bei Elementen mit Innenabstand ohne border-box).
          n.style.boxSizing = 'border-box';
          n.style.width = w + 'px';
          huelle.appendChild(n);
          huelle.style.visibility = 'visible';
          draussen = true;
        }
        // Das Loch wächst und schrumpft mit (Zeilen, die verschwinden): die Karten darunter rücken nach.
        platz.style.height = n.offsetHeight + 'px';
        wert = t;
        huelle.style.transform = `translate3d(${(t.dx || 0).toFixed(2)}px, ${(t.dy || 0).toFixed(2)}px, ${(t.z || 0).toFixed(2)}px) rotateX(${(t.rx || 0).toFixed(3)}deg) rotateY(${(t.ry || 0).toFixed(3)}deg) scale(${(t.s ?? 1).toFixed(4)})`;
        n.style.setProperty('--sy', ((t.schatten ?? 0) * k).toFixed(1) + 'px');
      },
      // Platz im Handy übernehmen (ruft die Bühne auf, wenn alle Löcher ihre Höhe haben).
      lage() {
        if (!draussen || !wert) return;
        const L = imHandy(platz, b);
        huelle.style.left = L.x.toFixed(2) + 'px';
        huelle.style.top = L.y.toFixed(2) + 'px';
      }
    };
    b.ebenen.push(e);
    return e;
  };
  const phase = (l, ab, d, bis, dz, rein, raus) => (l < ab ? 0 : l < bis ? rein(clamp((l - ab) / d)) : 1 - raus(clamp((l - bis) / dz)));
  const huegel = (l, ab, d, bis, dz) => (l > ab && l < ab + d ? Math.sin(Math.PI * (l - ab) / d) : l > bis && l < bis + dz ? Math.sin(Math.PI * (l - bis) / dz) : 0);
  const ende = (v) => (v === undefined || v === null ? Infinity : zahl(v, Infinity));

  const PFEIL = '<svg viewBox="0 0 28 40" width="100%" height="100%"><path d="M3 2 L3 33 L10.5 26 L15.5 38 L21 35.6 L16 24 L26 24 Z" fill="#fff" stroke="#111" stroke-width="2.2" stroke-linejoin="round"/></svg>';

  return {
    // Titel auf eine von fünf Arten (Werte aus dem HyperFrames-Leitfaden). Gibt die Teile zurück.
    // art: 'maske' (Zeilen steigen aus einer Maske), 'scharf' (Wörter werden scharf), 'grau' (Wörter von grau zu weiß),
    // 'buchstaben' (Buchstaben 0,3 → 1 mit leichter Unschärfe), 'zeile' (ganze Zeile wird scharf).
    titel(tl, el, at = 0, o = {}) {
      zeit(tl, 'titel'); el = muss(el, 'titel');
      const art = o.art || 'maske';
      if (art === 'maske') {
        const s = api.teilen(el, { type: 'lines', mask: 'lines' });
        tl.from(s.lines, { yPercent: o.weg ?? 110, duration: o.dauer ?? 0.7, ease: o.ease || 'expo.out', stagger: o.staffel ?? 0.1 }, at);
        return s;
      }
      if (art === 'scharf') {
        const s = api.teilen(el, { type: 'words' });
        tl.fromTo(s.words, { opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0px)', duration: o.dauer ?? 0.13, ease: 'power2.out', stagger: o.staffel ?? 0.067 }, at);
        return s;
      }
      if (art === 'grau') {
        const s = api.teilen(el, { type: 'words' });
        const ziel = o.farbe || getComputedStyle(el).color;
        tl.fromTo(s.words, { color: o.von || '#5b6170' }, { color: ziel, duration: o.dauer ?? 0.18, ease: 'none', stagger: o.staffel ?? 0.085 }, at);
        return s;
      }
      if (art === 'buchstaben') {
        const s = api.teilen(el, { type: 'words,chars' });
        tl.fromTo(s.chars, { opacity: 0.3, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0px)', duration: o.dauer ?? 0.2, ease: 'power2.out', stagger: o.staffel ?? 0.1 }, at);
        return s;
      }
      if (art === 'zeile') {
        tl.fromTo(el, { opacity: 0, filter: 'blur(8px)' }, { opacity: 1, filter: 'blur(0px)', duration: o.dauer ?? 0.18, ease: 'power2.out' }, at);
        return { lines: [el], words: [], chars: [] };
      }
      throw new Error(`api.vorlage.titel: art ist maske, scharf, grau, buchstaben oder zeile (nicht ${art}).`);
    },

    // Wort rollt wie ein Spielautomat durch woerter und bleibt auf dem letzten stehen. el ist der Platz im Satz
    // (ein Span), seine Breite richtet sich nach dem breitesten Wort. Gibt (l) => {} zurück.
    rolle(el, woerter, o = {}) {
      el = muss(el, 'rolle');
      const ws = liste(woerter).map(String);
      if (ws.length < 2) throw new Error('api.vorlage.rolle: mindestens zwei Wörter.');
      const start = o.start ?? 0.3, je = Math.max(0.05, o.je ?? 0.12), lande = o.landen ?? 0.35;
      el.style.cssText += ';display:inline-block;position:relative;overflow:hidden;vertical-align:bottom';
      el.textContent = '';
      const band = document.createElement('span');
      band.style.cssText = 'display:block;will-change:transform';
      band.innerHTML = ws.map((w) => `<span style="display:block;white-space:nowrap">${api.esc(w)}</span>`).join('');
      el.appendChild(band);
      let gemessen = false, zh = 0;
      // Wechsel 0 … n-2 gleichmäßig, der letzte bremst weich ab (Zeit lande).
      const n = ws.length - 1;
      return (l) => {
        if (!gemessen) {
          const zeilen = [...band.children];
          el.style.width = Math.max(...zeilen.map((z) => z.scrollWidth)) + 'px';
          zh = zeilen[0].offsetHeight;
          el.style.height = zh + 'px';
          gemessen = true;
        }
        const t = l - start;
        let pos = 0;
        if (t > 0) {
          const lauf = (n - 1) * je;
          pos = t < lauf ? t / je : (n - 1) + G.parseEase('power3.out')(clamp((t - lauf) / lande));
        }
        band.style.transform = `translateY(${(-Math.min(pos, n) * zh).toFixed(2)}px)`;
      };
    },

    // Zahl zählt von von auf bis (kommt genau an), ein ruhiger Puls beim Landen, dann steht sie.
    // format: 'zahl', 'eur' (8.470 €), 'eur2' (8.470,00 €), 'prozent' (53 %); vor/nach für eigene Zeichen.
    zaehler(el, o = {}) {
      el = muss(el, 'zaehler');
      const von = Number(o.von ?? 0), bis = Number(o.bis ?? 0), start = o.start ?? 0.2, dauer = Math.max(1e-3, Number(o.dauer ?? 1.4) || 0);
      const fmt = o.format || 'zahl';
      const d = fmt === 'eur2' ? 2 : Number(o.dezimal ?? 0);
      const text = (v) => (o.vor || '') + eur(v, d) + (fmt === 'eur' || fmt === 'eur2' ? ' €' : fmt === 'prozent' ? ' %' : '') + (o.nach || '');
      const ease = G.parseEase(o.ease || 'power3.out');
      let alt = null;
      return (l) => {
        const k = clamp((l - start) / dauer);
        const roh = von + (bis - von) * ease(k);
        const v = k >= 1 ? bis : d ? Math.round(roh * 10 ** d) / 10 ** d : Math.round(roh);
        const s = text(v);
        if (s !== alt) { el.textContent = s; alt = s; }
        if (o.puls !== false) {
          const p = clamp((l - start - dauer) / 0.28);
          el.style.scale = p > 0 && p < 1 ? (1 + Math.sin(p * Math.PI) * 0.04).toFixed(4) : '';
        }
      };
    },

    // Mauszeiger kommt gebremst von außen, drückt ziel (beide geben kurz nach) und bleibt knapp darunter stehen.
    // Gibt den Zeiger zurück. Lage wird gemessen: im ersten Bild aufrufen.
    klick(tl, ziel, at = 0, o = {}) {
      zeit(tl, 'klick'); ziel = muss(ziel, 'klick');
      const g = o.groesse ?? 84;
      // Spitze des Zeigers als Anteil von Breite und Höhe (Pfeil: viewBox 28 × 40, Spitze bei 3/2; Finger: 24 × 24, 8/2).
      const finger = o.zeiger === 'finger';
      const zb = finger ? g : g * 0.7, sx = finger ? 8 / 24 : 3 / 28, sy = finger ? 2 / 24 : 2 / 40;
      const z = document.createElement('div');
      z.style.cssText = `position:absolute;left:0;top:0;width:${zb}px;height:${g}px;z-index:60;filter:drop-shadow(0 10px 16px rgba(0,0,0,.45));transform-origin:${(sx * 100).toFixed(1)}% ${(sy * 100).toFixed(1)}%`;
      z.innerHTML = finger ? api.finger : PFEIL;
      root.appendChild(z);
      const L = lage(ziel);
      // Ziel der Spitze; der Zeiger selbst steht um den Versatz der Spitze weiter oben links.
      const tx = L.x + L.b * (o.x ?? 0.55) - zb * sx, ty = L.y + L.h * (o.y ?? 0.6) - g * sy;
      const von = { 'unten-rechts': [api.W + 80, api.H * 0.85], 'unten-links': [-160, api.H * 0.85], rechts: [api.W + 80, ty + 120], links: [-160, ty + 120], unten: [tx, api.H + 80] }[o.von || 'unten-rechts'] || [api.W + 80, api.H * 0.85];
      const ankunft = o.dauer ?? 0.6;
      tl.fromTo(z, { x: von[0], y: von[1] }, { x: tx, y: ty, duration: ankunft, ease: 'power3.out' }, at);
      const druck = at + ankunft + 0.05;
      tl.to(z, { scale: 0.88, duration: 0.09, ease: 'power2.in' }, druck)
        .to(ziel, { scale: 0.96, duration: 0.09, ease: 'power2.in' }, druck)
        .to(z, { scale: 1, duration: 0.18, ease: 'power2.out' }, druck + 0.09)
        .to(ziel, { scale: 1, duration: 0.18, ease: 'power2.out' }, druck + 0.09)
        .to(z, { x: tx + 26, y: ty + 70, duration: 0.45, ease: 'power2.inOut' }, druck + 0.3);
      return z;
    },

    // Lichtstreifen fährt über ein Element (Karte, Handy, Glas). Das Element braucht position und overflow:hidden
    // (wird gesetzt). Gibt den Streifen zurück.
    glanz(tl, el, at = 0, o = {}) {
      zeit(tl, 'glanz'); el = muss(el, 'glanz');
      const cs = getComputedStyle(el);
      if (cs.position === 'static') el.style.position = 'relative';
      el.style.overflow = 'hidden';
      const s = document.createElement('div');
      const w = o.breite ?? 0.35, a = o.staerke ?? 0.55;
      s.style.cssText = `position:absolute;top:-25%;bottom:-25%;left:0;width:${w * 100}%;pointer-events:none;mix-blend-mode:screen;background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,${a}) 50%,rgba(255,255,255,0));transform:rotate(${o.winkel ?? 18}deg)`;
      el.appendChild(s);
      tl.fromTo(s, { xPercent: -180 }, { xPercent: 100 / w + 80, duration: o.dauer ?? 0.9, ease: o.ease || 'power2.inOut' }, at);
      return s;
    },

    // Schärfe wandert: scharf wird unscharf, unscharf wird scharf (Rack Focus). Nicht zusammen mit api.bewegt
    // auf denselben Elementen (beide setzen filter).
    fokus(tl, vorne, hinten, at = 0, o = {}) {
      zeit(tl, 'fokus');
      const st = o.staerke ?? 12, d = o.dauer ?? 0.6, e = o.ease || 'power2.inOut';
      const a = liste(vorne), b = liste(hinten);
      if (a.length) tl.fromTo(a, { filter: 'blur(0px)' }, { filter: `blur(${st}px)`, duration: d, ease: e, immediateRender: false }, at);
      if (b.length) tl.fromTo(b, { filter: `blur(${st}px)` }, { filter: 'blur(0px)', duration: d, ease: e }, at);
    },

    // Kamera mit Tiefe: Ebenen mit z (0 = vorne, 1 = Motiv, 3 = weit hinten) bewegen sich unterschiedlich schnell.
    // fahrt: [{ zeit, x, y, zoom, ease }] (x/y in px der Kamera, zoom 1 = normal). unschaerfe: Pixel je Tiefen-Schritt
    // Abstand zum Fokus (fokus = z des scharfen Motivs). Gibt (l) => {} zurück.
    tiefe(o = {}) {
      const ebenen = liste(o.ebenen).map((e) => ({ el: muss(e.el, 'tiefe'), z: Number(e.z ?? 1) }));
      if (!ebenen.length) throw new Error('api.vorlage.tiefe: ebenen fehlen ([{ el, z }]).');
      const cam = { x: 0, y: 0, zoom: 1 };
      const tl = api.zeitleiste();
      const punkte = liste(o.fahrt).slice().sort((p, q) => (p.zeit ?? 0) - (q.zeit ?? 0));
      if (punkte.length) {
        // Fehlende Werte gelten vom zuletzt gesetzten Punkt weiter.
        let alt = { x: punkte[0].x ?? 0, y: punkte[0].y ?? 0, zoom: punkte[0].zoom ?? 1 };
        Object.assign(cam, alt);
        for (let i = 1; i < punkte.length; i++) {
          const p = punkte[i], q = punkte[i - 1];
          const neu = { x: p.x ?? alt.x, y: p.y ?? alt.y, zoom: p.zoom ?? alt.zoom };
          tl.to(cam, { ...neu, duration: Math.max(0.01, (p.zeit ?? 0) - (q.zeit ?? 0)), ease: p.ease || 'power2.inOut' }, q.zeit ?? 0);
          alt = neu;
        }
      }
      const fok = o.fokus ?? 1, uns = o.unschaerfe ?? 0;
      for (const e of ebenen) {
        e.el.style.transformOrigin = '50% 50%';
        if (uns) e.el.style.filter = `blur(${(Math.abs(e.z - fok) * uns).toFixed(1)}px)`;
      }
      return (l) => {
        tl.seek(Math.max(1e-4, l), false);
        for (const e of ebenen) {
          const f = 1 / (1 + Math.max(-0.9, e.z));
          e.el.style.transform = `translate(${(-cam.x * f).toFixed(2)}px, ${(-cam.y * f).toFixed(2)}px) scale(${(1 + (cam.zoom - 1) * f).toFixed(4)})`;
        }
      };
    },

    // Kamera fliegt in ein Element hinein, bis seine Fläche das ganze Bild füllt (Zoom durch einen Knopf, eine
    // Karte wird zur Welt). Die nächste Szene beginnt in der Farbe dieser Fläche, mit "uebergang": "schnitt".
    // Misst die Lage zum Zeitpunkt at: nach den Bewegungen des Handys aufrufen. Bewegt die ganze Szene (root) und
    // beginnt dort, wo eine Fahrt mit nah endete.
    durchflug(tl, el, at = 0, o = {}) {
      zeit(tl, 'durchflug'); el = muss(el, 'durchflug');
      kamera(root);
      const d = o.dauer ?? 0.5;
      const von = kamStand(tl, at);
      fahrtFrei(root, at, d, 'durchflug');
      const L = sichtbar(beiZeit(tl, at, () => lage(el)), 'durchflug'), cx = L.x + L.b / 2, cy = L.y + L.h / 2;
      const s = Math.max(api.W / Math.max(1, L.b), api.H / Math.max(1, L.h)) * (o.reserve ?? 1.25);
      kamFahrt(tl, root, von, { z: s, x: api.W / 2 - cx * s, y: api.H / 2 - cy * s }, at, d, 'power2.in');
      if (o.unschaerfe !== false) tl.fromTo(root, { filter: 'blur(0px)' }, { filter: `blur(${o.unschaerfe ?? 6}px)`, duration: d * 0.6, ease: 'power2.in', immediateRender: false }, at + d * 0.4);
      return s;
    },

    // Kamera fährt an ein Element heran und hält (Betrag, Zeile, Knopf): zoom-fach (höchstens so weit, dass das
    // Element ganz im Bild bleibt), das Element in der Bildmitte oder bei fokus [x, y]. el null = zurück aufs ganze
    // Bild. kamera: die Ebene, die sich bewegt (Standard die ganze Szene; Titel, die stehen sollen, liegen außerhalb,
    // z. B. kamera '.welt' mit Hintergrund und Handy darin). Mehrere Fahrten nacheinander beginnen jeweils am Stand
    // der letzten. Misst die Lage bei der Ankunft: nach den Bewegungen des Handys aufrufen. Gibt den Zoom zurück.
    nah(tl, el, at = 0, o = {}) {
      zeit(tl, 'nah');
      const K = o.kamera ? muss(o.kamera, 'nah (kamera)') : root;
      kamera(K);
      const d = Math.max(0.05, zahl(o.dauer, 0.9));
      fahrtFrei(K, at, d, 'nah');
      const von = kamStand(tl, at, K);
      let ziel = { z: 1, x: 0, y: 0 };
      if (el) {
        el = muss(el, 'nah');
        // Lage in Punkten der Kamera-Ebene (ohne ihre eigene Fahrt) und ihr Platz in der Szene.
        const M = beiZeit(tl, at + d, () => {
          const L = sichtbar(lage(el), 'nah');
          if (K === root) return { c: [L.x + L.b / 2, L.y + L.h / 2], g: [L.b, L.h], o: [0, 0], f: [api.W, api.H] };
          const st = stand(K), Lk = lage(K);
          return { c: [(L.x + L.b / 2 - Lk.x) / st.z, (L.y + L.h / 2 - Lk.y) / st.z], g: [L.b / st.z, L.h / st.z], o: [Lk.x - st.x, Lk.y - st.y], f: [K.offsetWidth || api.W, K.offsetHeight || api.H] };
        });
        let z = clamp(zahl(o.zoom, 2.4), 1, 12);
        if (o.passen !== false) z = Math.max(1, Math.min(z, (0.94 * api.W) / Math.max(1, M.g[0]), (0.94 * api.H) / Math.max(1, M.g[1])));
        const f = Array.isArray(o.fokus) && o.fokus.length === 2 ? o.fokus.map((v) => zahl(v, 0)) : [api.W / 2, api.H / 2];
        let x = f[0] - M.o[0] - M.c[0] * z, y = f[1] - M.o[1] - M.c[1] * z;
        // Rand: das Bild bleibt voll (kein leerer Streifen neben der Kamera-Ebene).
        if (o.rand !== false) {
          x = Math.min(-M.o[0], Math.max(api.W - M.o[0] - M.f[0] * z, x));
          y = Math.min(-M.o[1], Math.max(api.H - M.o[1] - M.f[1] * z, y));
        }
        ziel = { z, x, y };
      }
      kamFahrt(tl, K, von, ziel, at, d, o.ease || 'power3.inOut');
      const u = zahl(o.unschaerfe, 2);
      if (u > 0) {
        tl.fromTo(K, { filter: 'blur(0px)' }, { filter: `blur(${u}px)`, duration: d / 2, ease: 'power2.in', immediateRender: false }, at)
          .fromTo(K, { filter: `blur(${u}px)` }, { filter: 'blur(0px)', duration: d / 2, ease: 'power2.out', immediateRender: false }, at + d / 2);
      }
      return ziel.z;
    },

    // Finger tippt in der App (ohne Zeiger): ein heller Druckpunkt wie bei Bildschirmaufnahmen wächst und verblasst,
    // das Ziel gibt kurz nach und hellt auf. Der Punkt sitzt im Ziel und folgt ihm (Handy, Kamera, gehobene Karte).
    tippen(tl, ziel, at = 0, o = {}) {
      zeit(tl, 'tippen'); ziel = muss(ziel, 'tippen');
      const ohneInhalt = (n) => n.namespaceURI === 'http://www.w3.org/2000/svg' || /^(IMG|INPUT|CANVAS|VIDEO|BR|HR)$/.test(n.tagName);
      let wirt = ziel;
      while (wirt && ohneInhalt(wirt)) wirt = wirt.parentElement;
      if (!wirt) throw new Error('api.vorlage.tippen: Ziel ohne Platz für den Druckpunkt.');
      if (getComputedStyle(wirt).position === 'static') wirt.style.position = 'relative';
      const m = Math.min(wirt.offsetWidth, wirt.offsetHeight);
      const g = zahl(o.groesse, m > 0 ? clamp(m * 1.25, 40, 110) : 56);
      const p = document.createElement('div');
      p.style.cssText = `position:absolute;left:${(zahl(o.x, 0.5) * 100).toFixed(1)}%;top:${(zahl(o.y, 0.5) * 100).toFixed(1)}%;width:${g}px;height:${g}px;margin:${(-g / 2).toFixed(1)}px 0 0 ${(-g / 2).toFixed(1)}px;border-radius:50%;pointer-events:none;z-index:${o.z ?? 30};visibility:hidden;background:radial-gradient(circle,rgba(255,255,255,.5) 0 40%,rgba(255,255,255,.18) 41% 64%,rgba(255,255,255,0) 66%);box-shadow:0 0 0 1.5px rgba(255,255,255,.4)`;
      wirt.appendChild(p);
      // Startzustand ab 0 fest setzen: beim Zurückspulen stellt GSAP sonst den Zustand vor dem ersten Abspielen her.
      tl.set(p, { scale: 0.35, autoAlpha: 0 }, 0)
        .fromTo(p, { scale: 0.35, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.12, ease: 'power2.out', immediateRender: false }, at)
        .to(p, { scale: 1.7, autoAlpha: 0, duration: 0.42, ease: 'power2.out' }, at + 0.18)
        .to(ziel, { scale: o.druck ?? 0.92, filter: 'brightness(1.35)', duration: 0.09, ease: 'power2.in' }, at)
        .to(ziel, { scale: 1, filter: 'brightness(1)', duration: 0.24, ease: 'power2.out' }, at + 0.1);
      return p;
    },

    // Eine Karte (oder ein anderes Element) der App hebt sich aus dem Handy und schwebt als eigene Ebene darüber
    // (Perspektive, Schatten, Lichtstreifen), das Handy tritt zurück (dunkler, leicht unscharf); an ihrem Platz
    // bleibt ein graviertes Loch. Mit bis kehrt sie zurück. Ihr Inhalt bleibt dieselbe App (h.bezahlt wirkt weiter).
    // Gibt (l) => {} zurück; die Szene ruft es nach jedem Bild selbst auf.
    heraus(el, o = {}) {
      const n = muss(el, 'heraus');
      const b = buehne(n, 'heraus'), e = ebene(n, b, 'heraus'), id = {};
      const ab = zahl(o.ab, 0), d = Math.max(0.05, zahl(o.dauer, 0.8)), bis = ende(o.bis), dz = Math.max(0.05, zahl(o.zurueck, 0.7));
      const hoch = zahl(o.hoehe, 300), kipp = zahl(o.kippen, 12), gross = zahl(o.groesse, 1.12), unsch = zahl(o.unschaerfe, 4);
      const vers = Array.isArray(o.versatz) ? o.versatz.map((v) => zahl(v, 0)) : [0, 0];
      const rein = G.parseEase(o.ease || 'expo.out'), raus = G.parseEase('power3.inOut'), weich = G.parseEase('power2.inOut');
      let streif = null;
      if (o.glanz !== false) {
        streif = document.createElement('div');
        streif.style.cssText = 'position:absolute;top:-30%;bottom:-30%;left:0;width:40%;pointer-events:none;z-index:9;mix-blend-mode:screen;visibility:hidden;background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.26) 50%,rgba(255,255,255,0));transform:rotate(16deg)';
        if (getComputedStyle(n).position === 'static') n.style.position = 'relative';
        n.appendChild(streif);
      }
      const f = (l) => {
        const k = phase(l, ab, d, bis, dz, rein, raus), h = huegel(l, ab, d, bis, dz);
        e.setze(k, { z: hoch * k, dx: vers[0] * k, dy: vers[1] * k, rx: kipp * h, ry: -kipp * 0.4 * h, s: 1 + (gross - 1) * k, schatten: 60 });
        b.tief.set(id, { t: o.hinten === false ? 0 : k, blur: unsch });
        b.setzen();
        if (streif) {
          const g = (l - ab - d * 0.3) / 0.8;
          streif.style.visibility = g > 0 && g < 1 ? 'visible' : 'hidden';
          if (g > 0 && g < 1) streif.style.left = (-50 + 200 * weich(g)).toFixed(2) + '%';
        }
      };
      f.el = n; f.platz = e.platz; f.ebene = e.huelle;
      return jedesBild(f);
    },

    // Explosionsansicht: das Handy kippt in den Raum, die Elemente (h.karten, h.kopf …) heben sich als Stufen
    // übereinander (abstand px je Stufe, in Leserichtung höher), mit bis legen sie sich zurück. Gibt (l) => {} zurück;
    // die Szene ruft es nach jedem Bild selbst auf. Nur Elemente im Fluss der Seite (keine Tab-Leiste).
    auffaechern(els, o = {}) {
      const a = liste(els);
      if (!a.length) throw new Error('api.vorlage.auffaechern: keine Elemente.');
      a.forEach((n) => muss(n, 'auffaechern'));
      const b = buehne(a[0], 'auffaechern');
      if (a.some((n) => buehne(n, 'auffaechern') !== b)) throw new Error('api.vorlage.auffaechern: alle Elemente aus demselben Handy.');
      const es = a.map((n) => ebene(n, b, 'auffaechern')), id = {};
      const ab = zahl(o.ab, 0), d = Math.max(0.05, zahl(o.dauer, 1.1)), bis = ende(o.bis), dz = Math.max(0.05, zahl(o.zurueck, 0.8));
      const abstand = zahl(o.abstand, 70), staffel = Math.max(0, zahl(o.staffel, 0.06));
      const kp = o.kippen;
      const kx = typeof kp === 'number' ? kp : zahl(kp && kp.x, 50), ky = typeof kp === 'number' ? 0 : zahl(kp && kp.y, 0), kz = typeof kp === 'number' ? -kp * 0.6 : zahl(kp && kp.z, -30);
      const rein = G.parseEase(o.ease || 'power3.inOut'), raus = G.parseEase('power3.inOut');
      const f = (l) => {
        const K = phase(l, ab, d, bis, dz, rein, raus);
        b.kipp.set(id, { x: kx * K, y: ky * K, z: kz * K });
        es.forEach((e, i) => {
          const s = i * staffel, k = phase(l, ab + s, d, bis + s, dz, rein, raus);
          e.setze(k, { z: abstand * (i + 1) * k, schatten: 40 });
        });
        b.tief.set(id, { t: K * 0.5, blur: 0 });
        b.setzen();
      };
      f.els = a;
      return jedesBild(f);
    },

    // Karten, Kacheln, Listen setzen sich nacheinander an ihren Platz (Blende und kurzer Weg, ohne Überschwingen).
    raster(tl, els, at = 0, o = {}) {
      zeit(tl, 'raster');
      const a = liste(els);
      if (!a.length) throw new Error('api.vorlage.raster: keine Elemente.');
      const weg = o.weg ?? 40, rich = o.richtung || 'hoch';
      const v = rich === 'links' ? { x: weg } : rich === 'rechts' ? { x: -weg } : { y: rich === 'runter' ? -weg : weg };
      tl.from(a, { ...v, autoAlpha: 0, duration: o.dauer ?? 0.45, ease: o.ease || 'power3.out', stagger: { each: o.staffel ?? 0.06, from: o.von || 'start', ...(o.grid ? { grid: o.grid } : {}) } }, at);
    },

    // SVG-Strich zeichnet sich, geschlossene Formen füllen sich danach (Unterschrift, Haken, Logo, Skizze).
    strich(tl, pfade, at = 0, o = {}) {
      zeit(tl, 'strich');
      const a = liste(pfade);
      if (!a.length) throw new Error('api.vorlage.strich: keine Pfade.');
      const d = o.dauer ?? 1;
      tl.fromTo(a, { drawSVG: '0% 0%' }, { drawSVG: '0% 100%', duration: d, ease: o.ease || 'power2.inOut', stagger: o.staffel ?? 0.12 }, at);
      if (o.fuellen) tl.fromTo(a, { fillOpacity: 0 }, { fillOpacity: 1, duration: 0.3, ease: 'power1.out', stagger: o.staffel ?? 0.12 }, at + d * 0.85);
    }
  };
};
