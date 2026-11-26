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
    // Lage wird gemessen: im ersten Bild aufrufen. Bewegt die ganze Szene (root).
    durchflug(tl, el, at = 0, o = {}) {
      zeit(tl, 'durchflug'); el = muss(el, 'durchflug');
      const L = lage(el), cx = L.x + L.b / 2, cy = L.y + L.h / 2;
      const s = Math.max(api.W / Math.max(1, L.b), api.H / Math.max(1, L.h)) * (o.reserve ?? 1.25);
      root.style.transformOrigin = `${cx.toFixed(1)}px ${cy.toFixed(1)}px`;
      const d = o.dauer ?? 0.5;
      tl.fromTo(root, { scale: 1, x: 0, y: 0 }, { scale: s, x: api.W / 2 - cx, y: api.H / 2 - cy, duration: d, ease: `expoScale(1, ${s.toFixed(2)}, power2.in)` }, at);
      if (o.unschaerfe !== false) tl.fromTo(root, { filter: 'blur(0px)' }, { filter: `blur(${o.unschaerfe ?? 6}px)`, duration: d * 0.6, ease: 'power2.in', immediateRender: false }, at + d * 0.4);
      return s;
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
