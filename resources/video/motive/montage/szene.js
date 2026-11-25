return lazy(() => {
  const bg = $('.bg'), clkB = $('.clk'), clk = $('.clk .t'), cam = $('.cam'), box = $('.woerter');
  const W = P.woerter, n = W.length, step = 0.38, at = W.map((_, i) => i * step).concat([n * step]);
  W.forEach((w) => { const r = document.createElement('div'); r.className = 'row'; const s = document.createElement('span'); s.className = 'wd'; s.textContent = w; r.appendChild(s); box.appendChild(r); });
  const ws = $$('.wd'), st = $('.stress'), rgb = $$('.rgb');
  ws.forEach((w) => api.fuellen(w, 960, 330));
  api.fuellen(st, 980, 260);
  const R = P.farbe;
  const bgc = ['#000', R, '#F2EFE8', '#000', R, '#F2EFE8', '#000'], fg = ['#fff', '#000', '#000', R, '#fff', '#000', '#fff'];
  const tl = api.zeitleiste();
  const ein = [
    (w, t) => tl.fromTo(w, { scale: 2.4 }, { scale: 1, duration: 0.3, ease: 'expo.out' }, t),
    (w, t) => tl.fromTo(w, { x: 1300 }, { x: 0, duration: 0.26, ease: 'expo.out' }, t),
    (w, t) => tl.fromTo(api.zerlegen(w, 'c'), { y: (k) => (k % 2 ? 420 : -420) }, { y: 0, duration: 0.26, ease: 'expo.out', stagger: 0.018 }, t),
    (w, t) => tl.fromTo(w, { y: -1400, rotation: -9 }, { y: 0, rotation: 0, duration: 0.28, ease: 'expo.out' }, t),
    (w, t) => tl.fromTo(w, { scale: 0.25, rotation: 8 }, { scale: 1, rotation: 0, duration: 0.3, ease: 'expo.out' }, t)
  ];
  ws.forEach((w, i) => {
    tl.set(ws, { autoAlpha: 0 }, at[i]).set(w, { autoAlpha: 1 }, at[i]).set(bg, { backgroundColor: bgc[i % 7] }, at[i]).set([w, clkB], { color: fg[i % 7] }, at[i]);
    if (P.uhr[i]) tl.set(clk, { textContent: P.uhr[i] }, at[i]).fromTo(clk, { y: -34 }, { y: 0, duration: 0.12, ease: 'power3.out' }, at[i]);
    ein[i % ein.length](w, at[i]);
  });
  const s0 = at[n];
  tl.set(ws, { autoAlpha: 0 }, s0).set(st, { autoAlpha: 1 }, s0).set(bg, { backgroundColor: '#000' }, s0).set(clkB, { color: 'rgba(255,255,255,.55)' }, s0);
  if (P.uhr[n]) tl.set(clk, { textContent: P.uhr[n] }, s0);
  tl.fromTo(st, { scale: 3.2 }, { scale: 1, duration: 0.22, ease: 'power4.out' }, s0)
    .fromTo(rgb, { opacity: 0.85 }, { opacity: 0, duration: 0.9, ease: 'power2.out' }, s0 + 0.05)
    .to(st, { scale: 1.06, duration: 1.3, ease: 'none' }, s0 + 0.22)
    .to(bg, { backgroundColor: '#140404', duration: 1.2, ease: 'none' }, s0 + 0.2)
    .to($('.dip'), { opacity: 0.45, duration: 0.05 }, api.dauer - 0.12);
  const mb = api.bewegt(tl, [...ws, st], 0.6);
  const fk = api.funken({ farbe: R, anzahl: 90, seed: 11 });
  return (l) => {
    mb(l);
    const s = l - s0;
    const w = api.wackeln(l, s > 0 ? Math.max(0.15, 1.6 * Math.exp(-s * 2.2)) : 0.5);
    cam.style.transform = `translate(${w.x.toFixed(1)}px,${w.y.toFixed(1)}px) rotate(${w.r.toFixed(2)}deg)`;
    const j = s > 0 ? Math.exp(-s * 2.5) : 0;
    rgb[0].style.transform = `translate(${(-14 * j + Math.sin(l * 63) * 6 * j).toFixed(1)}px,0)`;
    rgb[1].style.transform = `translate(${(14 * j + Math.cos(l * 57) * 6 * j).toFixed(1)}px,0)`;
    fk(l, s > 0 ? api.clamp(s * 2.2) : 0);
  };
});
