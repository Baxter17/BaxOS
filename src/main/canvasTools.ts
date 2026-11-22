import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'

/*
 * Werkzeuge der Agents für den Canvas und die Design-Systeme. Die Daten liegen im Main-Prozess;
 * call(method) schickt die Anfrage dorthin (agentWorker.ts meldet die Werkzeuge nur an).
 */

type Call = (method: string) => (params: Record<string, unknown>) => Promise<{ content: { type: 'text'; text: string }[] }>

const quellen = z
  .array(z.object({ datei: z.string().describe('Dateiname aus bax-asset://a/<datei>'), karte: z.string().optional().describe('ID der Board-Karte, aus der das Bild stammt'), baustein: z.string().optional().describe('ID des Bausteins der Marke') }))
  .max(20)
  .optional()
  .describe('Quelle jedes neu eingefügten Bildes')

export function canvasTools(call: Call) {
  return [
    tool('canvas_list', 'Listet Seiten und Elemente des Canvas im Referenz-Board: ID, Name, Zustand (Entwurf, freigegeben, umgesetzt), Größe, Fassung und ob Thomas seit deiner letzten Fassung von Hand geändert hat.', { seite: z.string().optional().describe('ID einer Seite, leer = alle') }, call('canvas_list')),
    tool('canvas_get', 'Liest ein Canvas-Element vollständig: HTML, CSS, Notiz, angeheftete Hinweise und den Unterschied zu deiner letzten Fassung. Handänderungen von Thomas darin gelten.', { id: z.string() }, call('canvas_get')),
    tool(
      'canvas_add',
      'Legt ein neues Element als Entwurf auf dem Canvas an: echtes HTML und CSS, Farben und Maße nur als var(--token) des Design-Systems. Keine Skripte, keine fremden Adressen; Bilder nur als bax-asset://a/<datei> aus dem Board.',
      {
        name: z.string().max(80),
        html: z.string().max(200000),
        css: z.string().max(60000).optional(),
        breite: z.number().int().min(40).max(4000).describe('Breite in Pixeln, z. B. 390 für ein Handy'),
        hoehe: z.number().int().min(40).max(4000),
        seite: z.string().optional().describe('ID der Seite, leer = erste Seite'),
        system: z.string().optional().describe('ID des Design-Systems, leer = das der Seite'),
        variante_von: z.string().optional().describe('ID eines Elements: legt eine Variante rechts daneben an'),
        nachbau_karte: z.string().optional().describe('ID der Board-Karte (Bildschirmfoto), aus der du nachbaust'),
        quellen
      },
      call('canvas_add')
    ),
    tool(
      'canvas_set',
      'Speichert eine neue Fassung eines Elements (immer als Entwurf). Hat Thomas seit deinem letzten Lesen von Hand geändert, wird nichts gespeichert und du bekommst seinen Stand: übernimm ihn und schreib erneut.',
      { id: z.string(), html: z.string().max(200000).optional(), css: z.string().max(60000).optional(), breite: z.number().int().min(40).max(4000).optional(), hoehe: z.number().int().min(40).max(4000).optional(), notiz: z.string().max(60).optional().describe('Kurz: was geändert wurde'), quellen },
      call('canvas_set')
    ),
    tool('canvas_note', 'Heftet eine Notiz an eine Stelle eines Elements (x und y als Anteil 0 bis 1 von links und oben).', { id: z.string(), text: z.string().max(400), x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional() }, call('canvas_note')),
    tool('design_get', 'Liest ein Design-System: Tokens mit Werten, Regeln und Komponenten. Ohne Angabe: das für deine Aufgabe geltende, sonst die Liste.', { system: z.string().optional().describe('Name oder ID') }, call('design_get'))
  ]
}

/** Namen der Werkzeuge, die der Main-Prozess über canvasHub beantwortet. */
export const CANVAS_METHODS = new Set(['canvas_list', 'canvas_get', 'canvas_add', 'canvas_set', 'canvas_note', 'design_get', 'canvas_gate', 'canvas_blocked'])
