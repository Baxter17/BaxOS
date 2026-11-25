return lazy(() => {
  const hero = $('.hero'), wrap = $('.wrap'), disc = $('.disc'), sub = $('.sub');
  disc.style.background = P.farbe;
  const cs = api.zerlegen(hero, 'c');
  api.fuellen(hero, 900, 300);
  // Durch das erste O (oder die Null), sonst durch den Schlusspunkt, sonst durch die Mitte des Worts.
  let k = cs.findIndex((c) => /[OoÖö0]/.test(c.textContent)), art = 'o';
  if (k < 0) { k = cs.findIndex((c) => c.textContent === '.'); art = 'punkt'; }
  // Weder O noch Punkt: der Punkt in Akzentfarbe sitzt hinter dem letzten Buchstaben (wie ein Schlusspunkt).
  if (k < 0) { k = cs.length - 1; art = 'danach'; }
  const o = cs[k], fs = parseFloat(hero.style.fontSize);
  const cx = hero.offsetLeft + o.offsetLeft + (art === 'danach' ? o.offsetWidth + fs * 0.14 : o.offsetWidth / 2 + (art === 'punkt' ? fs * 0.02 : 0));
  const cy = hero.offsetTop + o.offsetTop + o.offsetHeight * (art === 'o' ? 0.5 : 0.765);
  const r = fs * (art === 'o' ? 0.2 : 0.14);
  Object.assign(disc.style, { left: cx - r + 'px', top: cy - r + 'px', width: 2 * r + 'px', height: 2 * r + 'px', zIndex: art === 'o' ? 1 : 3 });
  const tl = api.zeitleiste();
  tl.fromTo(cs, { scale: 1.9, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.24, ease: 'power4.out', stagger: 0.025 }, 0)
    .fromTo(disc, { scale: 0 }, { scale: 1, duration: 0.3, ease: 'back.out(1.6)' }, 0.18);
  if (P.zeile) api.blurEin(tl, api.zerlegen(sub, 'w'), 0.32);
  const z0 = Math.max(0.6, api.dauer - 0.6);
  tl.set(wrap, { transformOrigin: `${cx}px ${cy}px` }, 0)
    .to(wrap, { scale: 64, duration: 0.6, ease: 'power3.in' }, z0)
    .to(sub, { opacity: 0, duration: 0.12 }, z0);
  const mb = api.bewegt(tl, cs, 0.5), mz = api.bewegt(tl, [wrap], 0.06);
  return (l) => { mb(l); mz(l); };
});
