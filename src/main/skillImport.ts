import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import * as zlib from 'node:zlib'
import type { TeamId } from '../shared/types'
import type { SkillImportItem, SkillImportPick, SkillImportPreview, SkillImportResult } from '../shared/skillImportTypes'
import { isSensitive } from './policy'
import { slugify, type Skills } from './skills'
import { writeFileAtomic } from './store'

/*
 * Skills von außen übernehmen: ZIP-Archiv, einzelne Markdown-Datei oder GitHub-Repo (als ZIP geladen).
 * Ablauf: Quelle lesen → jede SKILL.md wird ein Skill, die Dateien in ihrem Ordner gehören dazu → Vorschau →
 * Thomas wählt aus und ordnet Teams zu → Skills.install legt an (oder neue Version) und kopiert die Dateien.
 * Fremder Inhalt wird nie ungesehen zur Arbeitsanweisung: ohne Vorschau und Auswahl wird nichts übernommen.
 * ZIP wird ohne Zusatzpaket gelesen (node:zlib), damit das kleine Update ohne Installer reicht.
 */

/** Größtes Archiv (ZIP-Datei oder Download von GitHub). */
export const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
/** Höchstens so viel wird bei einem Import insgesamt geschrieben. */
export const MAX_TOTAL_BYTES = 200 * 1024 * 1024
/** Größte einzelne Datei in einem Skill. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024
/** Größte SKILL.md. */
export const MAX_SKILL_MD_BYTES = 1024 * 1024
/** Alle SKILL.md einer Vorschau zusammen (ausgepackt), damit ein kleines Archiv nicht den Speicher füllt. */
export const MAX_PREVIEW_MD_BYTES = 25 * 1024 * 1024
/** Höchstens so viele Einträge im Archiv. */
export const MAX_ENTRIES = 20_000
/** Höchstens so viele Skills je Import. */
export const MAX_SKILLS = 500
/** So viele Dateinamen je Skill gehen in die Vorschau. */
const FILES_SHOWN = 200
/** Download von GitHub bricht nach so langer Zeit ab. */
export const DOWNLOAD_TIMEOUT_MS = 120_000
/** Ab dieser Repo-Größe (laut GitHub) lädt BaxOS nicht das ganze Archiv, sondern nur die Skill-Ordner einzeln. */
export const LARGE_REPO_BYTES = 60 * 1024 * 1024
/** Höchstens so viele Dateien lädt der Einzelabruf aus einem großen Repo. */
export const MAX_SINGLE_FILES = 2000
/** So viele Dateien lädt der Einzelabruf gleichzeitig. */
const PARALLEL = 8

/** Fehler mit einem Satz für Thomas. */
export class ImportError extends Error {}

// ── ZIP lesen ───────────────────────────────────────────────────────────────

export interface ZipEntry {
  name: string
  method: number
  flags: number
  crc: number
  compressed: number
  size: number
  offset: number
  dir: boolean
  link: boolean
}

const DAMAGED = 'Das ZIP-Archiv ist beschädigt.'

/** Name eines Eintrags: UTF-8, wenn es gültig ist (auch ohne Kennzeichen, wie bei macOS), sonst Latin-1. */
function entryName(raw: Buffer, utf8: boolean): string {
  if (utf8) return raw.toString('utf8')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch {
    return raw.toString('latin1')
  }
}

/** Inhaltsverzeichnis eines ZIP-Archivs. ZIP64 und verschlüsselte Archive werden abgelehnt. */
export function listZip(buf: Buffer, maxEntries = MAX_ENTRIES): ZipEntry[] {
  if (buf.length < 22) throw new ImportError('Die Datei ist kein ZIP-Archiv.')
  let eocd = -1
  for (let i = buf.length - 22, min = Math.max(0, buf.length - 22 - 0xffff); i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new ImportError('Die Datei ist kein ZIP-Archiv.')
  const count = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw new ImportError('Das ZIP-Archiv ist zu groß (ZIP64). Pack weniger Dateien hinein.')
  if (count > maxEntries) throw new ImportError(`Das ZIP-Archiv hat ${count} Einträge, erlaubt sind ${maxEntries}.`)
  if (cdOffset + cdSize > buf.length) throw new ImportError(DAMAGED)
  const out: ZipEntry[] = []
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ImportError(DAMAGED)
    const madeBy = buf.readUInt16LE(p + 4)
    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const crc = buf.readUInt32LE(p + 16)
    const compressed = buf.readUInt32LE(p + 20)
    const size = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const ext = buf.readUInt32LE(p + 38)
    const offset = buf.readUInt32LE(p + 42)
    if (p + 46 + nameLen > buf.length) throw new ImportError(DAMAGED)
    if (compressed === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw new ImportError('Das ZIP-Archiv ist zu groß (ZIP64). Pack weniger Dateien hinein.')
    const name = entryName(buf.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0)
    const unix = madeBy >> 8 === 3
    const mode = (ext >>> 16) & 0o170000
    out.push({
      name,
      method,
      flags,
      crc,
      compressed,
      size,
      offset,
      dir: name.endsWith('/') || name.endsWith('\\') || (unix && mode === 0o040000) || (!unix && (ext & 0x10) !== 0),
      link: unix && mode === 0o120000
    })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** Inhalt eines Eintrags. Prüft Größe und Prüfsumme, damit ein gefälschter Kopf nicht mehr auspackt als angegeben. */
export function extractZip(buf: Buffer, e: ZipEntry): Buffer {
  if (e.flags & 1) throw new ImportError('Das ZIP-Archiv ist verschlüsselt. Pack es ohne Passwort.')
  const p = e.offset
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) throw new ImportError(DAMAGED)
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28)
  const end = start + e.compressed
  if (end > buf.length) throw new ImportError(DAMAGED)
  const raw = buf.subarray(start, end)
  let data: Buffer
  if (e.method === 0) data = Buffer.from(raw)
  else if (e.method === 8) {
    try {
      data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, e.size) })
    } catch {
      throw new ImportError(DAMAGED)
    }
  } else throw new ImportError(`„${e.name}“ ist mit einem Verfahren gepackt, das BaxOS nicht liest. Pack das Archiv neu (Standard-ZIP).`)
  if (data.length !== e.size) throw new ImportError(DAMAGED)
  if (typeof zlib.crc32 === 'function' && (zlib.crc32(data) >>> 0) !== e.crc >>> 0) throw new ImportError(DAMAGED)
  return data
}

