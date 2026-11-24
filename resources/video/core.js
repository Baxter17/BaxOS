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

  // Szene mit Whip-Pan rein/raus (beide Szenen laufen in dieselbe Richtung, mit Unschärfe).
  function shot(el, t, a, b, enter, exit) {
    let x = 0, blur = 0;
    const inS = enter === 'whip' ? a - 0.1 : a, outE = exit === 'whip' ? b + 0.1 : b;
    const vis = t >= inS && t < outE;
    if (enter === 'whip') { const k = eOut(prog(t, a - 0.1, a + 0.14)); x += (1 - k) * W; blur += (1 - k) * 36; }
    if (exit === 'whip') { const k = eIn(prog(t, b - 0.12, b + 0.1)); x -= k * W; blur += k * 36; }
    el.style.display = vis ? 'block' : 'none';
    el.style.transform = `translateX(${x.toFixed(1)}px)`;
    el.style.filter = blur > 0.3 ? `blur(${blur.toFixed(1)}px)` : 'none';
    return vis;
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
  return { $, $$, clamp, lerp, prog, eOut, eIn, eInOut, shot, cap, rise, slam, de };
})();
