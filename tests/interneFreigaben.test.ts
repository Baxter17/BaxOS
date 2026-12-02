import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { internerBefehl, internesWerkzeug, nurLesen } from '../src/main/interneFreigaben'
import { bashVerdict, mcpReadOnly, toolVerdict, type Roots } from '../src/main/policy'

function world(): { project: string; assets: string; roots: Roots; glb: string } {
  // Echter Pfad: Windows-Runner haben Kurznamen wie RUNNER~1 im tmpdir, die nurLesen absichtlich ablehnt.
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'baxos-intern-')))
  const project = join(home, 'BaxOS', 'projects', 'app')
  const assets = join(home, 'BaxOS', 'assets')
  for (const d of [join(project, 'film', 'node_modules', '@remotion', 'cli'), join(project, 'ohne'), assets, join(home, 'other')]) mkdirSync(d, { recursive: true })
  for (const f of [join(project, '.env'), join(home, 'other', 'x.txt'), join(project, 'a.json'), join(assets, 'm.glb')]) writeFileSync(f, '{}')
  return { project, assets, roots: { cwd: project, read: [project, assets], write: [project], home }, glb: join(assets, 'm.glb').replace(/\\/g, '/') }
}

const w = world()
const intern = (c: string, roots = w.roots): boolean => internerBefehl(c, roots)

describe('Interne Schritte laufen ohne Freigabe', () => {
  it('lässt die vier Freigaben aus den Screenshots durch', () => {
    const befehle = [
      'npx --yes explainroo init videos/nk-frist --format vertical-short --size 9:16 --title "Nebenkostenabrechnung 2025: Der 31. Dezember entscheidet"',
      'npx --yes explainroo docs contributing',
      'npx --yes explainroo docs troubleshooting',
      `node -e "const fs=require('fs');const b=fs.readFileSync('${w.glb}');const n=b.readUInt32LE(12);const j=JSON.parse(b.slice(20,20+n));console.log(b.length,j.meshes.map(m=>m.name).join(', '))"`
    ]
    for (const c of befehle) {
      // Vorher eine Nachfrage, jetzt intern.
      expect(bashVerdict(c, w.roots).verdict, c).toBe('ask')
      expect(intern(c), c).toBe(true)
    }
  })
  it('lässt Rendern und Prüfen durch, auch mit cd davor und Lesebefehl dahinter', () => {
    for (const c of ['cd film && npx remotion render Reel out/a.mp4 --codec=h264', 'cd film && npx remotion still Reel out/a.png --frame=30', 'npx --yes explainroo render videos/a --draft', 'npx --yes explainroo check videos/a --json', 'npx --yes explainroo docs sizes 2>&1 | head -20']) expect(intern(c), c).toBe(true)
    expect(internesWerkzeug('remotion_rendern')).toBe(true)
  })
  it('remotion_rendern und Befehle nutzen die zentrale Prüfung; BaxOS-Werkzeuge fragen nicht', () => {
    const index = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8')
    expect(index).toContain("const erlaubt = internesWerkzeug('remotion_rendern') ||")
    expect(index).toContain('if (command && roots && internerBefehl(command, roots))')
    // Board, Skripte, Notizen: Werkzeuge von BaxOS selbst laufen ohne Nachfrage, ihre Prüfung liegt im Main-Prozess.
    const worker = readFileSync(join(__dirname, '..', 'src', 'main', 'agentWorker.ts'), 'utf8')
    expect(worker).toContain("if (toolName.startsWith('mcp__baxos__')) return allowed")
    for (const t of ['board_add', 'artifact_save', 'skript_speichern', 'video_rendern']) expect(worker).toContain(`'${t}'`)
  })
})