// ── Quelle als Dateiliste ───────────────────────────────────────────────────

/** Eine Datei der Quelle. path: relativ, mit / getrennt, ohne „..“. */
export interface SourceFile {
  path: string
  size: number
  read(): Buffer
}

/** Ordner, die nie mitkommen. */
const SKIP_DIRS = new Set(['node_modules', '__pycache__', '__macosx'])

/**
 * Sicherer relativer Pfad oder null: keine absoluten Pfade, kein „..“, keine Laufwerksbuchstaben,
 * keine Steuerzeichen. Backslashes gelten als Trenner.
 */
export function safeRelPath(name: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(name)) return null
  const n = name.replace(/\\/g, '/')
  if (n.startsWith('/') || /^[A-Za-z]:/.test(n)) return null
  const parts = n.split('/').filter((x) => x !== '' && x !== '.')
  if (!parts.length || parts.some((x) => x === '..')) return null
  return parts.join('/')
}

/**
 * Dateien eines ZIP-Archivs. strip: oberste Ebene weglassen (GitHub packt alles in owner-repo-sha/).
 * sub: nur dieser Ordner, als neue oberste Ebene. Verknüpfungen und Ordner fallen weg.
 */
export function zipFiles(buf: Buffer, opts: { strip?: boolean; sub?: string } = {}): { files: SourceFile[]; links: number } {
  const files: SourceFile[] = []
  let links = 0
  const sub = opts.sub ? safeRelPath(opts.sub) : null
  for (const e of listZip(buf)) {
    if (e.dir) continue
    let path = safeRelPath(e.name)
    if (!path) continue
    if (opts.strip) {
      const i = path.indexOf('/')
      if (i < 0) continue
      path = path.slice(i + 1)
    }
    if (sub) {
      if (!path.startsWith(`${sub}/`)) continue
      path = path.slice(sub.length + 1)
    }
    if (e.link) {
      links++
      continue
    }
    files.push({ path, size: e.size, read: () => extractZip(buf, e) })
  }
  return { files, links }
}

// ── SKILL.md lesen ──────────────────────────────────────────────────────────

