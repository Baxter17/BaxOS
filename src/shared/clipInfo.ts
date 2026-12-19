/*
 * CLIP-ANGABEN aus der Ausgabe von „ffmpeg -i datei“: Länge, Größe, Bildrate und ob der Clip durchsichtig ist.
 * Für den eigenen Renderer (Einzelbilder mit Alpha), für clip_holen (Hinweise an Content) und für Blender-Clips.
 */

export interface ClipInfo {
  /** Sekunden, null = unbekannt. */
  dauer: number | null
  breite: number | null
  hoehe: number | null
  fps: number | null
  /** Videocodec der ersten Videospur (z. B. vp9, h264, prores). */
  codec: string | null
  /** Durchsichtiger Hintergrund: VP8/VP9 mit alpha_mode 1 oder ein Pixelformat mit Alpha (yuva, rgba, …). */
  alpha: boolean
}

/** Pixelformate mit Alpha-Kanal. */
const ALPHA_PIX = /\b(yuva\w*|rgba\w*|bgra|argb|abgr|gbrap\w*|ya8|ya16\w*)\b/i

/** Liest die Angaben der ersten Videospur. null, wenn die Ausgabe keine Videospur nennt. */
export function clipInfoAus(ausgabe: string): ClipInfo | null {
  const zeilen = ausgabe.split(/\r?\n/)
  const i = zeilen.findIndex((z) => /Stream #\d+:\d+.*: Video:/.test(z))
  if (i < 0) return null
  const s = zeilen[i]
  const codec = /Video:\s*([a-z0-9_]+)/i.exec(s)?.[1]?.toLowerCase() ?? null
  const groesse = /,\s*(\d{2,5})x(\d{2,5})\b/.exec(s)
  const fpsM = /,\s*(\d+(?:\.\d+)?)\s*fps\b/.exec(s) ?? /,\s*(\d+(?:\.\d+)?)\s*tbr\b/.exec(s)
  // Metadaten der Spur: eingerückte Zeilen bis zur nächsten Spur.
  let meta = ''
  for (let k = i + 1; k < zeilen.length && !/^\s*Stream #/.test(zeilen[k]) && /^\s{4,}/.test(zeilen[k]); k++) meta += zeilen[k] + '\n'
  const pix = s.replace(/^.*?Video:[^,]*,/, '')
  const alpha = /alpha_mode\s*:\s*1\b/i.test(meta) || ALPHA_PIX.test(pix.split(',')[0] ?? '')
  const d = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(ausgabe)
  return {
    dauer: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null,
    breite: groesse ? Number(groesse[1]) : null,
    hoehe: groesse ? Number(groesse[2]) : null,
    fps: fpsM ? Number(fpsM[1]) : null,
    codec,
    alpha
  }
}

/** ffmpeg-Decoder für den Eingang: VP8/VP9 mit Alpha liest ffmpeg nur über libvpx durchsichtig, sonst kommt Schwarz. */
export function alphaDecoder(info: ClipInfo | null): string[] {
  if (!info?.alpha) return []
  if (info.codec === 'vp9') return ['-c:v', 'libvpx-vp9']
  if (info.codec === 'vp8') return ['-c:v', 'libvpx']
  return []
}

/** Sekunden mit Komma, eine Nachkommastelle (3,0). */
export function sekText(s: number): string {
  return (Math.round(s * 10) / 10).toFixed(1).replace('.', ',')
}
