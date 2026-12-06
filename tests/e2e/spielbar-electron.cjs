// Ende-zu-Ende in der gebauten BaxOS-App (npm run build vorher): Claude-Seiten lokal nachgestellt, der Rest ist echt.
// Aufruf (Linux ohne Bildschirm): xvfb-run -a node tests/e2e/spielbar-electron.cjs <ordner-für-bilder>
// Braucht Playwright (nicht Teil der Abhängigkeiten). Startet BaxOS mit eigenem HOME, fasst echte Daten nicht an.
const { _electron } = require('playwright')
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const OUT = process.argv[2]
fs.mkdirSync(OUT, { recursive: true })
const E = __dirname
const F = path.join(E, '..', 'fixtures', 'spielbar', 'app')
const html = fs.readFileSync(path.join(F, 'proto.html'), 'utf8'), js = fs.readFileSync(path.join(F, 'proto.js'), 'utf8'), css = fs.readFileSync(path.join(F, 'proto.css'), 'utf8')
const CHAT = 'https://claude.ai/chat/0b5c1e2a-1111-4222-8333-944455556666'
const pages = {
  'claude.ai': `<!doctype html><html><head><title>Wohnungssuche – Claude</title><style>body{margin:0;display:flex;font-family:system-ui;background:#262624;color:#eee}main{flex:1;padding:24px}aside{width:460px;height:100vh;background:#1f1e1d}iframe{width:100%;height:100%;border:0}</style></head><body><main><p>Hier ist ein klickbarer Prototyp mit drei Screens.</p></main><aside><iframe id="art" src="https://www.claudeusercontent.com/runtime.html"></iframe></aside>
<script>window.addEventListener('message', (e) => { if (e.data && e.data.type === 'ready') e.source.postMessage({ type: 'render', title: 'Wohnungssuche-Prototyp', html: ${JSON.stringify(html)}, css: ${JSON.stringify(css)}, js: ${JSON.stringify(js)} }, 'https://www.claudeusercontent.com') })</script></body></html>`,
  'runtime.html': `<!doctype html><html><head><meta charset="utf-8"><title>Artifact</title><script src="/runtime.js"></script></head><body><div id="root">Lädt …</div></body></html>`,
  'runtime.js': `window.addEventListener('message', function (e) { if (e.source !== window.parent || !e.data || e.data.type !== 'render') return; document.title = e.data.title; var st = document.createElement('style'); st.textContent = e.data.css; document.head.appendChild(st); document.getElementById('root').innerHTML = e.data.html; new Function(e.data.js)() }); window.parent.postMessage({ type: 'ready' }, '*')`
}
;(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bax-home-'))
  const app = await _electron.launch({ executablePath: path.join(E, '..', '..', 'node_modules/electron/dist/electron'), args: [path.join(E, '..', '..'), '--no-sandbox'], env: { ...process.env, HOME: home }, timeout: 60000 })
  await app.evaluate(({ session }, pages) => {
    globalThis.__seiten = pages
    session.fromPartition('persist:claude').protocol.handle('https', (req) => {
      const pages = globalThis.__seiten
      const u = new URL(req.url)
      const key = u.hostname === 'claude.ai' ? 'claude.ai' : u.hostname.endsWith('claudeusercontent.com') ? u.pathname.slice(1) : null
      if (!key || !pages[key]) return new Response('nicht da', { status: 404 })
      return new Response(pages[key], { headers: { 'content-type': key.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' } })
    })
  }, pages)
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1500, height: 920 })
  await win.waitForTimeout(2500)
  const shot = async (n) => { await win.screenshot({ path: path.join(OUT, n) }); console.log('Bild', n) }
  await win.getByRole('button', { name: 'Claude-App' }).first().click().catch(async () => { await win.getByText('Claude-App').first().click() })
  await win.waitForSelector('webview')
  await win.waitForTimeout(2000)
  await win.evaluate((u) => document.querySelector('webview').loadURL(u).catch(() => {}), CHAT)
  await win.waitForTimeout(4000)
  await shot('1-claude-tab.png')
  await win.getByRole('button', { name: 'Speichern', exact: true }).click({ timeout: 20000 })
  const msg = win.locator('.claude-artifact .statusline-text, .claude-bar [role=status]')
  await win.waitForFunction(() => /Spielbar|Standbild/.test(document.body.innerText), null, { timeout: 60000 })
  const text = await win.evaluate(() => (document.body.innerText.match(/[^\n]*(Spielbar|Standbild)[^\n]*/) || [''])[0])
  console.log('Meldung:', text)
  await shot('2-import-meldung.png')
  // Canvas öffnen
  await win.getByText('Referenz-Board').first().click().catch(() => {})
  await win.waitForTimeout(800)
  await win.getByRole('tab', { name: /Canvas/ }).first().click().catch(async () => { await win.getByText('Canvas', { exact: true }).first().click() })
  await win.waitForTimeout(2500)
  await win.locator('.react-flow__controls-fitview').click().catch(() => {})
  await win.waitForTimeout(800)
  await shot('3-canvas-bearbeiten.png')
  await win.getByRole('button', { name: 'Ansehen' }).first().click()
  await win.waitForTimeout(800)
  const fr = win.frames().find((f) => f.url().startsWith('bax-canvas://play/'))
  console.log('Spielrahmen', fr && fr.url().slice(0, 40))
  await fr.waitForSelector('#s-start.active')
  await shot('4-ansehen-start.png')
  // Echte Mausklicks an der Bildschirmstelle (der Canvas ist gezoomt).
  const clickIn = async (f, sel) => {
    const box = await win.locator('iframe[src^="bax-canvas://play/"]').first().boundingBox()
    const inner = await f.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: innerWidth } }, sel)
    const k = box.width / inner.w
    await win.mouse.click(box.x + inner.x * k, box.y + inner.y * k)
  }
  await clickIn(fr, '#go-details'); await fr.waitForSelector('#s-details.active'); await shot('5-details.png')
  await clickIn(fr, '#go-anfrage'); await fr.waitForSelector('#s-done.active'); await shot('6-abschluss.png')
  await clickIn(fr, '#go-start'); await fr.waitForSelector('#s-start.active')
  await clickIn(fr, '#go-details'); await fr.waitForSelector('#s-details.active')
  await win.getByRole('button', { name: 'Neu starten' }).first().click()
  await win.waitForTimeout(1000)
  const fr2 = win.frames().find((f) => f.url().startsWith('bax-canvas://play/'))
  await fr2.waitForSelector('#s-start.active')
  await shot('7-neu-gestartet.png')
  // Abschottung im echten Rahmen
  const iso = await fr2.evaluate(async () => {
    const r = {}
    try { r.parentBax = typeof parent.bax } catch (e) { r.parentBax = 'blockiert' }
    try { await fetch('https://example.com'); r.fetch = 'erlaubt' } catch (e) { r.fetch = 'blockiert' }
    r.origin = String(self.origin)
    return r
  })
  console.log('Abschottung', JSON.stringify(iso))
  // Navigation ins Netz wird vom Hauptprozess verhindert
  await fr2.evaluate(() => { location.href = 'http://127.0.0.1:9/leak' })
  await win.waitForTimeout(1500)
  console.log('Rahmen nach Navigationsversuch', win.frames().map((f) => f.url().slice(0, 60)))
  await shot('7b-nach-navigationsversuch.png')
  await win.getByRole('button', { name: 'Bearbeiten' }).first().click()
  await win.waitForTimeout(500)
  await shot('8-zurueck-bearbeiten.png')
  // Board-Karte: Sammlung, Karte öffnen, im spielbaren Rahmen klicken
  await win.getByRole('tab', { name: /Sammlung/ }).first().click().catch(async () => { await win.getByText('Sammlung', { exact: true }).first().click() })
  await win.waitForTimeout(1000)
  await win.getByText('Wohnungssuche-Prototyp').first().click()
  await win.waitForTimeout(1500)
  const bf = win.frames().find((f) => f.url().startsWith('bax-canvas://play/'))
  console.log('Board-Rahmen', bf && bf.url().slice(0, 40))
  console.log('Lage', await win.evaluate(() => ['.bo-stage', '.bo-spiel', '.bo-spiel-frame', '.bo-spiel-restart'].map((s) => { const e = document.querySelector(s); if (!e) return s + ' fehlt'; const r = e.getBoundingClientRect(); return s + ' ' + [r.x, r.y, r.width, r.height].map(Math.round).join(',') + ' ' + e.parentElement.className })))
  await bf.waitForSelector('#s-start.active')
  await bf.click('#go-details')
  await bf.waitForSelector('#s-details.active')
  await shot('9-board-karte-details.png')
  const store = path.join(home, 'BaxOS', 'spielbar')
  console.log('Pakete', fs.readdirSync(store).map((f) => f.slice(0, 12) + ' ' + fs.statSync(path.join(store, f)).size + ' B'))
  // Neu laden: Claude liefert eine geänderte Fassung, BaxOS legt eine neue Fassung an, die alte bleibt.
  await app.evaluate((_e, neu) => { globalThis.__seiten['claude.ai'] = globalThis.__seiten['claude.ai'].replace('3 Zimmer in Leipzig', neu) }, '4 Zimmer in Leipzig')
  await win.getByRole('button', { name: 'Claude-App' }).first().click().catch(async () => { await win.getByText('Claude-App').first().click() })
  await win.evaluate(() => document.querySelector('webview').reload())
  await win.waitForTimeout(4000)
  await win.getByRole('button', { name: 'Neu laden (neue Fassung)' }).click({ timeout: 20000 })
  await win.waitForFunction(() => /Neue Fassung/.test(document.body.innerText), null, { timeout: 60000 })
  console.log('Neu laden:', await win.evaluate(() => (document.body.innerText.match(/Neue Fassung[^\n]*/) || [''])[0]))
  const st = await win.evaluate(async () => { const s = await window.bax.canvasState(); const e = s.elements[0]; const full = await window.bax.canvasElement(e.id); return { elemente: s.elements.length, fassungen: full.versions.map((v) => ({ n: v.n, play: v.play && v.play.id.slice(0, 12), label: v.label })) } })
  console.log('Canvas nach Neu laden', JSON.stringify(st))
  // Rückfall: Artifact ohne Skripte wird Standbild, mit Grund.
  await app.evaluate(() => {
    globalThis.__seiten['claude.ai'] = '<!doctype html><html><head><title>Static</title></head><body><iframe style="width:400px;height:300px" src="https://www.claudeusercontent.com/static.html"></iframe></body></html>'
    globalThis.__seiten['static.html'] = '<!doctype html><html><head><title>Preisliste</title></head><body><h1>Preisliste</h1><p>Basis 9 Euro, Pro 19 Euro, Team 49 Euro im Monat.</p></body></html>'
  })
  await win.evaluate(() => document.querySelector('webview').loadURL('https://claude.ai/chat/9a9a9a9a-1111-4222-8333-944455556666').catch(() => {}))
  await win.waitForTimeout(4000)
  await win.getByRole('button', { name: 'Speichern', exact: true }).click({ timeout: 20000 })
  await win.waitForFunction(() => /Nur Standbild/.test(document.body.innerText), null, { timeout: 60000 })
  console.log('Rückfall:', await win.evaluate(() => (document.body.innerText.match(/[^\n]*Nur Standbild[^\n]*/) || [''])[0]))
  await shot('10-rueckfall-standbild.png')
  await app.close()
})().catch((e) => { console.error('FEHLER', e); process.exit(1) })