/** Wert in YAML-Anführungszeichen. */
function unquoteYaml(v: string): string {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try {
      return String(JSON.parse(v))
    } catch {
      return v.slice(1, -1)
    }
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'")
  return v.replace(/\s+#.*$/, '')
}

/**
 * Kopf einer SKILL.md (YAML-Frontmatter) und Anleitung. Versteht key: value, Werte in Anführungszeichen,
 * mehrzeilige Werte (| und > sowie eingerückte Folgezeilen). Verschachteltes wird als Text gelesen.
 * Alle Werte kommen einzeilig zurück.
 */
export function parseSkillMarkdown(text: string): { meta: Record<string, string>; body: string; head: boolean } {
  const t = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  // Kopf zwischen zwei ---, auch leer (---\n---).
  const m = /^---[ \t]*\n(?:([\s\S]*?)\n)??---[ \t]*(?:\n|$)/.exec(t)
  if (!m) return { meta: {}, body: t.trim(), head: false }
  const meta: Record<string, string> = {}
  const lines = (m[1] ?? '').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const km = /^([A-Za-z0-9_-]+)[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/.exec(lines[i])
    if (!km) continue
    const key = km[1].toLowerCase()
    let value = (km[2] ?? '').trim()
    const more: string[] = []
    while (i + 1 < lines.length && (/^[ \t]+\S/.test(lines[i + 1]) || (lines[i + 1].trim() === '' && i + 2 < lines.length && /^[ \t]+\S/.test(lines[i + 2])))) {
      more.push(lines[++i].trim())
    }
    if (/^[|>][+-]?\d*$/.test(value)) value = more.join(' ')
    else if (more.length) {
      // Mehrzeiliger Wert ohne Blockzeichen: Anführungszeichen umfassen die ganze Folge.
      value = [value, ...more].filter(Boolean).join(' ')
    }
    meta[key] = unquoteYaml(value.replace(/\s+/g, ' ').trim())
  }
  return { meta, body: t.slice(m[0].length).trim(), head: true }
}

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** Erster Absatz der Anleitung ohne Überschriften und Markdown-Zeichen, als Beschreibung zum Ersatz. */
export function firstParagraph(body: string): string {
  for (const block of body.split(/\n\s*\n/)) {
    const lines = block
      .split('\n')
      .filter((l) => !/^\s*(#|```|<!--|---|\|)/.test(l))
      .join(' ')
    const plain = oneLine(lines.replace(/[*_`>]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'))
    if (plain.length >= 10) return plain.slice(0, 200)
  }
  return ''
}

// ── Skills in der Quelle finden ─────────────────────────────────────────────

const SCRIPT = /\.(py|sh|bash|zsh|fish|js|mjs|cjs|ts|mts|cts|rb|pl|php|ps1|psm1|bat|cmd|exe|dll|so|dylib|jar|go|rs|swift|lua|r|applescript|scpt|command)$/i

export interface StagedItem {
  item: SkillImportItem
  name: string
  description: string
  body: string
  license?: string
  files: { rel: string; size: number; read(): Buffer }[]
}

export interface Staged {
  preview: SkillImportPreview
  items: Map<string, StagedItem>
}

const parentDir = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const lastPart = (p: string): string => p.slice(p.lastIndexOf('/') + 1)
const isSkillMd = (p: string): boolean => lastPart(p).toLowerCase() === 'skill.md'

/** Grund, warum eine Datei im Skill-Ordner nicht mitkommt, oder null. rel ist relativ zum Skill-Ordner. */
function skipReason(rel: string, size: number): 'versteckt' | 'Zugangsdaten' | 'reserviert' | 'zu groß' | null {
  const parts = rel.toLowerCase().split('/')
  if (parts.some((x) => x.startsWith('.') || SKIP_DIRS.has(x))) return 'versteckt'
  if (isSensitive(rel)) return 'Zugangsdaten'
  // Diese Namen verwaltet BaxOS selbst im Skill-Ordner. Ohne Rücksicht auf Groß- und Kleinschreibung,
  // weil macOS und Windows sie gleich behandeln (changelog.md würde CHANGELOG.md überschreiben).
  if (parts[0] === 'versions' || (parts.length === 1 && (parts[0] === 'changelog.md' || parts[0] === 'stats.json'))) return 'reserviert'
  if (size > MAX_FILE_BYTES) return 'zu groß'
  return null
}

/**
 * Dateien, die auf macOS oder Windows kollidieren würden: gleicher Name bis auf Groß- und Kleinschreibung
 * (README.md und readme.md) oder eine Datei mit dem Namen eines Ordners (a und a/b). Die erste gewinnt.
 */
function nameClashes(rels: string[]): Set<string> {
  const dirs = new Set<string>()
  for (const r of rels) {
    const parts = r.toLowerCase().split('/')
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  const files = new Set<string>()
  const out = new Set<string>()
  for (const r of rels) {
    const l = r.toLowerCase()
    if (files.has(l) || dirs.has(l)) out.add(r)
    else files.add(l)
  }
  return out
}

const fmtBytes = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/**
 * Baut aus den Dateien einer Quelle die Vorschau. Jede SKILL.md (Groß- und Kleinschreibung egal) ist ein Skill,
 * alle Dateien in ihrem Ordner gehören dazu, außer sie liegen unter einer tieferen SKILL.md.
 * fallbackName: Name, wenn weder Kopf noch Ordner einen hergeben (Dateiname, Repo-Name).
 */
export function stageFiles(files: SourceFile[], src: { source: string; kind: SkillImportPreview['kind']; fallbackName: string; links?: number }): Staged {
  const dirs = [...new Set(files.filter((f) => isSkillMd(f.path)).map((f) => parentDir(f.path)))].sort((a, b) => a.localeCompare(b))
  if (!dirs.length) throw new ImportError(src.kind === 'github' ? 'In diesem Repo gibt es keine SKILL.md.' : 'In der Datei gibt es keine SKILL.md.')
  const notes: string[] = []
  if (dirs.length > MAX_SKILLS) {
    notes.push(`Die Quelle hat ${dirs.length} Skills. Angezeigt werden die ersten ${MAX_SKILLS}.`)
    dirs.length = MAX_SKILLS
  }
  // Tiefster Skill-Ordner zuerst, damit verschachtelte Skills ihre Dateien behalten.
  const deepest = [...dirs].sort((a, b) => b.split('/').length - a.split('/').length || b.length - a.length)
  const owner = (path: string): string | null => deepest.find((d) => d === '' || path.startsWith(`${d}/`)) ?? null
  const byDir = new Map<string, SourceFile[]>(dirs.map((d) => [d, []]))
  const main = new Map<string, SourceFile>()
  for (const f of files) {
    const d = owner(f.path)
    if (d === null) continue
    if (isSkillMd(f.path) && parentDir(f.path) === d) {
      // Mehrere Schreibweisen im selben Ordner: SKILL.md vor skill.md.
      const cur = main.get(d)
      if (!cur || lastPart(f.path) === 'SKILL.md') main.set(d, f)
      continue
    }
    byDir.get(d)!.push(f)
  }

  const items = new Map<string, StagedItem>()
  let mdTotal = 0
  for (const d of dirs) {
    const md = main.get(d)!
    const others = byDir.get(d)!
    const rel = (p: string): string => (d ? p.slice(d.length + 1) : p)
    const kept: StagedItem['files'] = []
    const skipped = new Map<string, number>()
    for (const f of others) {
      const r = rel(f.path)
      const why = skipReason(r, f.size)
      if (why) skipped.set(why, (skipped.get(why) ?? 0) + 1)
      else kept.push({ rel: r, size: f.size, read: f.read })
    }
    // Reihenfolge der Quelle entscheidet, welche von zwei kollidierenden Dateien bleibt.
    const clashing = nameClashes(kept.map((f) => f.rel))
    if (clashing.size) {
      skipped.set('gleicher Name', clashing.size)
      kept.splice(0, kept.length, ...kept.filter((f) => !clashing.has(f.rel)))
    }
    kept.sort((a, b) => a.rel.localeCompare(b.rel))
    const fallback = d ? lastPart(d) : src.fallbackName
    const itemNotes: string[] = []
    let invalid: string | undefined
    let parsed: ReturnType<typeof parseSkillMarkdown> = { meta: {}, body: '', head: false }
    if (md.size > MAX_SKILL_MD_BYTES) invalid = `Die SKILL.md ist größer als ${fmtBytes(MAX_SKILL_MD_BYTES)}.`
    else if (mdTotal + md.size > MAX_PREVIEW_MD_BYTES) invalid = `Die Quelle hat zu viel Anleitungstext für eine Vorschau (über ${fmtBytes(MAX_PREVIEW_MD_BYTES)}). Importier weniger auf einmal, etwa einen Unterordner des Repos.`
    else {
      mdTotal += md.size
      try {
        const raw = md.read()
        const text = new TextDecoder('utf-8', { fatal: true }).decode(raw)
        if (text.includes('\u0000')) invalid = 'Die SKILL.md ist keine Textdatei.'
        else parsed = parseSkillMarkdown(text)
      } catch (err) {
        invalid = err instanceof ImportError ? err.message : 'Die SKILL.md ist keine Textdatei in UTF-8.'
      }
    }
    if (!invalid && !parsed.body) invalid = 'Die Anleitung in der SKILL.md ist leer.'
    const heading = /^#\s+(.+)$/m.exec(parsed.body)?.[1]
    const name = oneLine(parsed.meta.name || fallback || heading || 'Skill').slice(0, 60)
    let description = oneLine(parsed.meta.description ?? '')
    if (!invalid && !description) {
      description = firstParagraph(parsed.body)
      itemNotes.push(parsed.head ? 'Im Kopf fehlt eine Beschreibung, BaxOS nimmt den ersten Absatz.' : 'Die Datei hat keinen Kopf mit Name und Beschreibung, BaxOS nimmt Ordnername und ersten Absatz.')
    }
    if (description.length > 200) {
      description = `${description.slice(0, 199).trimEnd()}…`
      itemNotes.push('Die Beschreibung ist auf 200 Zeichen gekürzt.')
    }
    if (parsed.meta['allowed-tools']) itemNotes.push('Die Angabe allowed-tools gilt in BaxOS nicht, die Rechte regelt BaxOS selbst.')
    const scripts = kept.filter((f) => SCRIPT.test(f.rel)).map((f) => f.rel)
    if (scripts.length) itemNotes.push(`Enthält ${scripts.length === 1 ? 'ein Skript' : `${scripts.length} Skripte`}. Bevor ein Team eines ausführt, fragt BaxOS dich im Master.`)
    const skippedCount = [...skipped.values()].reduce((a, b) => a + b, 0)
    if (skippedCount) itemNotes.push(`${skippedCount} ${skippedCount === 1 ? 'Datei bleibt' : 'Dateien bleiben'} draußen (${[...skipped.keys()].join(', ')}).`)
    const item: SkillImportItem = {
      id: d,
      path: d,
      name,
      slug: slugify(name),
      description,
      files: kept.slice(0, FILES_SHOWN).map((f) => f.rel),
      fileCount: kept.length,
      bytes: md.size + kept.reduce((a, f) => a + f.size, 0),
      scripts: scripts.slice(0, 20),
      notes: itemNotes,
      ...(invalid ? { invalid } : {})
    }
    items.set(d, { item, name, description, body: parsed.body, ...(parsed.meta.license ? { license: oneLine(parsed.meta.license).slice(0, 120) } : {}), files: kept })
  }

  // Gleicher Name zweimal in der Quelle: Hinweis an allen außer dem ersten.
  const firstBySlug = new Map<string, string>()
  for (const s of items.values()) {
    if (s.item.invalid) continue
    const first = firstBySlug.get(s.item.slug)
    if (first === undefined) firstBySlug.set(s.item.slug, s.item.path)
    else s.item.notes.unshift(`Gleicher Name wie der Skill in „${first || 'oberste Ebene'}“. Je Team geht nur einer.`)
  }

  const all = files.map((f) => f.path.split('/'))
  const has = (test: (parts: string[]) => boolean): boolean => all.some(test)
  if (has((p) => p.includes('.claude-plugin') || p.includes('.mcp.json') || ['commands', 'agents', 'hooks'].some((x) => p.slice(0, -1).includes(x)))) {
    notes.push('Die Quelle enthält auch Befehle, Agents, Hooks oder MCP-Server. Die übernimmt BaxOS nicht, nur die Skills.')
  }
  if (src.links) notes.push(`${src.links} ${src.links === 1 ? 'Verknüpfung bleibt' : 'Verknüpfungen bleiben'} draußen.`)
  return { preview: { id: randomUUID(), source: src.source, kind: src.kind, items: [...items.values()].map((x) => x.item), notes }, items }
}

/** Eine einzelne Markdown-Datei als Skill. Der Dateiname zählt nicht, die Datei ist immer die SKILL.md. */
export function stageMarkdown(data: Buffer, fileName: string, parentFolder: string): Staged {
  if (data.length > MAX_SKILL_MD_BYTES) throw new ImportError(`Die Datei ist größer als ${fmtBytes(MAX_SKILL_MD_BYTES)}.`)
  const base = fileName.replace(/\.(md|markdown)$/i, '')
  const fallback = base.toLowerCase() === 'skill' ? parentFolder || base : base
  return stageFiles([{ path: 'SKILL.md', size: data.length, read: () => data }], { source: fileName, kind: 'datei', fallbackName: fallback })
}

// ── GitHub ──────────────────────────────────────────────────────────────────

export interface GithubRef {
  owner: string
  repo: string
  /** Rest der Adresse nach /tree/ oder /blob/: Branch und Ordner, noch nicht getrennt. */
  rest: string[]
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const REPO = /^[A-Za-z0-9._-]{1,100}$/

/**
 * owner/repo, https://github.com/owner/repo, …/tree/<branch>/<ordner>, …/blob/<branch>/<ordner>/SKILL.md
 * oder git@github.com:owner/repo.git. null, wenn es keine GitHub-Adresse ist.
 */
export function parseGithub(input: string): GithubRef | null {
  let s = input.trim().replace(/[?#].*$/, '')
  const ssh = /^git@github\.com:(.+)$/i.exec(s)
  if (ssh) s = ssh[1]
  else {
    s = s.replace(/^https?:\/\//i, '').replace(/^www\./i, '')
    if (/^github\.com\//i.test(s)) s = s.slice('github.com/'.length)
    else if (/^[^/]+\.[a-z]{2,}\//i.test(s)) return null
  }
  let parts: string[]
  try {
    parts = s.split('/').filter(Boolean).map((x) => decodeURIComponent(x))
  } catch {
    return null
  }
  if (parts.length < 2) return null
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/i, '')
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === '.' || repo === '..') return null
  let rest: string[] = []
  if (parts.length > 2) {
    if (parts[2] !== 'tree' && parts[2] !== 'blob') return null
    rest = parts.slice(3)
    // Nach dem Dekodieren: kein %2F oder %2E%2E, das die API-Adresse auf ein anderes Repo lenken könnte.
    if (rest.some((x) => x === '..' || x === '.' || /[\\/]/.test(x))) return null
    // Datei-Adresse (blob/…/SKILL.md): der Ordner der Datei zählt.
    if (parts[2] === 'blob' && rest.length > 1 && /\.(md|markdown)$/i.test(rest[rest.length - 1])) rest = rest.slice(0, -1)
  }
  return { owner, repo, rest }
}

/** Mögliche Aufteilungen in Branch und Ordner (Branch-Namen dürfen / enthalten), kürzester Branch zuerst. */
export function refCandidates(rest: string[]): { ref?: string; path: string }[] {
  if (!rest.length) return [{ path: '' }]
  const out: { ref?: string; path: string }[] = []
  for (let k = 1; k <= Math.min(rest.length, 4); k++) out.push({ ref: rest.slice(0, k).join('/'), path: rest.slice(k).join('/') })
  return out
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** Archiv größer als erlaubt: dann lädt BaxOS die Skill-Ordner einzeln (stageGithubTree). */
class TooBigError extends ImportError {}

class HttpError extends ImportError {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

/** Liest den Körper einer Antwort, höchstens max Byte. */
async function readCapped(res: Response, max: number): Promise<Buffer> {
  const len = Number(res.headers.get('content-length') ?? '')
  if (len > max) throw new TooBigError(`Das Repo ist als Archiv größer als ${fmtBytes(max)}.`)
  if (!res.body) return Buffer.from(await res.arrayBuffer())
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      throw new TooBigError(`Das Repo ist als Archiv größer als ${fmtBytes(max)}.`)
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}

async function zipball(g: GithubRef, ref: string | undefined, deps: { fetch: Fetch; token?: string; maxBytes: number; timeoutMs: number }): Promise<Buffer> {
  const url = `https://api.github.com/repos/${g.owner}/${g.repo}/zipball${ref ? `/${ref.split('/').map(encodeURIComponent).join('/')}` : ''}`
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), deps.timeoutMs)
  try {
    let res: Response
    try {
      res = await deps.fetch(url, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'BaxOS', 'X-GitHub-Api-Version': '2022-11-28', ...(deps.token ? { Authorization: `Bearer ${deps.token}` } : {}) },
        redirect: 'follow',
        signal: ac.signal
      })
    } catch {
      throw new ImportError(ac.signal.aborted ? 'GitHub antwortet nicht. Versuch es gleich noch einmal.' : 'GitHub ist nicht erreichbar. Prüf die Internetverbindung.')
    }
    if (res.status === 404) throw new HttpError(404, 'Repo oder Branch nicht gefunden. Prüf die Adresse. Für ein privates Repo trag unter Verbindungen ein GitHub-Token ein.')
    if (res.status === 401) throw new HttpError(401, 'GitHub lehnt das Token ab. Prüf es unter Verbindungen.')
    if (res.status === 403 || res.status === 429) {
      const limited = res.headers.get('x-ratelimit-remaining') === '0' || res.status === 429
      throw new HttpError(res.status, limited ? 'GitHub begrenzt gerade die Abrufe. Versuch es später noch einmal oder trag unter Verbindungen ein GitHub-Token ein.' : 'GitHub verweigert den Zugriff auf dieses Repo.')
    }
    if (!res.ok) throw new HttpError(res.status, `GitHub meldet einen Fehler (${res.status}). Versuch es später noch einmal.`)
    try {
      return await readCapped(res, deps.maxBytes)
    } catch (err) {
      if (err instanceof ImportError) throw err
      throw new ImportError(ac.signal.aborted ? 'Der Download von GitHub dauert zu lange. Versuch es noch einmal oder lad den Skill-Ordner als ZIP herunter.' : 'Der Download von GitHub brach ab. Versuch es noch einmal.')
    }
  } finally {
    clearTimeout(timer)
  }
}

const apiHeaders = (token: string | undefined, accept = 'application/vnd.github+json'): Record<string, string> => ({ Accept: accept, 'User-Agent': 'BaxOS', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) })
const encPath = (p: string): string => p.split('/').map(encodeURIComponent).join('/')

/** Fehlermeldung zu einer abgelehnten Antwort von GitHub (gleiche Sätze wie beim Archiv). */
function httpError(res: Response): HttpError {
  if (res.status === 404) return new HttpError(404, 'Repo oder Branch nicht gefunden. Prüf die Adresse. Für ein privates Repo trag unter Verbindungen ein GitHub-Token ein.')
  if (res.status === 401) return new HttpError(401, 'GitHub lehnt das Token ab. Prüf es unter Verbindungen.')
  if (res.status === 403 || res.status === 429) {
    const limited = res.headers.get('x-ratelimit-remaining') === '0' || res.status === 429
    return new HttpError(res.status, limited ? 'GitHub begrenzt gerade die Abrufe. Versuch es später noch einmal oder trag unter Verbindungen ein GitHub-Token ein.' : 'GitHub verweigert den Zugriff auf dieses Repo.')
  }
  return new HttpError(res.status, `GitHub meldet einen Fehler (${res.status}). Versuch es später noch einmal.`)
}

/** Ein Abruf mit Zeitgrenze. Antwortet GitHub nicht, ein Satz für Thomas. */
async function call(fetch: Fetch, url: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, { headers, redirect: 'follow', signal })
  } catch {
    throw new ImportError(signal.aborted ? 'GitHub antwortet nicht. Versuch es gleich noch einmal.' : 'GitHub ist nicht erreichbar. Prüf die Internetverbindung.')
  }
}

