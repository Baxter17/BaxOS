import { describe, expect, it } from 'vitest'
import { alphaDecoder, clipInfoAus, sekText } from '../src/shared/clipInfo'
import { CLIP_FPS, clipAuszug, FPS } from '../src/main/video'

// Ausgaben von „ffmpeg -i“ (gekürzt) für ein WebM mit Alpha aus Blender, ein WebM ohne und ein MP4.
const WEBM_ALPHA = `Input #0, matroska,webm, from 'alpha.webm':
  Duration: 00:00:03.00, start: 0.000000, bitrate: 29 kb/s
  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 1080x1920, SAR 1:1 DAR 9:16, 60 fps, 60 tbr, 1k tbn
    Metadata:
      alpha_mode      : 1
      ENCODER         : Lavc60.31.102 libvpx-vp9
At least one output file must be specified`
const WEBM = WEBM_ALPHA.replace(/\s+alpha_mode\s*:\s*1\n/, '\n').replace('60 fps, 60 tbr', '30 fps, 30 tbr')
const MP4 = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'film.mp4':
  Duration: 00:00:01.52, start: 0.000000, bitrate: 43 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 37 kb/s, 25 fps, 25 tbr, 12800 tbn (default)
    Metadata:
      handler_name    : VideoHandler`
const PRORES = `  Duration: 00:00:02.00, start: 0.000000, bitrate: 1000 kb/s
  Stream #0:0: Video: prores (4444) (ap4h / 0x68347061), yuva444p12le(tv, progressive), 1080x1920, 30 fps, 30 tbr`

describe('Clip-Angaben aus ffmpeg', () => {
  it('liest Länge, Größe, fps und Alpha', () => {
    expect(clipInfoAus(WEBM_ALPHA)).toEqual({ dauer: 3, breite: 1080, hoehe: 1920, fps: 60, codec: 'vp9', alpha: true })
    expect(clipInfoAus(WEBM)).toMatchObject({ fps: 30, codec: 'vp9', alpha: false })
    expect(clipInfoAus(MP4)).toEqual({ dauer: 1.52, breite: 1920, hoehe: 1080, fps: 25, codec: 'h264', alpha: false })
    expect(clipInfoAus(PRORES)).toMatchObject({ codec: 'prores', alpha: true })
    expect(clipInfoAus('Fehler')).toBeNull()
  })
  it('VP9 mit Alpha nur über libvpx lesen, sonst kommt Schwarz', () => {
    expect(alphaDecoder(clipInfoAus(WEBM_ALPHA))).toEqual(['-c:v', 'libvpx-vp9'])
    expect(alphaDecoder(clipInfoAus(WEBM))).toEqual([])
    expect(alphaDecoder(clipInfoAus(PRORES))).toEqual([])
    expect(sekText(2.96)).toBe('3,0')
  })
  it('zerlegt durchsichtige Clips als PNG, undurchsichtige als JPG, 60-fps-Clips in 60 fps', () => {
    const buehne = { w: 1080, h: 1920 }
    const a = clipAuszug({ datei: '/c/a.webm', info: clipInfoAus(WEBM_ALPHA), voll: true, buehne, von: 0, len: 3.3, out: '/o' })
    expect(a).toMatchObject({ endung: 'png', fps: FPS, alpha: true })
    expect(a.args.slice(0, 6)).toEqual(['-ss', '0', '-c:v', 'libvpx-vp9', '-i', '/c/a.webm'])
    expect(a.args).toContain('rgba')
    expect(a.args.at(-1)).toMatch(/f%04d\.png$/)
    const m = clipAuszug({ datei: '/c/f.mp4', info: clipInfoAus(MP4), voll: false, buehne, von: 1, len: 2, out: '/o' })
    expect(m).toMatchObject({ endung: 'jpg', fps: CLIP_FPS, alpha: false })
    expect(m.args).not.toContain('libvpx-vp9')
    expect(m.args.at(-1)).toMatch(/f%04d\.jpg$/)
    // Ohne Angaben (ffmpeg -i lieferte nichts): wie bisher.
    expect(clipAuszug({ datei: '/c/x.mp4', info: null, voll: false, buehne, von: 0, len: 1, out: '/o' })).toMatchObject({ endung: 'jpg', fps: CLIP_FPS })
  })
})
