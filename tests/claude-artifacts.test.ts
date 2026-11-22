import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ArtifactLinks, artifactKey, isArtifactFrameUrl, parseSnapshot, standalonePage } from '../src/main/claudeArtifacts'

describe('Claude-Artifacts', () => {
  it('erkennt Artifact-Rahmen nur unter claudeusercontent.com', () => {
    expect(isArtifactFrameUrl('https://www.claudeusercontent.com/abc')).toBe(true)
    expect(isArtifactFrameUrl('https://claudeusercontent.com.evil.de/abc')).toBe(false)
    expect(isArtifactFrameUrl('https://claude.ai/chat/x')).toBe(false)
    expect(isArtifactFrameUrl('kein link')).toBe(false)
  })
  it('prüft die Momentaufnahme und begrenzt sie', () => {
    const ok = parseSnapshot(JSON.stringify({ title: ' Login ', html: '<p>x</p>', css: 'p{}', w: 99999, h: 10 }))
    expect(ok).toMatchObject({ title: 'Login', html: '<p>x</p>', w: 4000, h: 10 })
    expect(parseSnapshot(JSON.stringify({ html: '  ' }))).toBeNull()
    expect(parseSnapshot('kein json')).toBeNull()
    expect(parseSnapshot(42)).toBeNull()
  })
  it('gleicher Chat und Titel ergeben denselben Schlüssel', () => {
    expect(artifactKey('c1', 'Login ')).toBe(artifactKey('c1', 'login'))
    expect(artifactKey('c1', 'a')).not.toBe(artifactKey('c2', 'a'))
  })
  it('baut eine eigenständige Seite ohne ausbrechendes Stylesheet', () => {
    const page = standalonePage({ title: 'A<b>', html: '<p>x</p>', css: 'p{}</style><script>1</script>', w: 1, h: 1 })
    expect(page).not.toContain('</style><script>')
    expect(page).toContain('<title>Ab</title>')
  })
  it('merkt sich die Zuordnung über Neustarts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bax-art-'))
    new ArtifactLinks(dir).set('k', { artifactId: 'a1', elementId: 'el-1', chatUrl: 'https://claude.ai/chat/x', at: 'jetzt' })
    expect(new ArtifactLinks(dir).get('k')?.artifactId).toBe('a1')
    expect(new ArtifactLinks(dir).get('fremd')).toBeUndefined()
  })
})

import { frameKeys, scopeOf } from '../src/main/claudeArtifacts'

describe('Bereich einer Claude-Seite', () => {
  it('nimmt den Chat, sonst den Pfad, nie Startseite oder Anmeldung', () => {
    expect(scopeOf('https://claude.ai/chat/x', 'chat-1')).toBe('chat-1')
    expect(scopeOf('https://claude.ai/design/abc-123', null)).toBe('seite-design-abc-123')
    expect(scopeOf('https://claude.ai/', null)).toBeNull()
    expect(scopeOf('https://claude.ai/login', null)).toBeNull()
    expect(scopeOf('https://example.com/design/x', null)).toBeNull()
  })
  it('nummeriert gleiche Titel, damit jeder Bildschirm eines Designs einen eigenen Schlüssel hat', () => {
    const k = frameKeys('s', ['Start', 'Start', 'Login', ''])
    expect(new Set(k).size).toBe(4)
    expect(k[0]).toBe(frameKeys('s', ['Start'])[0])
  })
})