/** Größe des Repos laut GitHub in Byte, oder null, wenn die Abfrage nicht klappt (dann wie bisher über das Archiv). */
async function repoBytes(g: GithubRef, deps: { fetch: Fetch; token?: string }): Promise<number | null> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), 20_000)
  try {
    for (const token of deps.token ? [deps.token, undefined] : [undefined]) {
      const res = await call(deps.fetch, `https://api.github.com/repos/${g.owner}/${g.repo}`, apiHeaders(token), ac.signal).catch(() => null)
      if (!res) return null
      if (res.ok) {
        const v = (await res.json().catch(() => null)) as { size?: unknown } | null
        return typeof v?.size === 'number' ? v.size * 1024 : null
      }
      if (!token || ![401, 403, 404].includes(res.status)) return null
    }
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Großes Repo: Dateiliste über die API (2 Abrufe), dann nur die Dateien der Skill-Ordner einzeln von raw.githubusercontent.com.
 * Dateien, die stageFiles ohnehin auslässt (versteckt, Zugangsdaten, zu groß), werden gar nicht erst geladen.
 */
async function stageGithubTree(g: GithubRef, c: { ref?: string; path: string }, deps: { fetch: Fetch; token?: string; timeoutMs: number }): Promise<Staged> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), deps.timeoutMs)
  try {
    // Ein Token, das GitHub ablehnt, wird für öffentliche Repos einmal weggelassen, wie beim Archiv.
    let token = deps.token
    const api = async (url: string, accept?: string): Promise<Response> => {
      let res = await call(deps.fetch, url, apiHeaders(token, accept), ac.signal)
      if (!res.ok && token && [401, 403, 404].includes(res.status)) {
        token = undefined
        res = await call(deps.fetch, url, apiHeaders(undefined, accept), ac.signal)
      }
      if (!res.ok) throw httpError(res)
      return res
    }
    const sha = (await (await api(`https://api.github.com/repos/${g.owner}/${g.repo}/commits/${encPath(c.ref ?? 'HEAD')}`, 'application/vnd.github.sha')).text()).trim()
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new ImportError('GitHub liefert keinen gültigen Stand für diesen Branch.')
    const tree = (await (await api(`https://api.github.com/repos/${g.owner}/${g.repo}/git/trees/${sha}?recursive=1`)).json().catch(() => null)) as { tree?: { path?: unknown; mode?: unknown; type?: unknown; size?: unknown }[]; truncated?: unknown } | null
    if (!tree || !Array.isArray(tree.tree)) throw new ImportError('GitHub liefert keine Dateiliste für dieses Repo.')
    if (tree.truncated === true) throw new ImportError('Das Repo hat zu viele Dateien für eine Vorschau. Gib den Ordner des Skills direkt an, etwa …/tree/main/skills/name.')

    const sub = c.path ? safeRelPath(c.path) : null
    const entries: { path: string; full: string; size: number }[] = []
    let links = 0
    for (const e of tree.tree) {
      if (e.type !== 'blob' || typeof e.path !== 'string') continue
      const full = safeRelPath(e.path)
      if (!full) continue
      let path = full
      if (sub) {
        if (!path.startsWith(`${sub}/`)) continue
        path = path.slice(sub.length + 1)
      }
      if (e.mode === '120000') {
        links++
        continue
      }
      entries.push({ path, full, size: typeof e.size === 'number' ? e.size : 0 })
    }
    if (sub && !entries.length) throw new ImportError(`Den Ordner „${c.path}“ gibt es in diesem Repo nicht.`)

    // Welche Dateien gehören zu einem Skill: dieselbe Regel wie in stageFiles (tiefster Ordner mit SKILL.md).
    const dirs = [...new Set(entries.filter((f) => isSkillMd(f.path)).map((f) => parentDir(f.path)))].sort((a, b) => b.split('/').length - a.split('/').length || b.length - a.length)
    const wanted = entries.filter((f) => {
      const d = dirs.find((x) => x === '' || f.path.startsWith(`${x}/`))
      if (d === undefined) return false
      if (isSkillMd(f.path) && parentDir(f.path) === d) return f.size <= MAX_SKILL_MD_BYTES
      return skipReason(d ? f.path.slice(d.length + 1) : f.path, f.size) === null
    })
    const bytes = wanted.reduce((a, f) => a + f.size, 0)
    if (wanted.length > MAX_SINGLE_FILES || bytes > MAX_TOTAL_BYTES) {
      throw new ImportError(`Die Skills in diesem Repo haben zusammen ${wanted.length} Dateien (${fmtBytes(bytes)}). Gib den Ordner eines einzelnen Skills an, etwa …/tree/main/skills/name.`)
    }

    // Laden, höchstens PARALLEL gleichzeitig. Am festen Stand (sha), damit Liste und Inhalt zusammenpassen.
    const data = new Map<string, Buffer>()
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < wanted.length) {
        const f = wanted[next++]
        const res = await call(deps.fetch, `https://raw.githubusercontent.com/${g.owner}/${g.repo}/${sha}/${encPath(f.full)}`, { 'User-Agent': 'BaxOS', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ac.signal)
        if (!res.ok) throw httpError(res)
        try {
          data.set(f.path, await readCapped(res, Math.max(f.size, 1) + 1024))
        } catch (err) {
          if (err instanceof TooBigError) throw new ImportError(`Die Datei „${f.full}“ ist größer als angekündigt.`)
          throw new ImportError(ac.signal.aborted ? 'Der Download von GitHub dauert zu lange. Versuch es noch einmal oder gib den Ordner eines einzelnen Skills an.' : 'Der Download von GitHub brach ab. Versuch es noch einmal.')
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL, wanted.length) }, worker))

    const files: SourceFile[] = entries.map((f) => ({
      path: f.path,
      size: data.get(f.path)?.length ?? f.size,
      read: () => {
        const b = data.get(f.path)
        // Nicht geladen heißt: stageFiles lässt die Datei ohnehin aus. Kommt sie doch hierher, ist das ein Fehler in BaxOS.
        if (!b) throw new ImportError(`Die Datei „${f.path}“ wurde nicht geladen.`)
        return b
      }
    }))
    const label = `github.com/${g.owner}/${g.repo}${c.ref ? `/tree/${c.ref}` : ''}${c.path ? `/${c.path}` : ''}`
    return stageFiles(files, { source: label, kind: 'github', fallbackName: c.path ? lastPart(c.path) : g.repo, links })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Lädt ein Repo (oder einen Ordner daraus) als ZIP über die GitHub-API und baut die Vorschau.
 * Mit Token auch private Repos. Lehnt GitHub das Token ab, wird einmal ohne Token versucht (öffentliche Repos).
 * Große Repos (laut GitHub über LARGE_REPO_BYTES, oder das Archiv sprengt die Grenze): nur die Skill-Ordner, Datei für Datei.
 */
