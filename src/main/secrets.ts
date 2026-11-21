import { isObject, readJson, writeJson } from './store'

export interface Cipher {
  available(): boolean
  encrypt(text: string): Buffer
  decrypt(data: Buffer): string
}

export const SECRET_NAME = /^[A-Z][A-Z0-9_]{2,40}$/

/**
 * Zugangsdaten für Verbindungen. Auf der Festplatte stehen nur verschlüsselte Werte
 * (Schlüsselbund des Betriebssystems über Electron safeStorage). Ohne verfügbare
 * Verschlüsselung wird nichts gespeichert.
 */
export class Secrets {
  private data: Record<string, string> = {}

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {
    this.data = readJson<Record<string, string>>(file, {}, { valid: (v): v is Record<string, string> => isObject(v) && Object.values(v).every((x) => typeof x === 'string') })
  }

  available(): boolean {
    return this.cipher.available()
  }

  has(name: string): boolean {
    return name in this.data
  }

  get(name: string): string | undefined {
    if (!this.has(name) || !this.cipher.available()) return undefined
    try {
      return this.cipher.decrypt(Buffer.from(this.data[name], 'base64'))
    } catch {
      return undefined
    }
  }

  /** Speichert oder löscht (leerer Wert) einen Eintrag. Gibt eine Fehlermeldung zurück oder ''. */
  set(name: string, value: string): string {
    if (!SECRET_NAME.test(name)) return 'Ungültiger Name.'
    const v = value.trim()
    if (!v) delete this.data[name]
    else {
      if (!this.cipher.available()) return 'Auf diesem Rechner ist keine sichere Ablage verfügbar. Der Wert wurde nicht gespeichert.'
      if (v.length > 4000) return 'Der Wert ist zu lang.'
      this.data[name] = this.cipher.encrypt(v).toString('base64')
    }
    writeJson(this.file, this.data)
    return ''
  }

  /** Alle entschlüsselten Werte, nur für den Start von Agent-Läufen im Main-Prozess. */
  all(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const name of Object.keys(this.data)) {
      const v = this.get(name)
      if (v !== undefined) out[name] = v
    }
    return out
  }
}
