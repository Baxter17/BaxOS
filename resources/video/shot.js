// Aufnahme eines Canvas-Elements: Inhalt setzen, Bildnummer als Marke unten links (wie bei der Videovorlage).
(() => {
  const mark = document.getElementById('mark');
  for (let b = 0; b < 16; b++) mark.appendChild(document.createElement('i'));
  const bits = [...mark.children];
  window.__mark = (n) => bits.forEach((x, b) => { x.style.background = (n >> b) & 1 ? '#fff' : '#000'; });
  window.__shot = async (o) => {
    document.getElementById('bx-style').textContent = o.css;
    const root = document.getElementById('bx-root');
    root.style.width = o.w + 'px';
    root.style.height = o.h + 'px';
    document.documentElement.style.zoom = String(o.zoom);
    // Marke in Bildpunkten: 16 px je Bit im fertigen Bild, unabhängig vom Gerätefaktor.
    bits.forEach((x) => { x.style.width = 16 / o.scale + 'px'; });
    root.innerHTML = o.html;
    await Promise.all([...root.querySelectorAll('img')].map((im) => im.decode().catch(() => undefined)));
    await document.fonts.ready;
    return true;
  };
})();
