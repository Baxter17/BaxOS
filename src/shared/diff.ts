export interface DiffLine {
  /** '=' unverändert, '+' neu, '-' entfällt */
  op: '=' | '+' | '-'
  text: string
}

/** Zeilenweiser Unterschied (längste gemeinsame Teilfolge). Für Skill-Texte von wenigen hundert Zeilen gedacht. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before ? before.replace(/\r\n/g, '\n').trimEnd().split('\n') : []
  const b = after ? after.replace(/\r\n/g, '\n').trimEnd().split('\n') : []
  // Zu große Texte nicht vergleichen, sondern als Ganzes ersetzen, damit die Oberfläche nicht hängt.
  if (a.length * b.length > 400_000) return [...a.map((text) => ({ op: '-' as const, text })), ...b.map((text) => ({ op: '+' as const, text }))]
  const n = a.length
  const m = b.length
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: '=', text: a[i] })
      i++
      j++
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ op: '-', text: a[i++] })
    else out.push({ op: '+', text: b[j++] })
  }
  while (i < n) out.push({ op: '-', text: a[i++] })
  while (j < m) out.push({ op: '+', text: b[j++] })
  return out
}

/** Erfolgsquote in Alltagssprache: „8 von 10 Aufgaben bestanden“. */
export function outcomeText(o: { runs: number; passed: number } | undefined, noun: { one: string; many: string; none: string } = { one: 'Aufgabe', many: 'Aufgaben', none: 'Noch keine Aufgabe geprüft' }): string {
  if (!o || !o.runs) return noun.none
  return `${o.passed} von ${o.runs} ${o.runs === 1 ? noun.one : noun.many} bestanden`
}
