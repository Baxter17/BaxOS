// Gemeinsame Bausteine, übernommen aus lib/core.js des Brag-Kits von Thomas: Easing, Whip-Pan, Caption-Pops.
// Jeder Frame ist eine reine Funktion der Zeit. Kein Überschwingen (Brandbook §8).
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
  // kreis: neue Szene öffnet sich als Kreis. wisch: schneller seitlicher Wisch mit leichter Unschärfe.
  const T = { zoom: 0.5, schieben: 0.55, kreis: 0.6, wisch: 0.28, schnitt: 0 };
  // Editor-Stil „dynamisch“: alle Übergänge kürzer.
  const tempo = (f) => { for (const k of Object.keys(T)) T[k] = T[k] * f; };
  const eIO = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  function shot(el, t, a, b, enter, exit, H) {
    const ti = T[enter] || 0, to = T[exit] || 0;
    const inS = a - ti / 2, outE = b + to / 2;
    const vis = t >= inS && t < outE;
    el.style.display = vis ? 'block' : 'none';
    if (!vis) return false;
    let x = 0, y = 0, s = 1, o = 1, blur = 0, clip = 'none', z = 1;
    if (ti && t < a + ti / 2) {
      const k = eIO(prog(t, inS, a + ti / 2));
      z = 2;
      if (enter === 'zoom') { s *= lerp(1.12, 1, k); o *= k; }
      else if (enter === 'schieben') { y += (1 - k) * H; }
      else if (enter === 'kreis') { clip = `circle(${(k * 75).toFixed(2)}% at 50% 55%)`; s *= lerp(1.08, 1, k); }
      else if (enter === 'wisch') { x += (1 - k) * W; blur += (1 - k) * 22; }
    }
    if (to && t > b - to / 2) {
      const k = eIO(prog(t, b - to / 2, outE));
      z = 1;
      if (exit === 'zoom') { s *= lerp(1, 1.18, k); o *= 1 - k; }
      else if (exit === 'schieben') { y -= k * H * 0.35; o *= 1 - k * 0.6; }
      else if (exit === 'kreis') { s *= lerp(1, 0.94, k); o *= 1 - k * 0.5; }
      else if (exit === 'wisch') { x -= k * W; blur += k * 22; }
    }
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${s.toFixed(4)})`;
    el.style.opacity = o.toFixed(3);
    el.style.clipPath = clip;
    el.style.zIndex = String(z);
    el.style.filter = blur > 0.3 ? `blur(${blur.toFixed(1)}px)` : 'none';
    return true;
  }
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
  return { $, $$, clamp, lerp, prog, eOut, eIn, eInOut, shot, cap, rise, slam, de, tempo };
})();
