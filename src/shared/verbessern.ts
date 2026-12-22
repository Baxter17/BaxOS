import { TEAMS, type Card, type TeamId } from './types'

/*
 * VERBESSERN: Welche Video-Karten Thomas mit Wünschen zurückgeben kann und an wen. Remotion-Videos gehen an das
 * bauende Team samt Kritiker, 3D-Clips aus Blender an das 3D-Team (der Kritiker misst Reels mit Ton und passt
 * nicht zu einem stummen Figuren-Clip).
 */

/** Schlagwort der Vergleichs-Bibliothek (wie in videoBewertung.ts). */
const BENCHMARK = 'benchmark'

/** Selbst gebaute Videos (von einem Team gebaut, bewertet oder von BaxOS erzeugt), keine Vergleichsvideos. */
export function kannVerbessern(c: Pick<Card, 'kind' | 'asset' | 'tags' | 'source' | 'herkunft'>): boolean {
  return c.kind === 'video' && !!c.asset && !c.tags.includes(BENCHMARK) && (!!c.herkunft?.team || c.source === 'generiert')
}

/** Szene eines 3D-Clips: aus der Herkunft, bei älteren Karten aus der Notiz („Szene abc123“). */
export function clipSzene(c: Pick<Card, 'note' | 'tags' | 'herkunft'>): string | undefined {
  if (c.herkunft?.szene) return c.herkunft.szene
  if (!c.tags.includes('blender')) return undefined
  return /\bSzene ([a-z0-9]{6,24})\b/.exec(c.note ?? '')?.[1]
}

export const ist3dClip = (c: Pick<Card, 'note' | 'tags' | 'herkunft'>): boolean => !!c.herkunft?.szene || c.tags.includes('blender')

/** Team, das die neue Fassung baut: das bauende, sonst 3D für Blender-Clips, sonst Content. */
export function verbessernTeam(c: Pick<Card, 'team' | 'note' | 'tags' | 'herkunft'>): TeamId {
  const ok = (t: unknown): t is TeamId => typeof t === 'string' && TEAMS.some((x) => x.id === t)
  if (ok(c.herkunft?.team)) return c.herkunft.team
  if (ok(c.team)) return c.team
  return ist3dClip(c) ? '3d' : 'content'
}

/** Eine Zeile ohne Steuerzeichen und Anführungszeichen, gekürzt (Titel und Ordner können von Agenten stammen). */
export const zeile = (t: string, max: number): string => t.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/[„“"]/g, '').trim().slice(0, max)

/** Auftrag an das Team. brief nur, wenn die Karte im Board noch existiert. */
export function verbessernAuftrag(c: Pick<Card, 'id' | 'title' | 'note' | 'tags' | 'team' | 'herkunft'>, wuensche: string, brief?: string, referenzen: string[] = []): { team: TeamId; titel: string; text: string; karten: string[]; basis?: string; art: '3d' | 'video' } {
  const h = c.herkunft ?? {}
  const team = verbessernTeam(c)
  const name = zeile(c.title, 80) || 'Video'
  const titel = `Verbessern: ${name}`.slice(0, 80)
  const kopf = ['Meine Wünsche:', wuensche, '', 'So gehst du vor:']
  if (ist3dClip(c)) {
    const szene = clipSzene(c)
    return {
      team,
      titel,
      art: '3d',
      karten: [c.id],
      text: [
        `Verbessern: 3D-Clip „${name}“ (Karte ${c.id}${szene ? `, Szene ${szene}` : ''}). Diese Fassung gefällt mir so nicht.`,
        '',
        ...kopf,
        `1. Setz meine Wünsche in der Szene ${szene ?? 'des Clips (steht in der Notiz der Karte)'} um. Ändere nur, was sie verlangen: Figur, Licht, Format und der durchsichtige Hintergrund bleiben.`,
        '2. Zeig mir die geänderten Stellen mit blender_probe und frag mich mit ask_approval, bevor du renderst.',
        '3. Rendere mit blender_render als neue Karte mit demselben Titel. Die alte Karte bleibt.',
        '4. Nenne mir die neue Karte und je Wunsch: umgesetzt oder nicht, mit Grund.'
      ].join('\n')
    }
  }
  const wo = h.projekt ? `im Remotion-Projekt „${zeile(h.projekt, 120)}“${h.komposition ? `, Komposition „${h.komposition}“` : ''}${h.branch ? ` (Arbeitskopie vom Branch ${h.branch})` : ''}` : 'im Remotion-Projekt, aus dem das Video stammt (steht in der Notiz der Video-Karte; findest du es nicht, frag mich)'
  return {
    team,
    titel,
    art: 'video',
    karten: [c.id, ...(brief ? [brief] : []), ...referenzen],
    ...(h.branch ? { basis: h.branch } : {}),
    text: [
      `Verbessern: Video „${name}“ (Karte ${c.id}). Diese Fassung gefällt mir so nicht.`,
      '',
      ...kopf,
      `1. Ruf video_bewerten mit karte ${c.id}${brief ? ` und brief ${brief}` : ''} auf. Der Kritiker prüft meine Wünsche gegen Brief, Marke und Bibliothek und macht daraus konkrete Änderungen. Das zählt nicht als Bewertungsrunde.`,
      `2. Setz die Änderungen ${wo} um. Ändere nur, was die Wünsche und die Liste des Kritikers verlangen.`,
      `3. Rendere mit remotion_rendern und ruf video_bewerten mit der neuen Karte${brief ? ` und brief ${brief}` : ''} auf. Der Kritiker prüft dann, ob meine Wünsche erfüllt sind.`,
      ...(referenzen.length ? [`Meine Referenz gilt weiter: Karte ${referenzen.join(', ')}. Tempo, Schnitt und Bewegung kommen von dort, das Design aus der Marke.`] : []),
      '4. Nenne mir die neue Video-Karte und je Wunsch: umgesetzt oder nicht, mit Grund.'
    ].join('\n')
  }
}