export async function stageGithub(input: string, deps: { fetch: Fetch; token?: string; maxBytes?: number; timeoutMs?: number }): Promise<Staged> {
  const g = parseGithub(input)
  if (!g) throw new ImportError('Das ist keine GitHub-Adresse. Erwartet wird owner/repo oder https://github.com/owner/repo.')
  const opts = { fetch: deps.fetch, maxBytes: deps.maxBytes ?? MAX_ARCHIVE_BYTES, timeoutMs: deps.timeoutMs ?? DOWNLOAD_TIMEOUT_MS }
  const large = ((await repoBytes(g, deps)) ?? 0) > Math.min(LARGE_REPO_BYTES, opts.maxBytes)
  let last: ImportError | null = null
  for (const c of refCandidates(g.rest)) {
    try {
      if (large) return await stageGithubTree(g, c, { fetch: deps.fetch, token: deps.token, timeoutMs: opts.timeoutMs })
      let buf: Buffer
      try {
        try {
          buf = await zipball(g, c.ref, { ...opts, token: deps.token })
        } catch (err) {
          if (!(err instanceof HttpError) || !deps.token || ![401, 403, 404].includes(err.status)) throw err
          buf = await zipball(g, c.ref, opts)
        }
      } catch (err) {
        // Archiv doch zu groß (Größe laut GitHub fehlte oder war zu klein): Skill-Ordner einzeln.
        if (err instanceof TooBigError) return await stageGithubTree(g, c, { fetch: deps.fetch, token: deps.token, timeoutMs: opts.timeoutMs })
        throw err
      }
      const { files, links } = zipFiles(buf, { strip: true, sub: c.path || undefined })
      if (c.path && !files.length) throw new ImportError(`Den Ordner „${c.path}“ gibt es in diesem Repo nicht.`)
      const label = `github.com/${g.owner}/${g.repo}${c.ref ? `/tree/${c.ref}` : ''}${c.path ? `/${c.path}` : ''}`
      return stageFiles(files, { source: label, kind: 'github', fallbackName: c.path ? lastPart(c.path) : g.repo, links })
    } catch (err) {
      // Nicht gefunden: vielleicht enthält der Branch-Name einen Schrägstrich, nächste Aufteilung versuchen.
      if (err instanceof HttpError && err.status === 404) {
        last = err
        continue
      }
      throw err
    }
  }
  throw last ?? new ImportError('Repo nicht gefunden.')
}

