return lazy(() => {
  const hero = $('.hero'), clk = $('.clk'), cam = $('.cam');
  $('.bg').style.background = P.grund; hero.style.color = P.schrift; clk.style.color = P.farbe;
  const cs = api.zerlegen(hero, 'c');
  api.fuellen(hero, 990, 330);
  const tl = api.zeitleiste();
  if (P.zeile) api.blurEin(tl, api.zerlegen(clk, 'c'), 0.5, 0.02);
  tl.from(cs, { y: -1100, duration: 0.5, ease: 'expo.out', stagger: 0.04 }, 0)
    .set(cam, { scale: 1.34, y: 30 }, 1.05)
    .to(cam, { x: -36, duration: 0.6, ease: 'none' }, 1.05)
    .to(cs, { x: -1700, duration: 0.34, ease: 'power3.in', stagger: 0.014 }, api.dauer - 0.34 - 0.014 * cs.length)
    .to(clk, { opacity: 0, duration: 0.08 }, api.dauer - 0.2);
  const mb = api.bewegt(tl, cs, 0.6);
  return (l) => mb(l);
});
