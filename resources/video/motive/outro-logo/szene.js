return lazy(() => {
  root.style.setProperty('--akzent', P.farbe);
  const bs = $$('.band'), a = $('.a'), b = $('.b'), url = $('.adr'), mk = $('.mk');
  const svgLogo = P.logo === 'immomvp', bildLogo = P.logo === 'karte' && $('.lk').getAttribute('src');
  const lw = svgLogo ? $('.lw') : bildLogo ? $('.lk') : null;
  if (!svgLogo) $('.lw').style.display = 'none';
  if (bildLogo) $('.lk').style.display = 'block';
  api.fuellen(a, 1000, 150); api.fuellen(b, 1000, 168);
  const tl = api.zeitleiste();
  bs.forEach((x, k) => tl.fromTo(x, { opacity: 0.45, xPercent: k % 2 ? 12 : -12 }, { opacity: 1, xPercent: 0, duration: 1.2, ease: 'power2.out' }, 0.05 * k));
  if (P.zeile1) api.blurEin(tl, api.zerlegen(a, 'w'), 0.06, 0.09);
  api.blurEin(tl, api.zerlegen(b, 'w'), 0.28, 0.09);
  if (lw) tl.fromTo(lw, { scale: 0.4, opacity: 0, rotation: -8 }, { scale: 1, opacity: 1, rotation: 0, duration: 0.6, ease: 'back.out(1.7)' }, 0.85);
  if (svgLogo) {
    const L = (c) => { const p = $(c); const n = p.getTotalLength(); p.style.strokeDasharray = n; return [p, n]; };
    const [h1, n1] = L('.lg-h1'), [h2, n2] = L('.lg-h2'), [a1, n3] = L('.lg-a1'), [a2, n4] = L('.lg-a2');
    tl.fromTo(h2, { strokeDashoffset: n2 }, { strokeDashoffset: 0, duration: 0.3, ease: 'power2.out' }, 1.0)
      .fromTo(h1, { strokeDashoffset: n1 }, { strokeDashoffset: 0, duration: 0.42, ease: 'power2.inOut' }, 1.12)
      .fromTo(a1, { strokeDashoffset: n3 }, { strokeDashoffset: 0, duration: 0.28, ease: 'power3.in' }, 1.42)
      .fromTo(a2, { strokeDashoffset: n4 }, { strokeDashoffset: 0, duration: 0.22, ease: 'power3.out' }, 1.66)
      .fromTo($('.lg-glow'), { opacity: 0 }, { opacity: 1, duration: 0.5 }, 1.66);
  }
  if (lw) tl.fromTo(lw, { boxShadow: '0 0 0 rgba(10,132,255,0)' }, { boxShadow: '0 30px 90px rgba(10,132,255,0.55)', duration: 0.6 }, 1.66);
  if (P.marke) tl.fromTo(api.zerlegen(mk, 'c'), { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.35, ease: 'expo.out', stagger: 0.03 }, lw ? 1.75 : 0.9);
  if (P.url) tl.fromTo(api.zerlegen(url, 'c'), { opacity: 0 }, { opacity: 1, duration: 0.1, stagger: 0.025 }, lw ? 2.0 : 1.15);
  const fk = api.funken({ farbe: P.farbe, anzahl: 40, seed: 5, steigen: 0.4 });
  return (l) => {
    tl.seek(Math.max(1e-4, l), false);
    bs.forEach((x, k) => { x.style.translate = `${(Math.sin(l * 0.6 + k * 2) * 60).toFixed(1)}px ${(Math.cos(l * 0.45 + k) * 30).toFixed(1)}px`; });
    fk(l, 0.5 * api.clamp(l / 1.2));
  };
});