/** ZIP-Datei von der Platte (Inhalt schon gelesen). */
export function stageZip(buf: Buffer, fileName: string): Staged {
  const { files, links } = zipFiles(buf)
  return stageFiles(files, { source: fileName, kind: 'zip', fallbackName: fileName.replace(/\.zip$/i, ''), links })
}

// ── Vorschauen bis zum Übernehmen ───────────────────────────────────────────

/** Hält Vorschauen im Speicher, bis du übernimmst oder abbrichst. Höchstens drei, je 30 Minuten. */
export class ImportStage {
  private readonly m = new Map<string, { staged: Staged; at: number }>()

  constructor(
    private readonly ttlMs = 30 * 60_000,
    private readonly max = 3,
    private readonly now = (): number => Date.now()
  ) {}

  put(staged: Staged): SkillImportPreview {
    for (const [id, x] of this.m) if (this.now() - x.at > this.ttlMs) this.m.delete(id)
    while (this.m.size >= this.max) this.m.delete(this.m.keys().next().value!)
    this.m.set(staged.preview.id, { staged, at: this.now() })
    return staged.preview
  }

  get(id: string): Staged | null {
    const x = this.m.get(id)
    if (!x) return null
    if (this.now() - x.at > this.ttlMs) {
      this.m.delete(id)
      return null
    }
    return x.staged
  }

