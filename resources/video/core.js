// Gemeinsame Bausteine, übernommen aus lib/core.js des Brag-Kits von Thomas: Easing, Whip-Pan, Caption-Pops.
// Jeder Frame ist eine reine Funktion der Zeit. Die Übergänge selbst schießen nicht über; Überschwingen für Akzente
// gibt es in freien Szenen über die Kurven akzent und einrasten (scenes.js).
window.K = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  const prog = (t, a, b) => clamp((t - a) / (b - a));
  const eOut = (k) => 1 - Math.pow(1 - k, 3);
  const eIn = (k) => k * k * k;
  const eInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const W = 1080;

  // Übergänge: beide Szenen bewegen sich gemeinsam um den Schnitt (T Sekunden), ohne Überschwingen.
  // zoom: alte Szene wächst und blendet aus, neue kommt leicht vergrößert scharf. schieben: Push nach oben.
  // kreis: neue Szene öffnet sich als Kreis. wisch: schneller seitlicher Wisch mit Unschärfe in Laufrichtung.
  // Neu nach dem Motion-Leitfaden von HyperFrames (HeyGen, Apache-2.0), mit Bildwechsel genau am Schnitt (HART):
  // durchflug (Kamera fliegt durch das Bild in die nächste Szene), blitz (Überbelichtung, Weiß am Schnitt),
  // lichtleck (warmer Lichteinfall über dem Schnitt), fokus (Unschärfe hinaus, Schärfe herein), abblende (3 Bilder
  // dunkler, dann harter Schnitt). whip-hoch/-runter/-rechts: wie wisch, in andere Richtung.
  const T = { zoom: 0.5, schieben: 0.55, kreis: 0.6, wisch: 0.28, schnitt: 0, durchflug: 0.7, blitz: 0.7, lichtleck: 0.9, fokus: 0.6, abblende: 0.1, 'whip-hoch': 0.3, 'whip-runter': 0.3, 'whip-rechts': 0.3 };
  // HART: Bildwechsel genau am Schnitt, nie zwei Szenen übereinander. Darum bleibt die Deckkraft 1 (sonst scheint die
  // schwarze Bühne durch) und die neue Szene ist nie kleiner als das Bild (sonst sieht man ihren Rand als Kasten).
  const HART = new Set(['durchflug', 'blitz', 'lichtleck', 'fokus', 'abblende']);
  // Editor-Stil „dynamisch“: alle Übergänge kürzer.
  const tempo = (f) => { for (const k of Object.keys(T)) if (k !== 'abblende') T[k] = T[k] * f; };
  const eIO = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const eExpo = (k) => (k >= 1 ? 1 : 1 - Math.pow(2, -10 * k));
  // Unschärfe in Laufrichtung (Whip) braucht einen SVG-Filter je Szene.
  const richtung = new WeakMap();
  let rN = 0;
  const richtungsFilter = (el) => {
    let f = richtung.get(el);
    if (f) return f;
    let svg = document.getElementById('ue-filter');
    if (!svg) { svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.id = 'ue-filter'; svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute'; document.body.appendChild(svg); }
    const fl = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
    const id = 'ue-r' + rN++;
    fl.setAttribute('id', id); fl.setAttribute('x', '-20%'); fl.setAttribute('y', '-20%'); fl.setAttribute('width', '140%'); fl.setAttribute('height', '140%');
    fl.setAttribute('color-interpolation-filters', 'sRGB');
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'feGaussianBlur');
    g.setAttribute('stdDeviation', '0 0'); g.setAttribute('edgeMode', 'duplicate');
    fl.appendChild(g); svg.appendChild(fl);
    f = { id, g };
    richtung.set(el, f);
    return f;
  };
  // Länge eines Übergangs: eigene Länge der Szene (uebergangDauer), außer bei festen Schnitten (schnitt, abblende).
  const laenge = (art, eigen) => (art === 'schnitt' || art === 'abblende' || !(eigen > 0) ? T[art] || 0 : eigen);
  function shot(el, t, a, b, enter, exit, H, dIn, dOut) {
    const ti = laenge(enter, dIn), to = laenge(exit, dOut);
    const hi = HART.has(enter), ho = HART.has(exit);
    // Harte Übergänge: die neue Szene erscheint erst am Schnitt, die alte endet genau dort.
    const inS = hi ? a : a - ti / 2, outE = ho ? b : b + to / 2;
    const vis = t >= inS && t < outE;
    el.style.display = vis ? 'block' : 'none';
    if (!vis) return false;
    let x = 0, y = 0, s = 1, o = 1, blur = 0, bx = 0, by = 0, hell = 1, clip = 'none', z = 1;
    if (ti && t < a + ti / 2) {
      const k = hi ? prog(t, a, a + ti / 2) : eIO(prog(t, inS, a + ti / 2));
      z = 2;
      if (enter === 'zoom') { s *= lerp(1.12, 1, k); o *= k; }
      else if (enter === 'schieben') { y += (1 - k) * H; }
      else if (enter === 'kreis') { clip = `circle(${(k * 75).toFixed(2)}% at 50% 55%)`; s *= lerp(1.08, 1, k); }
      else if (enter === 'wisch') { x += (1 - k) * W; bx += (1 - k) * 40; }
      else if (enter === 'whip-rechts') { x -= (1 - k) * W; bx += (1 - k) * 40; }
      else if (enter === 'whip-hoch') { y += (1 - k) * H; by += (1 - k) * 40; }
      else if (enter === 'whip-runter') { y -= (1 - k) * H; by += (1 - k) * 40; }
      else if (enter === 'durchflug') { const e = eExpo(k); s *= lerp(1.35, 1, e); blur += (1 - e) * 14; }
      else if (enter === 'blitz') { const e = 1 - Math.pow(1 - k, 2); hell *= lerp(2.4, 1, e); s *= lerp(1.04, 1, e); }
      else if (enter === 'lichtleck') { const e = 1 - Math.pow(1 - k, 2); hell *= lerp(1.45, 1, e); }
      else if (enter === 'fokus') { const e = 1 - Math.pow(1 - k, 2); blur += (1 - e) * 16; s *= lerp(1.05, 1, e); }
    }
    if (to && t > b - to / 2) {
      const k = ho ? prog(t, b - to / 2, b) : eIO(prog(t, b - to / 2, outE));
      z = 1;
      if (exit === 'zoom') { s *= lerp(1, 1.18, k); o *= 1 - k; }
      else if (exit === 'schieben') { y -= k * H * 0.35; o *= 1 - k * 0.6; }
      else if (exit === 'kreis') { s *= lerp(1, 0.94, k); o *= 1 - k * 0.5; }
      else if (exit === 'wisch') { x -= k * W; bx += k * 40; }
      else if (exit === 'whip-rechts') { x += k * W; bx += k * 40; }
      else if (exit === 'whip-hoch') { y -= k * H; by += k * 40; }
      else if (exit === 'whip-runter') { y += k * H; by += k * 40; }
      else if (exit === 'durchflug') { const e = k * k * k; s *= lerp(1, 2.6, e); blur += e * 14; }
      else if (exit === 'blitz') { const e = k * k; hell *= lerp(1, 3, e); s *= lerp(1, 1.06, e); }
      else if (exit === 'lichtleck') { hell *= lerp(1, 1.5, k * k); }
      else if (exit === 'fokus') { const e = k * k; blur += e * 16; s *= lerp(1, 1.05, e); }
    }
    // abblende: die letzten 3 Bilder (60 fps) vor dem Schnitt 40 % dunkler, in Bildern gerechnet statt in Sekunden.
    if (exit === 'abblende' && t >= b - 3 / 60 - 1e-6) hell *= 0.6;
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${s.toFixed(4)})`;
    el.style.opacity = o.toFixed(3);
    el.style.clipPath = clip;
    el.style.zIndex = String(z);
    const f = [];
    if (bx > 0.3 || by > 0.3) { const r = richtungsFilter(el); r.g.setAttribute('stdDeviation', `${bx.toFixed(1)} ${by.toFixed(1)}`); f.push(`url(#${r.id})`); }
    if (blur > 0.3) f.push(`blur(${blur.toFixed(1)}px)`);
    if (Math.abs(hell - 1) > 0.005) f.push(`brightness(${hell.toFixed(3)})`);
    el.style.filter = f.length ? f.join(' ') : 'none';
    return true;
  }
  // Licht über dem Schnitt (blitz, lichtleck): Stärke 0 … 1 zur Zeit t für einen Schnitt bei c.
  const licht = (art, t, c, eigen) => {
    const d = laenge(art, eigen);
    if (!d || t < c - d / 2 || t > c + d / 2) return 0;
    if (t <= c) { const k = prog(t, c - d / 2, c); return art === 'blitz' ? Math.pow(prog(k, 0.2, 1), 2) : k * k; }
    const k = prog(t, c, c + d / 2);
    return Math.pow(1 - k, 2);
  };
  // Gestaffelte Pops für Caption-Zeilen (.eb, .ln) oder Wörter (.w).
  function cap(root, t, tIn, sel = '.eb, .ln', step = 0.08, dur = 0.3, dy = 46) {
    $$(sel, root).forEach((p, i) => {
      const k = prog(t, tIn + i * step, tIn + i * step + dur), e = eOut(k);
      p.style.opacity = clamp(k * 2.2).toFixed(3);
      p.style.transform = `translateY(${((1 - e) * dy).toFixed(1)}px) scale(${lerp(1.06, 1, e).toFixed(4)})`;
      p.style.transformOrigin = '0 100%';
      p.style.filter = k < 1 ? `blur(${((1 - e) * 12).toFixed(1)}px)` : 'none';
    });
  }
  const rise = (el, t, a, d = 0.3, dy = 40) => {
    const k = eOut(prog(t, a, a + d));
    el.style.opacity = k.toFixed(3);
    el.style.transform = `translateY(${((1 - k) * dy).toFixed(1)}px)`;
    return k;
  };
  // Einschlag ohne Überschwingen: groß und unscharf → scharf.
  const slam = (el, t, a, d = 0.24, from = 1.8) => {
    const k = prog(t, a, a + d), e = eOut(k);
    el.style.opacity = clamp(k * 2.5).toFixed(3);
    el.style.transform = `scale(${lerp(from, 1, e).toFixed(4)})`;
    el.style.filter = k < 1 ? `blur(${((1 - e) * 16).toFixed(1)}px)` : 'none';
    return k;
  };
  const de = (n, d = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
  return { $, $$, clamp, lerp, prog, eOut, eIn, eInOut, shot, licht, dauer: (art, eigen) => laenge(art, eigen), cap, rise, slam, de, tempo };
})();
