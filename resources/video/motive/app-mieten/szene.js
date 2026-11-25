return lazy(() => {
  const E = 'expo.out';
  root.style.setProperty('--akzent', P.farbe);
  const bg = $('.bg'), dev = $('.dev'), spl = $('.splash'), logo = $('.splash .logo-gross'), sp = $('.spalte');
  const q = $('.q'), hero = $('.hero'), dim = $('.dim');
  bg.style.background = P.farbe;
  const kopf = $('.spalte > .kopf'), karten = [...sp.querySelectorAll(':scope > section, :scope > div > section')], tab = $('.tabbar');
  const om = karten[0], cash = karten.find((k) => k.textContent.includes('Cashflow'));
  const M = P.mieter, n = M.length;
  const eur = (v) => Math.round(v).toLocaleString('de-DE') + ' €';
  const summe = M.reduce((s, m) => s + m.betrag, 0);
  // Daten des Motivs in die App schreiben
  if (kopf && kopf.firstElementChild && kopf.firstElementChild.firstElementChild) kopf.firstElementChild.firstElementChild.textContent = P.datum;
  [...om.querySelectorAll('.graviert > div')].forEach((r, i) => {
    if (i >= n) return void r.remove();
    const m = M[i], z = r.children;
    z[0].textContent = m.name.split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
    const a = z[1].children[0].children, b = z[1].children[1].children;
    a[0].textContent = m.name; a[1].textContent = eur(m.betrag); b[0].textContent = m.objekt;
    if (i === n - 1) r.style.borderBottom = 'none';
  });
  const omRows = [...om.querySelectorAll('.graviert > div')];
  om.querySelector('.num').textContent = eur(summe);
  const rowsH = omRows.reduce((s, r) => s + r.offsetHeight, 0);
  // Ruhelage messen, schwebende Kopie der Karte anlegen
  const hr = root.getBoundingClientRect(), cr = om.getBoundingClientRect(), ms = api.massstab();
  const k = cr.width / ms / om.offsetWidth;
  const lift = document.createElement('div');
  lift.className = 'dark lift';
  lift.style.cssText = `position:absolute;left:0;top:0;width:${om.offsetWidth}px;transform-origin:0 0;z-index:7;color:var(--label)`;
  const card = om.cloneNode(true); lift.appendChild(card); $('.liftlage').appendChild(lift);
  const HAKEN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>';
  const paid = (host) => { const d = document.createElement('div'); d.className = 'paid'; d.innerHTML = '<span class="pk">' + HAKEN + '</span><span></span>'; d.lastChild.textContent = P.bezahlt; host.querySelector('.graviert').appendChild(d); return d; };
  const lRows = [...card.querySelectorAll('.graviert > div')];
  const lPaid = paid(card), oPaid = paid(om);
  const oks = lRows.map((r) => { const a = r.querySelector('a[aria-label="Zahlung buchen"]'); a.style.position = 'relative'; const o = document.createElement('span'); o.className = 'ok'; o.innerHTML = HAKEN; a.appendChild(o); return o; });
  const amtL = card.querySelector('.num'), amtO = om.querySelector('.num');
  // Push-Meldungen
  const GLYPH = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10l7-6 5 4M9 15l11-11M14 4h6v6"/></svg>';
  const push = M.map((m) => {
    const d = document.createElement('div'); d.className = 'push';
    d.innerHTML = '<span class="pi">' + GLYPH + '</span><span class="pt"><b></b><span></span></span><span class="pz">jetzt</span>';
    d.querySelector('b').textContent = P.meldung;
    d.querySelector('.pt span').textContent = m.name + ' · ' + m.betrag.toLocaleString('de-DE', { minimumFractionDigits: 2 }) + ' €';
    $('.pushes').appendChild(d); return d;
  });
  const x0 = (cr.left - hr.left) / ms, y0 = (cr.top - hr.top) / ms;
  const S1 = 2.1, x1 = (1080 - om.offsetWidth * S1) / 2, y1 = 600;
  const D = api.dauer, T = M.map((_, i) => 1.95 + i * 0.55), tP = T[n - 1] + 0.45, tR = tP + 0.4, tS = tR + 0.5;
  const tl = api.zeitleiste();
  // Flut, Handy, Splash
  if (P.start === 'flut') tl.fromTo(bg, { opacity: 1 }, { opacity: 0, duration: 0.5, ease: 'power2.inOut' }, 0.05);
  else tl.set(bg, { opacity: 0 }, 0);
  tl.fromTo(dev, { y: 1100, rotationX: 32, scale: 1.12 }, { y: 0, rotationX: 0, scale: 1, duration: 0.85, ease: E }, 0.05)
    .fromTo(dev, { rotationY: -7 }, { rotationY: 5, duration: D, ease: 'none' }, 0)
    .to(logo, { scale: 1.18, opacity: 0, duration: 0.4, ease: 'power3.in' }, 0.6)
    .to(spl, { opacity: 0, duration: 0.3, ease: 'power2.out' }, 0.75);
  // Auftritt wie in der App
  tl.fromTo([kopf, ...karten.slice(0, 5)], { opacity: 0, y: 26, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 0.5, ease: E, stagger: 0.07 }, 0.78)
    .fromTo(tab, { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.5, ease: E }, 0.78);
  if (P.frage) tl.fromTo(api.zerlegen(q, 'w'), { opacity: 0, color: '#5b6478' }, { opacity: 1, color: '#e9edf5', duration: 0.12, stagger: 0.08 }, 0.4);
  api.blurEin(tl, api.zerlegen(hero, 'w'), 0.62, 0.08);
  api.fuellen(hero, 1000, 150);
  // Karte löst sich heraus
  tl.set(lift, { x: x0, y: y0, scale: k, autoAlpha: 0 }, 0)
    .set(lift, { autoAlpha: 1 }, 1.4).set(om, { opacity: 0 }, 1.4)
    .to(lift, { x: x1, y: y1, scale: S1, rotationX: 6, duration: 0.62, ease: 'power3.inOut' }, 1.4)
    .to(lift, { rotationX: 0, duration: 0.8, ease: 'power2.out' }, 2.02)
    .to(dev, { scale: 0.94, duration: 0.62, ease: 'power3.inOut' }, 1.4)
    .fromTo(dim, { opacity: 0 }, { opacity: 0.5, duration: 0.5 }, 1.4);
  // Zahlungen
  T.forEach((t, i) => {
    tl.fromTo(push[i], { y: -260, opacity: 0, scale: 0.96 }, { y: 0, opacity: 1, scale: 1, duration: 0.42, ease: 'back.out(1.3)' }, t)
      .to(push[i], { y: -230, opacity: 0, duration: 0.28, ease: 'power3.in' }, t + 0.5)
      .fromTo(oks[i], { scale: 0 }, { scale: 1, duration: 0.34, ease: 'back.out(2)' }, t + 0.16)
      .to(lRows[i], { minHeight: 0, height: 0, opacity: 0, borderBottomWidth: 0, duration: 0.3, ease: 'power3.inOut' }, t + 0.42);
  });
  tl.fromTo(lPaid, { height: 0, opacity: 0 }, { height: 64, opacity: 1, duration: 0.35, ease: E }, tP)
    .fromTo(lPaid.querySelector('.pk'), { scale: 0 }, { scale: 1, duration: 0.4, ease: 'back.out(2)' }, tP + 0.05);
  // Zurück ins Handy
  tl.set(oPaid, { height: 0, opacity: 0 }, 0)
    .to(omRows, { minHeight: 0, height: 0, opacity: 0, borderBottomWidth: 0, duration: 0.35, ease: 'power3.inOut' }, tR)
    .to(oPaid, { height: 64, opacity: 1, duration: 0.35, ease: 'power3.inOut' }, tR)
    .to(lift, { x: x0, y: y0, scale: k, duration: 0.45, ease: 'power3.inOut' }, tR)
    .to(dev, { scale: 1, duration: 0.45, ease: 'power3.inOut' }, tR)
    .to(dim, { opacity: 0, duration: 0.4 }, tR)
    .set(om, { opacity: 1 }, tR + 0.45).set(lift, { autoAlpha: 0 }, tR + 0.45);
  // Scrollen zum Cashflow, Linie zeichnet sich
  const pfad = cash.querySelector('svg path'), flaeche = cash.querySelectorAll('svg path')[1], lang = pfad.getTotalLength();
  tl.to(sp, { y: -(cash.offsetTop - rowsH + 64 - 150), duration: 0.7, ease: 'power3.inOut' }, tS)
    .fromTo(pfad, { strokeDasharray: lang, strokeDashoffset: lang }, { strokeDashoffset: 0, duration: 0.75, ease: 'power2.out' }, tS + 0.3)
    .fromTo(flaeche, { opacity: 0 }, { opacity: 0.12, duration: 0.5 }, tS + 0.55)
    .to(dev, { y: -2900, duration: 0.34, ease: 'power3.in' }, D - 0.34);
  api.blurAus(tl, [...$$('.hero .w'), ...$$('.q .w')], D - 0.44);
  const mb = api.bewegt(tl, [dev, lift], 0.5);
  const zaehle = (l, t0, a, b, d) => (l < t0 ? a : l > t0 + d ? b : api.lerp(a, b, g.parseEase('power2.out')((l - t0) / d)));
  const cashNum = cash.querySelector('.num'), cashZiel = parseInt(cashNum.textContent.replace(/\D/g, ''), 10) || 0;
  return (l) => {
    mb(l);
    let v = summe, rest = summe;
    T.forEach((t, i) => { const vor = rest; rest -= M[i].betrag; if (l >= t + 0.16) v = zaehle(l, t + 0.16, vor, rest, 0.4); });
    amtL.textContent = eur(v); amtO.textContent = l > tR ? '0 €' : eur(summe);
    cashNum.textContent = '+' + eur(zaehle(l, tS + 0.3, cashZiel * 0.5, cashZiel, 0.75));
  };
});
