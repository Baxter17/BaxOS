return lazy(() => {
  const E = 'expo.out';
  root.style.setProperty('--akzent', P.farbe);
  const dev = $('.dev'), q = $('.q'), hero = $('.hero');
  const O = P.objekte, n = O.length;
  const eur2 = (v) => v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  // Daten des Motivs in die App schreiben
  const kopfSub = $('.spalte > .kopf span span'); if (kopfSub) kopfSub.textContent = 'Abrechnung ' + P.jahr;
  const jahrKnopf = $('.leiste .taste'); if (jahrKnopf && jahrKnopf.firstChild) jahrKnopf.firstChild.textContent = P.jahr;
  const frist = $('.leiste > span'); if (frist && frist.lastChild) frist.lastChild.textContent = P.frist;
  $$('.nkz').forEach((r, i) => {
    if (i >= n) return void r.remove();
    const t = r.querySelectorAll(':scope > span')[1].children, b = r.querySelector('.num');
    t[0].textContent = O[i].name; t[1].textContent = O[i].ort; b.textContent = eur2(O[i].betrag);
    if (i === n - 1) r.style.borderBottom = 'none';
  });
  const ob = $('.ob > div'); if (ob) ob.textContent = n + (n === 1 ? ' OBJEKT' : ' OBJEKTE');
  const erg = P.vorauszahlungen - P.kosten;
  $('.k2-s').textContent = P.einheiten + ' Einheiten · ' + n + ' Objekte';
  $('.k3').textContent = eur2(Math.abs(erg)); $('.k3-s').textContent = erg >= 0 ? 'Guthaben Mieter' : 'Nachzahlung Mieter';
  const pille = $('.pille'); if (pille && pille.lastChild) pille.lastChild.textContent = P.knopf;
  const toast = $('.toast'); if (toast && toast.lastChild) toast.lastChild.textContent = n + ' ' + P.meldung;
  const teile = [$('.spalte > .kopf'), $('.spalte > .leiste'), $('.kz'), $('.ob'), pille];
  const zeilen = $$('.nkz'), cO = $$('.c-o'), cG = $$('.c-g'), ring = $('.ring-f');
  const k4 = $('.k4'), k4s = $('.k4-s'), k1 = $('.k1'), k2 = $('.k2'), U = 157.08;
  const D = api.dauer, T0 = 1.3, dt = 0.32, tE = T0 + (n - 1) * dt, tK = tE + 0.5;
  const tl = api.zeitleiste();
  tl.fromTo(dev, { y: 2600 }, { y: 0, duration: 0.6, ease: E }, 0)
    .fromTo(dev, { rotationY: 6 }, { rotationY: -5, duration: D, ease: 'none' }, 0)
    .fromTo(teile, { opacity: 0, y: 26, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 0.45, ease: E, stagger: 0.06 }, 0.18);
  if (P.frage) tl.fromTo(api.zerlegen(q, 'w'), { opacity: 0, color: '#5b6478' }, { opacity: 1, color: '#e9edf5', duration: 0.12, stagger: 0.08 }, 0.3);
  api.blurEin(tl, api.zerlegen(hero, 'w'), 0.5, 0.08);
  api.fuellen(hero, 1000, 150);
  tl.set(cO[0], { opacity: 0 }, 0).set(cG[0], { opacity: 1 }, 0);
  for (let i = 1; i < n; i++) {
    const t = T0 + (i - 1) * dt;
    tl.to(cO[i], { opacity: 0, filter: 'blur(6px)', duration: 0.13, ease: 'power2.in' }, t)
      .fromTo(cG[i], { opacity: 0, scale: 0.7, filter: 'blur(6px)' }, { opacity: 1, scale: 1, filter: 'blur(0px)', duration: 0.3, ease: 'back.out(2)' }, t + 0.08)
      .fromTo(zeilen[i], { backgroundColor: 'rgba(48,209,88,0)' }, { backgroundColor: 'rgba(48,209,88,0.10)', duration: 0.12, yoyo: true, repeat: 1 }, t);
  }
  tl.fromTo(ring, { strokeDashoffset: U * (1 - 1 / n) }, { strokeDashoffset: 0, duration: Math.max(0.4, tE - T0 + 0.3), ease: 'power2.inOut' }, T0)
    .to($('.kz'), { scale: 1.05, y: -6, duration: 0.3, ease: 'back.out(1.6)' }, tE + 0.05)
    .to($('.kz'), { scale: 1, y: 0, duration: 0.35, ease: 'power3.out' }, tE + 0.45)
    .to(pille, { scale: 0.96, duration: 0.09, ease: 'power2.out' }, tK)
    .to(pille, { scale: 1, duration: 0.25, ease: 'back.out(2)' }, tK + 0.09)
    .fromTo(toast, { opacity: 0, y: -40, xPercent: -50, x: 0 }, { opacity: 1, y: 0, xPercent: -50, duration: 0.42, ease: 'back.out(1.5)' }, tK + 0.2)
    .to(dev, { scale: 0.55, y: 260, opacity: 0, duration: 0.36, ease: 'power3.in' }, D - 0.36);
  api.blurAus(tl, [...$$('.hero .w'), ...$$('.q .w')], D - 0.46);
  const mb = api.bewegt(tl, [dev], 0.5);
  const zaehle = (l, t0, a, b, d) => (l < t0 ? a : l > t0 + d ? b : api.lerp(a, b, g.parseEase('power3.out')((l - t0) / d)));
  return (l) => {
    mb(l);
    let m = 1; for (let i = 1; i < n; i++) if (l >= T0 + (i - 1) * dt + 0.08) m++;
    k4.textContent = m + ' von ' + n; k4s.textContent = m === n ? 'alle erstellt' : 'erstellt · ' + (n - m) + ' in Arbeit';
    k1.textContent = eur2(zaehle(l, 0.5, 0, P.kosten, 0.9)); k2.textContent = eur2(zaehle(l, 0.58, 0, P.vorauszahlungen, 0.9));
  };
});
