// Zufall mit festem Startwert für die ganze Seite: Math.random liefert eine feste Folge (mulberry32), und
// scenes.js setzt den Startwert je freier Szene vor Aufbau und jedem Bild. So ist der Zufall bei jedem Lauf gleich,
// auch wenn eine Bibliothek (GSAP-Staffel „random“, EasePack) oder Code des Teams Math.random benutzt.
// Muss vor allen anderen Skripten laden.
(() => {
  let a = 0x9e3779b9;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  window.__zufallStart = (seed) => { a = (Math.imul(seed | 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0; };
})();
