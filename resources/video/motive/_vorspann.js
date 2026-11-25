const g = api.gsap, P = api.p;
const $ = (s) => root.querySelector(s), $$ = (s) => [...root.querySelectorAll(s)];
const lazy = (bau) => { let f = null; return (l, d) => { if (!f) f = bau(); f(l, d); }; };