  drop(id: string): void {
    this.m.delete(id)
  }
}

// ── Übernehmen ──────────────────────────────────────────────────────────────

/**
 * Legt die gewählten Skills in den Teams an (oder als neue Version) und kopiert ihre Dateien in den Skill-Ordner.
 * Jeder Skill für sich: ein Fehler bei einem hält die anderen nicht auf.
 */
export function installStaged(st: Staged, picks: SkillImportPick[], deps: { skills: Pick<Skills, 'install' | 'folder'>; isTeam: (v: unknown) => v is TeamId; today?: string }): SkillImportResult {
  const result: SkillImportResult = { installed: [], errors: [] }
  const chosen: { s: StagedItem; team: TeamId }[] = []
  const seen = new Set<string>()
  for (const p of picks) {
    const s = st.items.get(p.id)
    if (!s || !deps.isTeam(p.team)) {
      result.errors.push('Ein gewählter Skill gehört nicht zu dieser Vorschau.')
      continue
    }
    if (s.item.invalid) {
      result.errors.push(`„${s.name}“: ${s.item.invalid}`)
      continue
    }
    const key = `${p.team}/${s.item.slug}`
    if (seen.has(key)) {
      result.errors.push(`„${s.name}“ ist für dasselbe Team zweimal gewählt. Übernommen wurde nur der erste.`)
      continue
    }
    seen.add(key)
    chosen.push({ s, team: p.team })
  }
  const total = chosen.reduce((a, c) => a + c.s.item.bytes, 0)
  if (total > MAX_TOTAL_BYTES) return { installed: [], errors: [`Die Auswahl ist ${fmtBytes(total)} groß, erlaubt sind ${fmtBytes(MAX_TOTAL_BYTES)}. Wähl weniger Skills.`] }

  for (const { s, team } of chosen) {
    let r: ReturnType<Skills['install']> = null
    let written = 0
    try {
      // Erst alles lesen und prüfen, dann schreiben: ein beschädigtes Archiv oder ein Namenskonflikt
      // mit vorhandenen Dateien lässt keinen halben Skill zurück.
      const root = resolve(deps.skills.folder(team, s.item.slug))
      const data = s.files.map((f) => ({ rel: f.rel, dest: resolve(root, ...f.rel.split('/')), buf: f.read() }))
      const blocked = data.find((f) => !f.dest.startsWith(root + sep) || blocksWrite(root, f.dest))
      if (blocked) {
        result.errors.push(`„${s.name}“: Die Datei „${blocked.rel}“ passt nicht zu den vorhandenen Dateien des Skills im Team. Nichts übernommen.`)
        continue
      }
      // Geänderte Dateien (etwa ein Skript) ergeben eine neue Version, auch wenn die Anleitung gleich bleibt.
      const changed = data.filter((f) => !sameFile(f.dest, f.buf)).length
      const from = `importiert aus ${st.preview.source}${s.item.path && st.preview.kind !== 'datei' ? ` (${s.item.path})` : ''}${s.license ? `, Lizenz: ${s.license}` : ''}`
      r = deps.skills.install(team, s.name, s.description, s.body, from, deps.today, changed > 0)
      if (!r) {
        result.errors.push(`„${s.name}“ konnte nicht angelegt werden.`)
        continue
      }
      for (const f of data) {
        mkdirSync(dirname(f.dest), { recursive: true })
        writeFileAtomic(f.dest, f.buf)
        written++
      }
      result.installed.push({ team, name: r.info.name, slug: r.info.slug, version: r.info.version, updated: r.updated, unchanged: r.unchanged, files: written })
    } catch (err) {
      const why = err instanceof ImportError ? err.message : 'Dateien konnten nicht geschrieben werden.'
      if (r) {
        // Der Skill steht schon, nur Dateien fehlen: so melden, dass es sichtbar bleibt.
        result.installed.push({ team, name: r.info.name, slug: r.info.slug, version: r.info.version, updated: r.updated, unchanged: r.unchanged, files: written })
        result.errors.push(`„${s.name}“: ${why} ${s.files.length - written} von ${s.files.length} Dateien fehlen.`)
      } else result.errors.push(`„${s.name}“: ${why}`)
    }
  }
  return result
}

/** true, wenn an dest nicht geschrieben werden darf: ein Ordner oder eine Verknüpfung liegt dort oder auf dem Weg dahin eine Datei. */
function blocksWrite(root: string, dest: string): boolean {
  const parts = dest.slice(root.length + 1).split(sep)
  let p = root
  for (let i = 0; i < parts.length; i++) {
    p = join(p, parts[i])
    let st: ReturnType<typeof lstatSync>
    try {
      st = lstatSync(p)
    } catch {
      return false
    }
    if (st.isSymbolicLink()) return true
    if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) return true
  }
  return false
}

const sameFile = (p: string, buf: Buffer): boolean => {
  try {
    return readFileSync(p).equals(buf)
  } catch {
    return false
  }
}
