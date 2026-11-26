// Text verwürfeln wie ein Decoder, deterministisch aus der Zeit (api.verwuerfeln): links stehen die fertigen Zeichen,
// rechts wechseln Zufallszeichen (tempo Wechsel je Sekunde). Leer- und Satzzeichen bleiben stehen. Der Zufall hängt
// an Zeit, Zieltext und seed, nie an der Reihenfolge der Bilder. Vor start flackert der ganze Text (außer mit vorher).
window.baxVerwuerfeln = (n, ziel, o = {}) => {
  const text = [...String(ziel ?? '')];
  const zeichen = [...String(o.zeichen || (/^[\d\s.,%€+-]+$/.test(String(ziel ?? '')) ? '0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'))];
  const zahl = (v, d) => { const x = Number(v); return Number.isFinite(x) ? x : d; };
  const start = zahl(o.start, 0), dauer = Math.max(0.05, zahl(o.dauer, 0.8)), tempo = Math.max(1, zahl(o.tempo, 24));
  // Startwert aus Zieltext und seed: zwei Zahlen gleicher Länge würfeln nicht im Gleichschritt.
  let h = (zahl(o.seed, 0) * 2654435761) >>> 0;
  for (const c of String(ziel ?? '')) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0;
  const fest = (c) => !/[\p{L}\p{N}]/u.test(c);
  let alt = null;
  return (l) => {
    let s;
    if (l < start && o.vorher != null) s = String(o.vorher);
    else {
      const k = Math.min(1, Math.max(0, (l - start) / dauer)), fertig = Math.floor(k * text.length + 1e-9);
      let a = (Math.imul(Math.floor(Math.max(0, l) * tempo) + 1, 0x9e3779b1) ^ h) >>> 0;
      const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      s = text.map((c, i) => (i < fertig || fest(c) ? c : zeichen[Math.floor(r() * zeichen.length)])).join('');
    }
    if (s !== alt) { n.textContent = s; alt = s; }
    return s;
  };
};
