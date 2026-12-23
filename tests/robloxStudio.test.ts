import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { oeffneInStudio, spielDatei } from '../src/main/robloxStudio'
import { ROBLOX_EXECUTOR_RULES } from '../src/main/robloxTeam'

const T0 = Date.UTC(2026, 11, 23, 12) / 1000
let dir: string
let offen: string[]
const auf = async (p: string): Promise<string> => (offen.push(basename(p)), '')
const lege = (name: string, minuten: number, inhalt = 'x'): void => {
  const p = join(dir, name)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, inhalt)
  utimesSync(p, T0 + minuten * 60, T0 + minuten * 60)
}
const ordnerZeit = (name: string, minuten: number): void => utimesSync(join(dir, name), T0 + minuten * 60, T0 + minuten * 60)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'studio-'))
  offen = []
  lege('src/client/Start.client.luau', 0)
  lege('default.project.json', 0)
  ordnerZeit('src/client', 0)
  ordnerZeit('src', 0)
})

describe('In Roblox Studio öffnen', () => {
  it('öffnet die neueste gebaute Spieldatei, nicht den Zwischenschritt, die Sperrdatei oder eine leere Datei', async () => {
    lege('bau/Alt.rbxl', 5)
    lege('bau/Clean-a-Haunted-Hotel.rbxl', 10)
    lege('bau/Clean-a-Haunted-Hotel.rbxl.lock', 20)
    lege('bau/roh.rbxl', 20)
    lege('bau/Leer.rbxl', 20, '')
    lege('Wurzel.rbxl', 30)
    expect((await oeffneInStudio(dir, false, auf)).art).toBe('offen')
    expect(offen).toEqual(['Clean-a-Haunted-Hotel.rbxl'])
  })

  it('warnt bei neuerem Code und öffnet erst mit „Trotzdem öffnen“', async () => {
    lege('bau/Spiel.rbxl', 10)
    lege('src/client/Start.client.luau', 11)
    expect((await oeffneInStudio(dir, false, auf)).art).toBe('alt')
    expect(offen).toEqual([])
    expect((await oeffneInStudio(dir, true, auf)).art).toBe('offen')
    expect(offen).toEqual(['Spiel.rbxl'])
  })

  it('merkt auch gelöschten Code, Notizen und Tests zählen nicht', async () => {
    lege('bau/Spiel.rbxl', 10)
    lege('CLAUDE.md', 50)
    lege('tests/regeln.luau', 50)
    expect((await oeffneInStudio(dir, false, auf)).art).toBe('offen')
    ordnerZeit('src/client', 12)
    expect((await oeffneInStudio(dir, false, auf)).art).toBe('alt')
  })

  it('sagt klar, wenn Datei, Ordner oder Projekt fehlen oder Studio nicht aufgeht', async () => {
    expect((await oeffneInStudio(dir, false, auf)).art).toBe('fehlt')
    expect((await oeffneInStudio(null, false, auf)).art).toBe('fehler')
    lege('bau/Spiel.rbxl', 10)
    expect((await oeffneInStudio(dir, false, async () => 'kein Programm')).text).toContain('Ist es installiert')
    rmSync(dir, { recursive: true })
    expect((await oeffneInStudio(dir, false, auf)).art).toBe('fehler')
    expect(offen).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('folgt keiner Verknüpfung aus dem Projekt hinaus', () => {
    mkdirSync(join(dir, 'bau'))
    symlinkSync('/etc/hostname', join(dir, 'bau', 'Spiel.rbxl'))
    expect(spielDatei(dir)).toBeNull()
  })

  it('das Team baut die Datei nach jeder Änderung und schützt von Hand Gespeichertes', () => {
    expect(ROBLOX_EXECUTOR_RULES).toContain('baust du zum Schluss die Spieldatei neu')
    expect(ROBLOX_EXECUTOR_RULES).toContain('Leg vorher eine Kopie daneben')
  })
})
