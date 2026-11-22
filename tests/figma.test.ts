import { describe, expect, it } from 'vitest'
import { exportFigma, parseFigmaUrl } from '../src/main/figma'
import { linkOrigin } from '../src/main/media'

const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082', 'hex')
const json = (v: unknown, status = 200): Response => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } })

describe('Figma-Links', () => {
  it('liest Datei und Frame aus dem Link', () => {
    expect(parseFigmaUrl('https://www.figma.com/design/AbCdEf1234567/Name?node-id=12-34&t=x')).toEqual({ key: 'AbCdEf1234567', node: '12:34' })
    expect(parseFigmaUrl('https://figma.com/file/AbCdEf1234567/Name')).toEqual({ key: 'AbCdEf1234567' })
    expect(parseFigmaUrl('https://example.com/design/AbCdEf1234567/x')).toBeNull()
    expect(parseFigmaUrl('kein link')).toBeNull()
  })
  it('erkennt Figma als Herkunft', () => {
    expect(linkOrigin('https://www.figma.com/design/x')).toBe('figma')
  })
})

describe('Figma-Export', () => {
  const link = { key: 'AbCdEf1234567', node: '1:2' }
  it('holt den Frame als Bild und schickt das Token nur an die Figma-API', async () => {
    const seen: string[] = []
    const apiFetch = (async (u: string, init?: RequestInit) => {
      seen.push(`${u}|${(init?.headers as Record<string, string>)['X-Figma-Token']}`)
      return u.includes('/nodes') ? json({ nodes: { '1:2': { document: { name: 'Start' } } } }) : json({ images: { '1:2': 'https://s3.example.com/a.png' } })
    }) as unknown as typeof fetch
    const fetchFn = async () => new Response(png, { headers: { 'content-type': 'image/png' } })
    const r = await exportFigma(link, 'tok', { apiFetch, fetchFn: fetchFn as never, resolve: async () => ['93.184.216.34'] as never })
    expect(Array.isArray(r) && r[0].name).toBe('Start')
    expect(seen.every((s) => s.startsWith('https://api.figma.com/') && s.endsWith('|tok'))).toBe(true)
  })
  it('meldet abgelehnten Zugriff verständlich', async () => {
    const apiFetch = (async () => json({}, 403)) as unknown as typeof fetch
    expect(await exportFigma(link, 'tok', { apiFetch })).toContain('Zugriff abgelehnt')
  })
})