describe('Externes bleibt freigabepflichtig', () => {
  it('Push, Release, Deploy, Veröffentlichen und Versand sind nie intern', () => {
    for (const c of ['git push', 'git push origin main', 'git tag v1.0.0', 'gh release create v1', 'gh pr create', 'npm publish', 'npx --yes explainroo publish videos/a', 'npx --yes explainroo share videos/a', 'firebase deploy --only hosting', 'npx vercel --prod', 'gcloud run deploy x', 'curl -X POST https://example.com', 'ssh host ls']) {
      expect(intern(c), c).toBe(false)
      expect(bashVerdict(c, w.roots).verdict, c).not.toBe('allow')
    }
  })
  it('Verkettung mit Externem macht nichts intern', () => {
    for (const c of ['npx --yes explainroo render videos/a && git push', 'cd film && npx remotion render Reel out/a.mp4 && npx --yes explainroo publish videos/a', 'npx --yes explainroo docs sizes; curl https://x.de', 'npx --yes explainroo docs sizes > out.txt', 'npx --yes explainroo docs sizes &', 'npx --yes explainroo docs $(whoami)']) expect(intern(c), c).toBe(false)
  })
  it('explainroo mit Netz, Schlüsseln oder Kosten fragt weiter', () => {
    for (const s of ['connect youtube', 'voice videos/a', 'image videos/a', 'clip videos/a', 'capture https://x.de', 'formats add https://x.de/a.git', 'services voice', 'doctor --fetch', 'record videos/a', 'neu videos/a', 'constructor videos/a', '']) expect(intern(`npx --yes explainroo ${s}`), s).toBe(false)
    for (const c of ['npx explainroo docs', 'npx --yes explainroo@1.2.3 docs', 'npx --yes -p evil explainroo docs', 'npx --yes anderes docs', 'npx --yes explainroo init ../../other/x', 'npx --yes explainroo init .git/x', 'npx --yes explainroo render videos/a --upload', 'npx --yes explainroo init videos/a --format https://x.de/a.git', 'npx --yes explainroo check videos/*']) expect(intern(c), c).toBe(false)
  })
  it('explainroo aus dem Projekt selbst oder mit eigener Paketquelle fragt weiter', () => {
    const c = 'npx --yes explainroo docs sizes'
    for (const f of [['.npmrc'], ['package.json'], ['node_modules', '.bin', 'explainroo'], ['node_modules', '.bin', 'explainroo.cmd'], ['node_modules', 'explainroo', 'x.js']]) {
      const x = world()
      expect(intern(c, x.roots)).toBe(true)
      mkdirSync(join(x.project, ...f.slice(0, -1)), { recursive: true })
      writeFileSync(join(x.project, ...f), '{"bin":{"explainroo":"x.js"}}')
      expect(intern(c, x.roots), f.join('/')).toBe(false)
    }
  })
  it('Remotion nur installiert im Projekt und nur render und still', () => {
    for (const c of ['cd ohne && npx remotion render Reel out/a.mp4', 'cd film && npx remotion lambda render x', 'cd film && npx remotion studio', 'cd film && npx remotion upgrade', 'cd film && npx remotion render https://x.de/s Reel', 'cd film && npx remotion render Reel ../../../other/a.mp4', 'cd film && npx --yes remotion render Reel', 'cd film; npx remotion render Reel out/a.mp4']) expect(intern(c), c).toBe(false)
  })
  it('andere Werkzeuge bleiben unverändert', () => {
    for (const t of ['ask_approval', 'calendar_create', 'calendar_delete', 'git_push', 'unbekannt', '']) expect(internesWerkzeug(t), t).toBe(false)
    expect(toolVerdict('Bash', { command: 'npx --yes explainroo docs sizes' }, w.roots).verdict).toBe('ask')
    for (const t of ['slack_send_message', 'publish_project', 'create_post']) expect(mcpReadOnly(t), t).toBe(false)
    expect(intern('cat .env')).toBe(false)
    expect(intern('rm -rf film')).toBe(false)
    expect(intern('npx --yes explainroo docs sizes', { ...w.roots, write: [] })).toBe(false)
  })
})

describe('node -e: nur nachweisliches Lesen ist intern', () => {
  const ok = (c: string): boolean => nurLesen(c, w.roots)
  it('erlaubt Lesen lesbarer Dateien', () => {
    expect(ok("const fs=require('fs');console.log(JSON.parse(fs.readFileSync('a.json','utf8')).nodes[0].name)")).toBe(true)
    expect(ok(`console.log(require('node:fs').statSync("${w.glb}").size)`)).toBe(true)
  })
  it('fragt bei Schreiben, Netz, Prozessen und fremden Dateien weiter', () => {
    for (const c of [
      "require('fs').writeFileSync('a.json','x')",
      "require('child_process').execSync('git push')",
      "child_process.execSync('x')",
      "fetch('https://x.de')",
      "require('https').get('https://x.de')",
      "import('fs')",
      'process.exit()',
      "eval('1')",
      "const fs=require('fs');fs.readFileSync('.env')",
      "const fs=require('fs');fs.readFileSync('.env::x')",
      "const fs=require('fs');fs.readFileSync('../../../other/x.txt')",
      "const fs=require('fs');fs.readFileSync('~/x')",
      "const fs=require('fs');fs.readFileSync('//rechner/x')",
      "const fs=require('fs');fs.readFileSync('a.json',{flag:'w'})",
      "const fs=require('fs');fs.readFileSync('a.json'+'x')",
      "const fs=require('fs');const p='.env';fs.readFileSync(p)",
      ''
    ]) expect(ok(c), c).toBe(false)
  })
  it('lässt keine Umwege über Namen, Texte und Aliasse zu', () => {
    for (const c of [
      "const {'constructor':c}=[].slice;c('x')()",
      "[].slice['constructor']('x')()",
      "const k='constructor';[].slice[k]('x')()",
      "const {['constructor']:c}=[].slice",
      'const {constructor}=[].slice',
      "const {readFileSync:r}=require('fs');r('.env')",
      "const {writeFileSync}=require('fs')",
      "const f=require('fs')",
      "const x=[1,fs=require('fs'),2]",
      "const fs=require('fs');const r=fs.readFileSync;r('.env')",
      "const fs=require('fs');const x=fs",
      "const fs=require('fs');JSON.stringify(fs,(k,v)=>v('a.json','x'))",
      "const fs=require('fs');Object.values(fs)",
      "JSON.stringify(v8,(k,v)=>v('x'))",
      "JSON.stringify(vm,(k,v)=>v('x'))",
      'console.constructor',
      'const c=console',
      'this.process',
      "/'/;process.exit();/'/",
      '`x`',
      '// x',
      "const r=require;r('child_process')",
      "require('fs/promises')",
      'pro\\u0063ess',
      'globаl'
    ]) expect(ok(c), c).toBe(false)
  })
})
