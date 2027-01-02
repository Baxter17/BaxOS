import { createSdkMcpServer, getSessionInfo, query, tool, type Options } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { RunRequest, UsageEntry, WorkerEvent, WorkerRequest } from '../shared/types'
import { agentEnv, draftLockVerdict, mcpReadOnly, toolVerdict, uiWriteTargets, WEB_TOOLS, type Decision, type Roots } from './policy'
import { sonderBrowser, sonderDienst, type Sonder } from './anfrageFreigabe'
import { canvasTools } from './canvasTools'
import { mdPaths, skillRead, toolText } from '../shared/facts'
import { werkzeugHinweis } from '../shared/zwischenfrage'
import { chatTools } from './chatTools'
import { fremdesWerkzeug, projektSdkOptions, skillAufruf, type HookUrteil } from './projektwissen' // PROJEKTWISSEN
import { RobloxSpeicherstand } from './robloxTeam'

// Läuft als Electron-utilityProcess, getrennt von Fenster und Main-Prozess.
const port = (process as unknown as { parentPort: { on(e: 'message', cb: (m: { data: WorkerRequest }) => void): void; postMessage(m: WorkerEvent): void } }).parentPort

let abort: AbortController | null = null
const pending = new Map<string, (allow: boolean) => void>()
const rpcs = new Map<string, (result: string) => void>()
let rpcSeq = 0

/** Anfrage an den Main-Prozess. Endet der Lauf vorher, kommt „Abgebrochen.“. */
function rpc(runId: string, method: string, params: Record<string, unknown>): Promise<string> {
  const rpcId = `${runId}-${rpcSeq++}`
  return new Promise<string>((resolve) => {
    rpcs.set(rpcId, resolve)
    port.postMessage({ type: 'rpc', runId, rpcId, method, params })
  })
}

/**
 * Erst Entwurf, dann Code: schreibt der Aufruf eine Oberflächen-Datei, fragt der Worker beim Main-Prozess,
 * ob für die Aufgabe ein Entwurf freigegeben ist. Alles außer „frei“ gilt als gesperrt.
 */
async function draftLock(runId: string, tool: string, input: Record<string, unknown>, roots: Roots): Promise<Decision | null> {
  const targets = uiWriteTargets(tool, input, roots)
  if (!targets.length) return null
  const state = await rpc(runId, 'canvas_gate', { files: targets })
  const d = draftLockVerdict(tool, input, roots, state !== 'frei')
  if (d.verdict === 'deny') await rpc(runId, 'canvas_blocked', { files: targets.map((t) => t.split(/[\\/]/).pop() ?? t) })
  return d
}

/** 3D: Blender-Werkzeuge, nur für das 3D-Team (RunRequest.blender). Ausführung in blenderJobs.ts. */
function blenderTools(call: (method: string) => (params: Record<string, unknown>) => Promise<{ content: { type: 'text'; text: string }[] }>) {
  const format = z.enum(['9:16', '16:9', '1:1', '4:5'])
  return [
    tool(
      'blender_szene',
      'Baut eine 3D-Szene in Blender aus deinem Python-Skript (bpy) und rendert ein Vorschaubild. BaxOS prüft das Skript vorher: nur bpy, bmesh, mathutils, math, random, colorsys, itertools; keine Dateien, kein Netz, kein System. Bilder und Modelle aus dem Board nur über baxos.bild(karte) und baxos.modell(karte), Schriften über baxos.schrift(), Materialien über baxos.material(), Licht über baxos.studio(). Die Szene startet leer (30 fps, Bild 1 bis 90). Mit szene überarbeitest du eine vorhandene Szene (das Skript baut sie ganz neu). Liefert die Szenen-ID, Angaben zur Szene und den Pfad der Vorschau (mit Read ansehen) oder die Fehler mit Zeilennummer.',
      {
        skript: z.string().max(120000).describe('Vollständiges Blender-Python-Skript, das die Szene von leer an aufbaut'),
        titel: z.string().max(120).optional(),
        szene: z.string().max(40).optional().describe('ID einer vorhandenen Szene, um sie neu zu bauen'),
        format: format.optional().describe('Bildformat, Standard 9:16 (1080×1920)'),
        bilder: z.array(z.string()).max(12).optional().describe('IDs von Bild-Karten, die das Skript mit baxos.bild(id) laden darf'),
        modelle: z.array(z.string()).max(4).optional().describe('IDs von 3D-Modell-Karten (.glb) für baxos.modell(id)'),
        polyhaven: z.array(z.string()).max(12).optional().describe('IDs von Poly Haven (HDRI, Textur, Modell; CC0) für baxos.hdri, baxos.pbr, baxos.requisite. BaxOS lädt sie vor dem Bau. Suchen mit blender_polyhaven.'),
        blendkit: z.array(z.string()).max(8).optional().describe('IDs von Blendkit (Häuser, Bäume, Autos, Möbel, Materialien) für baxos.blendkit_modell und baxos.blendkit_material. BaxOS lädt sie vor dem Bau. Suchen mit blender_blendkit.'),
        vorschau: z.number().int().min(0).max(100000).optional().describe('Bildnummer der Vorschau, Standard die Mitte'),
        schritt: z.number().int().min(1).max(8).optional().describe('Bauschritt: 1 Formen, 2 Grundfarbe, 3 Textur, 4 Oberfläche, 5 Licht, 6 Nebel, 7 Regen, 8 Nachbearbeitung. Das Prüfbild zeigt nur diesen Schritt (1 als graues Tonmodell, bis 4 in neutralem Licht). Pflicht bei neuen Szenen mit einer Welt (Haus, Straße, Raum, Story).'),
        ausgelassen: z.array(z.number().int().min(3).max(7)).max(3).optional().describe('Schritte, die diese Szene nicht braucht: 3 Textur (Comic, Voxel), 6 Nebel, 7 Regen'),
        befund: z.string().max(400).optional().describe('Ab Schritt 2 Pflicht: was du am Prüfbild des vorigen Schritts gesehen hast und warum es stimmt. Thomas liest das im Chat.')
      },
      call('blender_szene')
    ),
    tool(
      'blender_polyhaven',
      'Sucht bei Poly Haven (polyhaven.com, alles CC0) nach echten HDRIs (Licht und Spiegelungen: studio, room, window, sunset), Texturen (Material: wood, concrete, fabric, leather, paper, marble) und Modellen (Requisiten: plant, lamp, chair, book, camera). Liefert IDs für blender_szene unter polyhaven. Suchwörter auf Englisch.',
      { art: z.enum(['hdri', 'textur', 'modell']), suche: z.string().max(80).optional().describe('Wörter, die in Name, Kategorie oder Tags vorkommen, z. B. "studio soft" oder "oak wood"'), kategorie: z.string().max(60).optional().describe('Kategorie von Poly Haven, z. B. indoor, studio, wood, furniture') },
      call('blender_polyhaven')
    ),
    tool(
      'blender_blendkit',
      'Sucht bei Blendkit (blendkit.com, früher BlenderKit) nach fertigen 3D-Modellen (Häuser, Wohnungen, Bäume, Autos, Möbel, Zäune: modern house, apartment building, pine tree, car, sofa) und Materialien (snow, brick, roof tiles, plaster, grass). Ohne Full-Plan nur kostenlose. Liefert IDs für blender_szene unter blendkit, mit Maßen in Metern und Flächenzahl. Mit vorschau: true auch Vorschaubilder der ersten Treffer (mit Read ansehen). Suchwörter auf Englisch.',
      { art: z.enum(['modell', 'material']), suche: z.string().max(80).describe('Wörter auf Englisch, z. B. "modern house", "snow ground", "pine tree"'), vorschau: z.boolean().optional().describe('Vorschaubilder der ersten 8 Treffer laden (zum Auswählen mit Read ansehen)') },
      call('blender_blendkit')
    ),
    tool('blender_probe', 'Rendert bis zu 8 Bilder einer Szene (Standard in voller Auflösung, so sieht Thomas sie im Chat) und legt sie verkleinert als eine Kachel zusammen (mit Read ansehen). Nutze das, um Bewegung, Licht und Bildaufbau mit den Referenzen zu vergleichen, bevor du den ganzen Clip renderst. Meldet auch eine grobe Renderzeit für den ganzen Clip.', { szene: z.string().max(40), bilder: z.array(z.number().int().min(0).max(100000)).max(8).optional().describe('Bildnummern, Standard 4 gleichmäßig verteilt'), skala: z.number().min(0.2).max(1).optional().describe('Größe, Standard 1 (volle Auflösung). 0.5 nur für schnelle Zwischenstände: Thomas sieht auch diese Bilder und hält sie sonst für unscharf.') }, call('blender_probe')),
    tool('blender_render', 'Rendert die ganze Szene (oder von bis) in voller Größe und legt den Clip als Video-Karte in den Medien ab. Kann je nach Grafikkarte viele Minuten dauern, der Fortschritt steht im Chat. Liefert die Karten-ID für die clip-Szene im Drehbuch.', { szene: z.string().max(40), titel: z.string().max(120).optional(), von: z.number().int().min(0).max(100000).optional(), bis: z.number().int().min(0).max(100000).optional() }, call('blender_render')),
    tool('blender_modell', 'Exportiert die Szene als 3D-Modell (.glb) in die Medien, Thomas sieht es im Board im Reiter 3D. Texte und Kurven vorher in Netze umwandeln.', { szene: z.string().max(40), titel: z.string().max(120).optional() }, call('blender_modell'))
  ]
}

/** BaxOS-eigene Werkzeuge. Die Daten liegen im Main-Prozess, der Worker fragt dort an. */
function boardServer(runId: string, extra: { blender?: boolean } = {}): Options['mcpServers'] {
  const call = (method: string) => async (params: Record<string, unknown>) => {
    const result = await rpc(runId, method, params)
    return { content: [{ type: 'text' as const, text: result }] }
  }
  const kategorie = z.enum(['UI-Design', 'Content', 'Marketing', 'Motion', 'Coding', 'Sonstiges'])
  return {
    baxos: createSdkMcpServer({
      name: 'baxos',
      tools: [
        // Chats lesen einander und hinterlassen Nachrichten und Todos (chatTools.ts, Daten in handover.ts).
        ...chatTools(call),
        tool('board_search', 'Sucht Karten: Referenzen (von Thomas gesammelt, Referenz-Board) und Medien (von Teams erzeugt: Bilder, Videos, 3D, Texte, Artifacts). Liefert ID, Referenz oder Medium, Art, Kategorie, Titel und Kurztext. Als Vorbild für Stil und Wirkung zählen Referenzen; Medien sind frühere Ergebnisse.', { suche: z.string().describe('Suchbegriffe, leer = neueste Karten'), kategorie: kategorie.optional(), ablage: z.enum(['alle', 'referenzen', 'medien']).optional().describe('Standard alle') }, call('board_search')),
        tool('board_get', 'Liest eine Karte vollständig. Bei Bildern kommt der Dateipfad zurück, den du mit Read ansehen kannst. Lange Texte und Artifacts kommen in Stücken zu 8000 Zeichen: steht am Ende „weiter mit ab“, rufe board_get mit dieser Zahl erneut auf.', { id: z.string(), ab: z.number().int().min(0).optional().describe('Ab diesem Zeichen weiterlesen (aus dem Hinweis am Ende)') }, call('board_get')),
        tool('board_add', 'Legt einen Text oder Link als Karte in den Medien ab (nicht im Referenz-Board; dort sammelt nur Thomas).', { titel: z.string(), art: z.enum(['text', 'url']), inhalt: z.string().describe('Text oder URL'), kategorie, tags: z.array(z.string()).max(6).optional() }, call('board_add')),
        tool('artifact_save', 'Speichert ein Arbeitsergebnis als Artifact (HTML-Seite, Markdown oder Text). Es erscheint als Tab und als Karte in den Medien.', { titel: z.string(), art: z.enum(['html', 'markdown', 'text']), inhalt: z.string(), kategorie }, call('artifact_save')),
        tool('image_generate', 'Erzeugt 1 bis 4 Bilder über den Bilddienst von Thomas und legt sie in den Medien ab. Dauert etwa eine Minute pro Bild. Nur nutzen, wenn der Auftrag Bilder verlangt.', { prompt: z.string().describe('Genaue Bildbeschreibung: Motiv, Stil, Licht, Text im Bild'), format: z.enum(['9:16', '1:1', '16:9', '4:5', '3:2']), anzahl: z.number().int().min(1).max(4), kategorie, referenzKarten: z.array(z.string()).max(4).optional().describe('IDs von Bild-Karten aus dem Board als Vorlage'), bausteine: z.array(z.string()).max(3).optional().describe('IDs von Bausteinen der Marke (Figur, Stil …). Ihre Bilder gehen als Referenz mit.') }, call('image_generate')),
        tool('baustein_get', 'Liest einen Baustein der Marke (Figur, Bewegung, Stil, Vorlage, Klang): wofür, so verwenden, Beschreibung und die Dateipfade seiner Karten. Ohne id: Liste aller Bausteine deines Teams.', { id: z.string().optional().describe('ID des Bausteins, leer = Liste') }, call('baustein_get')),
        tool('skill_vorschlag', 'Legt einen neuen Skill deines Teams als Vorschlag ab. Thomas bestätigt ihn unter Skills und Lernen, danach gilt er. Nutze das, wenn Thomas dich bittet, einen Skill anzulegen. Schreibe nie selbst in den Skill-Ordner und übergib das nicht an ein anderes Team.', { name: z.string().max(60), beschreibung: z.string().max(200).describe('Ein Satz: wofür der Skill da ist'), anleitung: z.string().max(8000).describe('Die Anleitung als nummerierte Schritte') }, call('skill_vorschlag')),
        tool('baustein_vorschlag', 'Legt einen Baustein der Marke als Entwurf ab, den Thomas bestätigt. Nur nutzen, wenn der Auftrag das verlangt (zum Beispiel einen Stil aus Referenzen ableiten).', { name: z.string().max(80), art: z.enum(['figur', 'bewegung', 'stil', 'vorlage', 'klang']), wofuer: z.string().max(240).describe('Ein Satz: wofür'), verwenden: z.string().max(240).describe('Ein Satz: so verwenden'), beschreibung: z.string().max(4000).describe('Beim Stil: Bildsprache, Farben, Schrift, was vermeiden. Beim Klang: Instrumente, Tempo, Stimmung, was vermeiden'), karten: z.array(z.string()).max(24).describe('IDs der Karten, die dazugehören') }, call('baustein_vorschlag')),
        tool('artifact_update', 'Speichert eine neue Version eines vorhandenen Artifacts. Frühere Versionen bleiben erhalten.', { id: z.string(), inhalt: z.string() }, call('artifact_update')),
        // Dies ist eine Regel für den Agenten, keine Schranke: ein Agent, der sie übergeht, wird hier
        // nicht aufgehalten. Die harte Schranke für Browser-Aktionen ist die Chrome-Freigabe in canUseTool.
        tool('ask_approval', 'Fragt Thomas vor dem Veröffentlichen, Senden, Löschen oder Kaufen um Freigabe und wartet auf seine Antwort. Führe die Aktion nur aus, wenn „Freigegeben“ zurückkommt. Nur dafür und für Entwürfe auf dem Canvas, nicht für einzelne Arbeitsschritte.', { aktion: z.string().max(200).describe('Was genau passieren soll, z. B. „Reel auf Instagram veröffentlichen“'), inhalt: z.string().max(8000).describe('Der vollständige Inhalt im Klartext: Text, Ziel, Konto, Betrag') }, call('ask_approval')),
        tool('calendar_list', 'Liest Termine aus dem Google Kalender von Thomas. Liefert Titel, Datum, Uhrzeit, Ort und die id zum Ändern.', { von: z.string().describe('Erster Tag JJJJ-MM-TT'), bis: z.string().describe('Letzter Tag JJJJ-MM-TT') }, call('calendar_list')),
        ...(() => {
          // Schreibende Kalender-Werkzeuge: der Main-Prozess legt jede Änderung im Master vor und führt sie erst nach der Freigabe aus.
          const termin = { titel: z.string().max(300), datum: z.string().describe('JJJJ-MM-TT'), bisDatum: z.string().optional().describe('Letzter Tag bei mehrtägigen Terminen'), start: z.string().optional().describe('HH:MM, leer bei ganztägig'), ende: z.string().optional().describe('HH:MM'), ganztaegig: z.boolean().optional(), ort: z.string().max(300).optional(), beschreibung: z.string().max(4000).optional() }
          return [
            tool('calendar_create', 'Legt einen Termin an. Hat Thomas die Anfrage noch nicht freigegeben, fragt BaxOS ihn vorher und wartet auf die Antwort.', termin, call('calendar_create')),
            tool('calendar_update', 'Ändert einen Termin (id aus calendar_list). Nur geänderte Felder angeben. Hat Thomas die Anfrage noch nicht freigegeben, fragt BaxOS ihn vorher.', { id: z.string(), ...termin, titel: termin.titel.optional(), datum: termin.datum.optional() }, call('calendar_update')),
            tool('calendar_delete', 'Löscht einen Termin (id aus calendar_list). Thomas gibt das Löschen im Master frei.', { id: z.string() }, call('calendar_delete'))
          ]
        })(),
        ...canvasTools(call),
        tool('modell_import', 'Legt ein 3D-Modell (.glb) von der Festplatte in den Medien ab, damit Thomas es in der 3D-Ansicht anschauen kann. Der Pfad muss im Arbeitsordner der Aufgabe oder im Temp-Ordner liegen. Bis 150 MB.', { pfad: z.string().max(500), titel: z.string().max(120), kategorie }, call('modell_import')),
        // ZUSCHAUEN: Seh-Notiz eines Videos (watch.ts). Inhalt kommt als Webinhalt markiert zurück.
        tool('video_ansehen', 'Liefert die Seh-Notiz einer Video-Karte (Szenen, Bewegungsregeln, Abschrift) und die Pfade der Schlüsselbilder und Bewegungsstreifen, die du mit Read ansiehst. Gibt es noch keine, startet die Auswertung und meldet „läuft“.', { karte: z.string().max(40).describe('ID der Video-Karte aus board_search') }, call('video_ansehen')),
        // KRITIKER: bewertet ein fertiges Video gegen Brief und Vergleichs-Bibliothek (videoBewertung.ts), eigener Lauf mit frischem Blick.
        tool('video_bewerten', 'Kritiker: bewertet ein fertig gerendertes Video (Video-Karte in den Medien, von remotion_rendern oder clip_import) unabhängig von dir. Maßstab sind der Video-Brief und die Vergleichsvideos von Thomas (Karten mit dem Schlagwort „benchmark“). Liefert Noten für Hook, Botschaft, Tempo, Lesbarkeit, Bildqualität, Marke und Abschluss, bis zu 5 konkrete Änderungen und das Urteil fertig oder nachbessern. Keine Grenze für Runden: bessere nach und ruf es mit der neuen Karte wieder auf, bis die Mindestlatte erreicht ist. Dauert einige Minuten.', { karte: z.string().max(40).describe('ID der Video-Karte'), brief: z.string().max(40).optional().describe('ID der Karte mit dem Video-Brief') }, call('video_bewerten')),
        // VIDEO: festes Schema (shared/video.ts), Vorlagen in resources/video. Erzähler und Render macht BaxOS.
        tool('video_rendern', 'Rendert ein Video aus einem Drehbuch (festes Schema, siehe Skill „Video erstellen“) und legt die MP4 in den Medien ab. Erzähler, Untertitel, Musik und Schnitt macht BaxOS. Dauert 1 bis 3 Minuten. Bei Fehlern im Drehbuch kommt eine Liste zurück: korrigieren und erneut aufrufen.', { drehbuch: z.union([z.string().max(300000), z.record(z.string(), z.unknown())]).describe('Das Drehbuch als JSON: {"titel","format":"9:16"|"4:5","musik":"ruhig"|"keine"|"klang:<id>","musikBeschreibung":"…","erzaehler":true|false,"stimme":"<ID aus stimmen_liste>","szenen":[…]}. Mit musikBeschreibung (Stimmung, Instrumente, Tempo) erzeugt BaxOS die Musik passend zur Marke. erzaehler false = keine Stimme, sprecher-Sätze nur als Untertitel. stimme wählt die Erzählerstimme für dieses Video, ohne stimme gilt die aus den Einstellungen.') }, call('video_rendern')),
        tool('video_probe', 'Rendert Probebilder eines Drehbuchs (ohne Ton, Zeiten geschätzt) und liefert Dateipfade, die du mit Read ansiehst. Nutze es vor video_rendern, um freie Szenen und 3D-Szenen mit den Referenzen zu vergleichen und Fehler im Code zu finden. Standard: je Szene zwei Bilder; mit szenen nur bestimmte (Nummern ab 1), mit zeiten genaue Sekunden. Höchstens 12 Bilder. Bewegungsprüfung: art "pruefen" misst das ganze Video und meldet Stellen ohne Bewegung (Pflicht vor video_rendern), art "streifen" mit von und bis (höchstens 3 s) legt 12 Bilder als ein Bild nebeneinander, um eine Bewegung Bild für Bild zu sehen. Referenz-Vergleich: art "vergleich" mit referenz (ID einer Video-Karte), ref_von/ref_bis und von/bis (höchstens 6 s) legt dieselbe Stelle aus Referenz und deinem Video untereinander und misst Bildwechsel, Bewegung, Farben und Helligkeit; ausschnitt schneidet den Videobereich einer Bildschirmaufnahme aus. Für ein fertig gerendertes Video (Remotion) gib statt drehbuch die karte an; das geht nur mit art "vergleich".', { drehbuch: z.union([z.string().max(300000), z.record(z.string(), z.unknown())]).optional(), karte: z.string().max(40).optional().describe('Statt drehbuch: ID deiner fertigen Video-Karte, nur mit art vergleich'), szenen: z.array(z.number().int().min(1).max(12)).max(12).optional(), zeiten: z.array(z.number().min(0).max(200)).max(12).optional(), art: z.enum(['bilder', 'pruefen', 'streifen', 'vergleich']).optional(), von: z.number().min(0).max(200).optional(), bis: z.number().min(0).max(200).optional(), referenz: z.string().max(40).optional(), ref_von: z.number().min(0).max(600).optional(), ref_bis: z.number().min(0).max(600).optional(), ausschnitt: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), b: z.number().min(0).max(1), h: z.number().min(0).max(1) }).partial().optional() }, call('video_probe')),
        // ART DIRECTOR: unabhängige Kritik der Bildqualität (videoTool.kritik, eigener Worker mit frischem Blick).
        tool('video_kritik', 'Art Director: ein unabhängiger Kritiker mit frischem Blick prüft je Szene ein Standbild deines Drehbuchs (mit der Referenz darüber oder daneben) auf Bildqualität: Welt und Set, Material, Licht, Tiefe, Schrift im Raum, Bildaufbau, Finish, und an drei Bildern der Szene, ob die App lebt (stehende Screens sind ein Befund). Er gibt eine Note von 1 bis 10 und höchstens 5 Befunde mit Lösung. Pflicht im Look-Durchgang vor video_rendern (siehe Skill „Video erstellen“). Dauert 2 bis 6 Minuten.', { drehbuch: z.union([z.string().max(300000), z.record(z.string(), z.unknown())]), referenz: z.string().max(40).optional().describe('ID der Referenz-Videokarte'), ausschnitt: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), b: z.number().min(0).max(1), h: z.number().min(0).max(1) }).partial().optional().describe('Videobereich einer Bildschirmaufnahme (Anteile 0 bis 1)'), ref_von: z.number().min(0).max(3600).optional().describe('Beginn der Handlung in der Referenz (s)'), ref_bis: z.number().min(0).max(3600).optional().describe('Ende der Handlung in der Referenz (s)'), zuordnung: z.array(z.object({ szene: z.number().int().min(1).max(99), ref_zeit: z.number().min(0).max(3600) })).max(16).optional().describe('Genaue Stelle der Referenz je Szene; sonst dieselbe relative Stelle'), szenen: z.array(z.number().int().min(1).max(99)).max(16).optional().describe('Nur diese Szenen (Nummern ab 1)'), vorgaben: z.string().max(1500).optional().describe('Bewusste Abweichungen von der Referenz, z. B. Farben der Marke') }, call('video_kritik')),
        tool('clip_import', 'Legt einen KI-Clip (z. B. aus ChatGPT/Sora im Browser erzeugt) als Video-Karte in den Medien ab, damit er in einer clip-Szene läuft. Entweder url (https-Adresse des Videos) oder pfad (Datei in Downloads, Arbeitsordner oder Temp). MP4, WebM, MOV bis 300 MB.', { url: z.string().url().optional(), pfad: z.string().max(500).optional(), titel: z.string().max(120), kategorie: kategorie.optional() }, call('clip_import')),
        tool('video_drehbuch', 'Liefert das Drehbuch (JSON) einer mit video_rendern erzeugten Video-Karte, damit du es für eine neue Fassung ändern kannst.', { karte: z.string().max(40) }, call('video_drehbuch')),
        // VIDEO-EDITOR: Skripte landen im Reiter „Skripte“ des Video-Werkzeugs, nicht im Referenz-Board.
        tool('skript_speichern', 'Legt ein Skript im Reiter „Skripte“ des Video-Editors ab (nicht im Referenz-Board). format: reel (Standard), beitrag (Bild und Text), karussell (mehrere Folien) oder story. Halte dich an das Format, das Thomas vorgibt: aus einem Beitrag wird nie ein Reel. Reel: eine Zeile = eine Szene, Zeile 1 der Hook (höchstens 4 Wörter), Zeilen neben einem Screen höchstens 40 Zeichen, eine Zeile mit Zahl und Einheit wird eine Zahl-Szene, die letzte Zeile „Marke · Claim · Adresse“ das Outro, höchstens 12 Zeilen. Beitrag, Karussell, Story: eine Zeile je Folie oder Absatz, Bildidee und Caption in die Zeilen oder die notiz. Mit id änderst du ein vorhandenes Skript.', { titel: z.string().max(80), text: z.string().max(4000).describe('Das Skript, eine Zeile pro Szene oder Folie'), format: z.enum(['reel', 'beitrag', 'karussell', 'story']).optional().describe('Standard reel'), notiz: z.string().max(500).optional().describe('Kurz für Thomas: Ziel, Hook-Formel, passende Screens, Caption'), id: z.string().max(24).optional() }, call('skript_speichern')),
        tool('skript_liste', 'Listet die Skripte im Reiter „Skripte“ des Video-Editors (ID, Titel, Zeilen).', {}, call('skript_liste')),
        tool('skript_lesen', 'Liefert ein Skript aus dem Reiter „Skripte“ (Titel, Text, Notiz).', { id: z.string().max(24) }, call('skript_lesen')),
        // LEITPLANKEN: Hook-Ideen in der zentralen Sammlung (leitplanken.ts), nur Marketing und Content.
        tool('hook_speichern', 'Legt eine starke Hook-Idee in der Hook-Sammlung von Thomas ab (Studio, Leitplanken). Marketing und Content bekommen die neuesten Hooks als Anregung in jeden Lauf. Nur Hooks, die wirklich packen: erste Sekunde, kurz, mit Zahl, Frage oder Behauptung. Keine Doppelten.', { text: z.string().max(200).describe('Der Hook, wie er im Video steht oder gesprochen wird'), notiz: z.string().max(300).optional().describe('Kurz: Herkunft, Formel oder wofür er passt') }, call('hook_speichern')),
        // KLANG: Musik und Geräusche von ElevenLabs auf dem Klang-Baustein der Marke (klang.ts), statt freier Stücke aus dem Netz.
        // MERKSÄTZE: Vault und Gedächtnis-Ordner sind für Agents gesperrt. Lernen geht über diese zwei Werkzeuge.
        tool('merksatz_speichern', 'Merkt sich eine Regel für alle künftigen Aufgaben dieser Art, als Stichwort und Regel (etwa „Adventskalender-Reel“ → „Türchen <Tag> steht im Outro.“). Nur für Wünsche und Korrekturen von Thomas oder Lehren, die er bestätigt hat. Bat Thomas ausdrücklich ums Merken, gilt der Merksatz sofort, sonst kommt er als Vorschlag zu Thomas.', { stichwort: z.string().max(60).describe('Art der Aufgabe, allgemein, z. B. „Instagram-Reel“; „Immer (alle Aufgaben)“ für alles'), regel: z.string().max(300).describe('Ein Satz, was dabei immer gilt, mit Platzhaltern statt einmaliger Werte') }, call('merksatz_speichern')),
        tool('lernnotiz_speichern', 'Legt eine Lern-Notiz (Rückschau, Erkenntnis, Fehleranalyse) im Gedächtnis deines Teams ab. Schreib nie selbst in den Vault oder den Gedächtnis-Ordner, das ist gesperrt. Was künftig immer gelten soll, zusätzlich mit merksatz_speichern.', { titel: z.string().max(80), text: z.string().max(12000).describe('Die Notiz in Markdown') }, call('lernnotiz_speichern')),
        // STIMMEN: Erzählerstimmen über BaxOS. Der ElevenLabs-Schlüssel bleibt im Hauptprozess, eigene Aufrufe an ElevenLabs gehen ohne ihn nicht.
        tool('stimmen_liste', 'Listet die Erzählerstimmen im ElevenLabs-Konto von Thomas (ID, Name, Geschlecht, Alter, Akzent), die Standardstimme aus den Einstellungen und welche Stimmen zuletzt in Videos benutzt wurden. Nutze das, bevor du eine Stimme wählst. Ruf ElevenLabs nie selbst auf (curl, Skript, Browser): dort fehlt der Schlüssel.', {}, call('stimmen_liste')),
        // VORAUSSETZUNGEN: vor einem Video-Brief mit Erzähler (voraussetzungen.ts). Aufträge an Content mit Erzähler gehen erst danach raus.
        tool('voraussetzungen_pruefen', 'Prüft vor einem Video-Brief oder Tutorial-Brief mit Erzähler, ob der Weg frei ist: ElevenLabs-Schlüssel in BaxOS, Stimme im Konto, Guthaben, Render-Weg und (geschätzt) ob der Sprechtext in den Platz passt. Bei format tutorial auch Länge (2 bis 8 min) und je Kapitel höchstens 2500 Zeichen. Das Ergebnis gehört oben in den Brief. Ein Auftrag an Content mit Erzähler geht erst nach dieser Prüfung raus; fehlt etwas, braucht er einen Plan B.', { stimme: z.string().max(40).optional().describe('Stimmen-ID aus stimmen_liste; leer = Standardstimme'), sprechtext: z.string().max(12000).optional().describe('Der geplante Sprechtext, für die Längenschätzung. Reel höchstens 5000 Zeichen; Tutorial höchstens 12000, Kapitel durch eine Leerzeile getrennt'), dauer: z.number().min(0).max(900).optional().describe('Platz für den Sprechtext in Sekunden, gemessen am fertigen Bild'), weg: z.enum(['video_rendern', 'remotion']).optional().describe('Wie Content rendert; Standard video_rendern, bei Tutorials remotion'), format: z.enum(['reel', 'tutorial']).optional().describe('reel (Standard) oder tutorial (YouTube, 16:9, 2 bis 8 min, je Kapitel eine Sprechdatei)'), videotyp: z.enum(['produkt', 'story', 'dialog', 'wissen']).optional().describe('Videotyp des Reels aus dem Brief. Bei dialog gelten die Regeln für den Erzähler nicht'), weitere_stimmen: z.array(z.string().max(40)).max(4).optional().describe('Dialog: Stimmen-IDs der anderen Personen') }, call('voraussetzungen_pruefen')),
        tool('sprache_erzeugen', 'Erzeugt gesprochenen Text mit einer ElevenLabs-Stimme. Ohne ordner: eine Stimmprobe als Karte in den Medien, die Thomas anhören kann. Mit ordner (Remotion): die MP3 als Erzählerspur im Arbeitsordner. Kostet Guthaben: Proben kurz halten (ein, zwei Sätze).', { text: z.string().max(2500).describe('Der gesprochene Text'), stimme: z.string().max(40).optional().describe('Stimmen-ID aus stimmen_liste; leer = Stimme aus den Einstellungen'), ordner: z.string().max(200).optional().describe('Nur für Remotion: Ordner im Arbeitsordner, z. B. "advent-11/public"'), name: z.string().max(40).optional().describe('Dateiname ohne Endung, Standard erzaehler'), titel: z.string().max(80).optional().describe('Titel der Probe-Karte, z. B. "Stimmprobe Sarah"') }, call('sprache_erzeugen')),
        tool('klang_erzeugen', 'Erzeugt Musik oder ein Geräusch für ein Video (ElevenLabs, ohne Gesang). Beschreib es in Worten: Stimmung, Instrumente, Tempo in BPM, was vermeiden. BaxOS hängt den Klang-Baustein der Marke an, damit alle Videos wiedererkennbar klingen. Ohne ordner kommt klang:<id> zurück für das Drehbuch ("musik": "klang:<id>" oder je Szene "geraeusch": "klang:<id>"). Für video_rendern reicht meist "musikBeschreibung" im Drehbuch, dann erzeugt BaxOS die Musik beim Render. Mit ordner (Remotion-Projekt) liegt die MP3 danach in deinem Arbeitsordner. Musik dauert ein paar Minuten und kostet Guthaben: nur erzeugen, was du wirklich nutzt.', { art: z.enum(['musik', 'geraeusch']), beschreibung: z.string().max(300).describe('Stimmung, Instrumente, Tempo, z. B. "ruhiges Klavier mit leisem Beat, 90 BPM, warm"'), dauer: z.number().min(0.5).max(600).describe('Länge in Sekunden: Musik so lang wie das Video (ab 3 s), Geräusch 0,5 bis 30 s'), ordner: z.string().max(200).optional().describe('Nur für Remotion: Ordner im Arbeitsordner, z. B. "immomvp-launch/public"'), name: z.string().max(40).optional().describe('Dateiname ohne Endung, Standard wie art') }, call('klang_erzeugen')),
        // REMOTION-RENDER: lange Renders im Main-Prozess (remotionRender.ts), ohne 10-Minuten-Grenze eines Bash-Befehls.
        tool('remotion_rendern', 'Rendert eine Remotion-Komposition aus dem Remotion-Projekt in deinem Arbeitsordner ohne Zeitgrenze (auch lange Videos mit Bewegungsunschärfe) und legt die MP4 als Video-Karte in die Medien. Nimm das statt npx remotion render im Bash. Der Fortschritt steht im Chat, die Antwort kommt erst nach dem Render (Frist 3 Stunden) und nennt die Karten-ID für video_bewerten. Der Render ist ein interner Schritt und braucht keine Freigabe.', { projekt: z.string().max(200).describe('Ordner des Remotion-Projekts im Arbeitsordner, z. B. "immomvp-launchfilm"'), komposition: z.string().max(80).describe('ID der Komposition, z. B. "Reel15"'), titel: z.string().max(120).optional().describe('Titel der Video-Karte'), von: z.number().int().min(0).max(1000000).optional().describe('erstes Bild, nur für Teil-Renders'), bis: z.number().int().min(0).max(1000000).optional().describe('letztes Bild, nur für Teil-Renders') }, call('remotion_rendern')),
        // FIGUREN: Video-Karte (etwa ein 3D-Clip mit durchsichtigem Hintergrund) in einen Ordner des Remotion-Projekts.
        tool('clip_holen', 'Kopiert eine Video-Karte aus dem Board (zum Beispiel einen 3D-Clip aus Blender, auch WebM mit durchsichtigem Hintergrund) in einen Ordner des Remotion-Projekts im Arbeitsordner, etwa "immomvp-launchfilm/public/figuren". Liefert den Pfad und den Aufruf für Remotion. Nur in Aufgaben mit Projekt.', { karte: z.string().max(40).describe('ID der Video-Karte'), ordner: z.string().max(200).describe('Ordner im Arbeitsordner, etwa "immomvp-launchfilm/public/figuren"'), name: z.string().regex(/^[a-z0-9-]{1,40}$/i).optional().describe('Dateiname ohne Endung, Standard: aus dem Kartentitel') }, call('clip_holen')),
        // STUDIO: Szenen einer Remotion-Komposition für die Timeline im Studio (studio.ts).
        tool('studio_szenen', 'Meldet die Szenen deiner Remotion-Komposition an das Studio, damit Thomas die Timeline sieht (Bild, Stimme, Untertitel, Geräusche, 3D) und dort Änderungen geben kann. Ruf es nach dem Bau der Komposition und nach jeder Änderung der Schnitte auf, vor remotion_rendern. Zeiten in Sekunden ab Videostart.', { projekt: z.string().max(200).optional().describe('Ordner des Remotion-Projekts im Arbeitsordner, wie bei remotion_rendern'), szenen: z.array(z.object({ von: z.number().min(0).max(3600), bis: z.number().min(0).max(3600), titel: z.string().max(80), typ: z.string().max(30).optional(), clip: z.string().max(40).optional().describe('Karten-ID eines 3D-Clips in dieser Szene') })).max(60), dauer: z.number().min(0).max(3600).optional(), stimme: z.array(z.object({ datei: z.string().max(160).describe('Sprechdatei im public-Ordner, etwa erzaehler.mp3'), ab: z.number().min(0).max(3600).describe('Sekunde, ab der sie im Video läuft') })).max(40).optional(), musik: z.array(z.object({ datei: z.string().max(160), ab: z.number().min(0).max(3600).optional(), bis: z.number().min(0).max(3600).optional(), titel: z.string().max(60).optional() })).max(10).optional(), stimmeAb: z.number().min(0).max(3600).optional().describe('Sekunde, ab der die Erzählerspur im Video einsetzt'), untertitel: z.array(z.object({ von: z.number(), bis: z.number(), text: z.string().max(300) })).max(300).optional(), geraeusche: z.array(z.object({ von: z.number(), bis: z.number(), titel: z.string().max(60) })).max(60).optional() }, call('studio_szenen')),
        tool('studio_youtube', 'Speichert Titel, Beschreibung und Tags eines Tutorials für YouTube. Titel höchstens 100 Zeichen (besser 70, Suchwort zuerst), Beschreibung höchstens 5000 Zeichen mit Kapitelmarken ab 00:00 (eine Zeile je Kapitel „00:00 Titel“), 5 bis 15 Tags. Content ruft es nach dem Render noch einmal mit den gemessenen Kapitelmarken auf. Gepostet wird nur über das Studio.', { titel: z.string().max(100).optional(), beschreibung: z.string().max(5000).optional(), tags: z.array(z.string().max(60)).max(15).optional() }, call('studio_youtube')),
        tool('serie_themen', 'Legt Themenvorschläge für eine Serie im Redaktionsplan ab. Nur wenn dein Auftrag dich darum bittet; nimm die Serien-ID aus dem Auftrag. Thomas gibt die Themen frei, erst dann entstehen Videos.', { serie: z.string().max(40), themen: z.array(z.object({ thema: z.string().max(200), notiz: z.string().max(300).optional() })).max(30) }, call('serie_themen')),
        tool('studio_caption', 'Speichert die Caption zum Posten des Videos (Instagram, höchstens 2200 Zeichen, höchstens 30 Hashtags). Thomas sieht und ändert sie im Studio, gepostet wird nur über das Studio.', { caption: z.string().max(2200) }, call('studio_caption')),
        // QUELLEN: Fakten eines Video-Briefs belegen (quellen.ts). BaxOS lädt die Seite und sucht das Zitat.
        tool('quellen_belegen', 'Belegt die Fakten eines Video-Briefs (Abschnitt FAKTEN, je Zeile F1, F2 …) mit Quellen. Je Fakt die Adresse einer öffentlichen HTML-Seite (am besten Gesetz, Ministerium, Behörde) und ein wörtliches Zitat von dort. BaxOS lädt die Seite, prüft, ob das Zitat darauf steht, und legt eine Übersicht als Karte ab. Der Kritiker gibt ein Video erst frei, wenn jeder Fakt bestätigt ist. PDFs kann BaxOS nicht prüfen.', { brief: z.string().max(40).describe('Karten-ID des Video-Briefs'), quellen: z.array(z.object({ fakt: z.string().max(4).describe('F1, F2 … wie im Brief'), aussage: z.string().max(400).describe('die Aussage, wie sie im Video steht'), url: z.string().max(600).describe('https-Adresse der Seite'), zitat: z.string().max(600).describe('ein ganzer Satz wörtlich von der Seite, der die Aussage belegt'), herausgeber: z.string().max(120).optional().describe('etwa „Bundesministerium der Finanzen“') })).min(1).max(12) }, call('quellen_belegen')),
        tool('canvas_als_bild', 'Nimmt Canvas-Elemente (Screens aus dem Design-File) als Bild-Karten in die Medien auf, damit Videos echte Screens zeigen. Gib ids (Element-IDs aus canvas_list) oder seite (ganze Seite, höchstens 12) an. Liefert die Karten-IDs.', { ids: z.array(z.string()).max(12).optional(), seite: z.string().optional(), ausschnitt: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional().describe('Nur ein Teil des Elements, in Pixeln des Elements (bei genau einer ID), z. B. ein einzelner Screen aus einer Übersicht'), kategorie: kategorie.optional() }, call('canvas_als_bild')),
        tool('figma_holen', 'Holt Frames aus einem Figma-Link als Bild-Karten in die Medien (z. B. Grafiken für ein Video). Liefert die Karten-IDs.', { link: z.string().max(500).describe('Figma-Link auf eine Datei oder einen Frame'), kategorie: kategorie.optional() }, call('figma_holen')),
        // FIGMA-BIBLIOTHEK: Bauteile aus Kit-Dateien (etwa iOS-UI-Kit) 1:1 statt selbst gezeichnet (figmaBibliothek.ts).
        tool('figma_elemente', 'Sucht Bauteile in den Figma-Bibliotheken von Thomas, etwa im iOS-UI-Kit: iPhone-Rahmen, Sperrbildschirm, Statusleiste, Mitteilungen, Sheets, Menüs, Buttons, Slider, Seitenanzeige. Liefert je Treffer ID, Satz und Variante, Seite, Rahmen und Größe in pt. Ohne suche: Überblick über die Gruppen der Bibliothek. Suchbegriffe wie im Kit, meist englisch.', { suche: z.string().max(200).optional().describe('Suchbegriffe, z. B. „iPhone 17 Pro“, „Lock Screen“, „Notification dark“; leer = Überblick'), bibliothek: z.string().max(500).optional().describe('Name oder Link der Bibliothek; leer = die einzige verbundene'), max: z.number().int().min(1).max(60).optional().describe('Höchstzahl an Treffern, Standard 25') }, call('figma_elemente')),
        tool('figma_element_holen', 'Holt Bauteile aus einer Figma-Bibliothek 1:1 in voller Größe (IDs aus figma_elemente). Ohne ordner als PNG-Karten in die Medien (für Drehbücher mit data-karte oder für das 3D-Team). Mit ordner als PNG oder SVG in einen Ordner des Remotion-Projekts im Arbeitsordner (etwa "reel/public/figma"), mit dem Aufruf für staticFile. Verwende die Bauteile unverändert, statt Gerät oder iOS-Oberfläche nachzuzeichnen.', { ids: z.array(z.string().max(40)).min(1).max(8).describe('IDs wie 12:34'), bibliothek: z.string().max(500).optional().describe('Name oder Link der Bibliothek; leer = die einzige verbundene'), format: z.enum(['png', 'svg']).optional().describe('png (Standard) oder svg (nur mit ordner; scharf bei jedem Zoom)'), groesse: z.number().min(1).max(4).optional().describe('PNG-Faktor 1 bis 4, Standard 3'), ordner: z.string().max(300).optional().describe('Ordner im Arbeitsordner, etwa "reel/public/figma"; leer = Medien'), name: z.string().max(50).optional().describe('Dateiname ohne Endung, nur bei einer ID') }, call('figma_element_holen')),
        tool('image_import', 'Holt ein Bild von einer https-Adresse in die Medien, z. B. ein in ChatGPT oder Gemini erzeugtes Bild. Nur PNG, JPEG, WebP oder GIF bis 50 MB.', { url: z.string().url(), titel: z.string().max(120), kategorie }, call('image_import')),
        ...(extra.blender ? blenderTools(call) : [])
      ]
    })
  }
}

/** Fragt den Main-Prozess. Er führt die Freigaben für die laufende Aufgabe und den Master. */
function askMain(runId: string, ev: { tool: string; input: string; kind: 'bash' | 'chrome' | 'mcp'; key: string; reason?: string; sonder?: Sonder | null }): Promise<boolean> {
  const permId = `${runId}-${pending.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  return new Promise<boolean>((resolve) => {
    pending.set(permId, resolve)
    port.postMessage({ type: 'permission', runId, permId, ...ev })
  })
}

const BUILTIN = new Set(['Read', 'Glob', 'Grep', 'Edit', 'Write', 'MultiEdit', 'Bash', 'NotebookEdit', ...WEB_TOOLS])

async function run(req: RunRequest): Promise<void> {
  const { runId } = req
  const own = new AbortController()
  abort = own
  let text = ''
  /** ERST ANTWORTEN: Text seit dem letzten Werkzeugaufruf, und der zuletzt als Zwischenmeldung verschickte. */
  let offen = ''
  let verschickt = ''
  /** Werkzeuge, die der Lauf benutzt hat (für „Webinhalte gelesen“). */
  const used = new Set<string>()
  /** Gelesene Skills als „team/slug“, für „Benutzt“ in der rechten Leiste. */
  const skillReads = new Set<string>()
  /** Gelesene Dateien (Read) und Fundstellen aus Grep/Glob: das Main prüft daran, ob eine Seh-Notiz dabei war. */
  const reads = new Set<string>()
  const searches = new Set<string>()
  const byServer = Object.fromEntries(Object.entries(req.autoAllow ?? {}).map(([k, v]) => [k, new RegExp(v, 'i')]))
  const chromeAllow = req.chromeAllow ? new RegExp(req.chromeAllow, 'i') : null
  // Ohne Angaben darf ein Lauf nur in seinem Arbeitsordner und im Vault lesen.
  const roots: Roots = { cwd: req.cwd, read: req.roots?.read ?? [req.cwd, req.vaultDir], write: req.roots?.write ?? [] }
  // PROJEKTWISSEN: Werkzeuge außerhalb von policy.ts (Skill, Subagenten, MCP) entscheidet BaxOS selbst, im Hook und in canUseTool.
  const fremd = (toolName: string, input: Record<string, unknown>): HookUrteil => fremdesWerkzeug(toolName, input, { tools: req.tools, chromeAllow, byServer, nurListe: req.nurListe, readOnly: mcpReadOnly })
  // Roblox Studio: close_place erst nach save_place, wenn der Lauf etwas geändert hat.
  const studio = new RobloxSpeicherstand()
  try {
    // ANHALTEN: Fehlt die Sitzung im Arbeitsordner (gelöscht, anderer Ordner), läuft der Lauf frisch mit dem Ersatz-Prompt.
    let resume = req.sessionId
    let prompt = req.prompt
    if (resume && req.fallbackPrompt) {
      const found = await getSessionInfo(resume, { dir: req.cwd }).catch(() => 'unklar' as const)
      if (!found) {
        resume = undefined
        prompt = req.fallbackPrompt
      }
    }
    const options: Options = {
      model: req.model,
      // TERMINAL-KONTEXT: das Preset von Claude Code bleibt, der Text von BaxOS wird nur angehängt.
      systemPrompt: req.preset === false ? req.systemPrompt : { type: 'preset', preset: 'claude_code', append: req.systemPrompt },
      cwd: req.cwd,
      additionalDirectories: [req.vaultDir, ...(req.extraDirs ?? [])],
      tools: req.tools,
      // Eingebaute Werkzeuge stehen bewusst nicht hier: jeder Aufruf geht durch policy.ts.
      allowedTools: req.boardTools ? ['mcp__baxos'] : [],
      permissionMode: 'default',
      // TERMINAL-KONTEXT: wie im Terminal CLAUDE.md, Regeln, Skills, Agenten, Befehle, Plugins aus ~/.claude;
      // Projekt-Hooks nur mit Einwilligung. Hilfsläufe ohne kontext bleiben ohne Dateien.
      ...(req.kontext || req.projekt ? projektSdkOptions(req.projekt) : { settingSources: [] }),
      maxTurns: req.maxTurns,
      // Kostengrenze je Lauf: das SDK bricht mit error_max_budget_usd ab, bevor das Budget der Aufgabe überläuft.
      ...(req.maxBudgetUsd && req.maxBudgetUsd > 0 ? { maxBudgetUsd: req.maxBudgetUsd } : {}),
      includePartialMessages: req.stream,
      abortController: own,
      resume,
      mcpServers: { ...(req.mcpServers as Options['mcpServers']), ...(req.boardTools ? boardServer(runId, { blender: req.blender }) : {}) },
      extraArgs: req.extraArgs,
      // Ersetzt die Umgebung des Claude-Code-Prozesses vollständig: ohne Zugangsdaten anderer Dienste.
      env: agentEnv(process.env),
      // Claude Code erlaubt manches Lesen im Arbeitsordner von sich aus, ohne canUseTool zu fragen.
      // Der Hook läuft vor jeder Rechteprüfung, so greift policy.ts auch dort.
      hooks: {
        PreToolUse: [
          {
            onFailure: 'block',
            hooks: [
              async (input) => {
                if (input.hook_event_name !== 'PreToolUse') return {}
                // PROJEKTWISSEN: auch alle anderen Werkzeuge bekommen hier ein Urteil, damit keine Erlaubnis-Regel
                // des Projekts an BaxOS vorbeiführt. „ask“ landet in canUseTool und damit im Master.
                if (!BUILTIN.has(input.tool_name)) {
                  const ungespeichert = studio.vorher(input.tool_name)
                  if (ungespeichert) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `BaxOS: ${ungespeichert}` } }
                  const f = fremd(input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>)
                  if (f.verdict === 'allow') studio.laeuft(input.tool_name)
                  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: f.verdict, ...(f.reason ? { permissionDecisionReason: f.verdict === 'deny' ? `BaxOS: ${f.reason}` : f.reason } : {}), ...(f.updatedInput ? { updatedInput: f.updatedInput } : {}) } }
                }
                const d = toolVerdict(input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>, roots)
                const lock = d.verdict === 'deny' ? null : await draftLock(runId, input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>, roots)
                if (lock?.verdict === 'deny') return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `BaxOS: ${lock.reason}` } }
                if (d.verdict === 'allow') return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } }
                if (d.verdict === 'deny') return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `BaxOS: ${d.reason}` } }
                return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: d.reason } }
              }
            ]
          }
        ]
      },
      // Alles, was nicht vorab erlaubt ist, landet hier. Eingebaute Werkzeuge prüft policy.ts erneut,
      // lesende Connector-Werkzeuge laufen durch, alles andere braucht eine Freigabe im Master.
      canUseTool: async (toolName, input) => {
        const allowed = { behavior: 'allow' as const, updatedInput: input }
        const denied = (message: string): { behavior: 'deny'; message: string } => ({ behavior: 'deny', message })
        if (toolName.startsWith('mcp__baxos__')) return allowed
        if (BUILTIN.has(toolName)) {
          if (!req.tools.includes(toolName)) return denied('In BaxOS nicht freigegeben.')
          const d = toolVerdict(toolName, input, roots)
          const lock = d.verdict === 'deny' ? null : await draftLock(runId, toolName, input, roots)
          if (lock?.verdict === 'deny') return denied(`BaxOS: ${lock.reason}`)
          if (d.verdict === 'allow') return allowed
          if (d.verdict === 'deny') return denied(`BaxOS: ${d.reason}`)
          const command = typeof input.command === 'string' ? input.command : JSON.stringify(input)
          const ok = await askMain(runId, { tool: toolName, input: command.slice(0, 4000), kind: 'bash', key: `bash:${command}${input.run_in_background === true ? ' &' : ''}`, reason: d.reason })
          return ok ? allowed : denied('Von Thomas abgelehnt.')
        }
        // PROJEKTWISSEN: Skill und Subagenten nach derselben Regel wie im Hook.
        const f = fremd(toolName, input)
        if (f.verdict === 'deny') return denied(`BaxOS: ${f.reason ?? 'In BaxOS nicht freigegeben.'}`)
        if (!toolName.startsWith('mcp__')) return f.verdict === 'allow' ? { behavior: 'allow' as const, updatedInput: f.updatedInput ?? input } : denied('In BaxOS nicht freigegeben.')
        const [, server = '', ...rest] = toolName.split('__')
        const name = rest.join('__')
        // Chrome: nur die Lese-Liste läuft durch. Alles andere kann für die Aufgabe freigegeben werden.
        if (server.toLowerCase().includes('chrome')) {
          if (chromeAllow?.test(name)) return allowed
          const ok = await askMain(runId, { tool: toolName, input: JSON.stringify(input), kind: 'chrome', key: `chrome:${server}`, sonder: sonderBrowser(name, input) })
          return ok ? allowed : denied('Von Thomas abgelehnt.')
        }
        // Dieselbe Regel wie im Hook (fremdesWerkzeug): Liste des Servers, sonst Lese-Aufrufe (get_, list_ …, mcpReadOnly),
        // außer bei festen Verbindungen (nurListe): dort fragt alles außerhalb der Liste nach.
        if (f.verdict === 'allow') return allowed
        // Volle Eingabe: das gemerkte Urteil gilt nur für genau diese (autoFreigabe.ts urteilSchluessel).
        const ok = await askMain(runId, { tool: toolName, input: JSON.stringify(input), kind: 'mcp', key: `mcp:${toolName}`, sonder: sonderDienst(server, name, input) })
        if (ok) studio.laeuft(toolName)
        return ok ? allowed : denied('Von Thomas abgelehnt.')
      }
    }
    const usageOf = (m: { modelUsage?: Record<string, { inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number; costUSD: number }> }): Omit<UsageEntry, 'at' | 'team' | 'role'>[] =>
      Object.entries(m.modelUsage ?? {}).map(([model, u]) => ({
        model,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        cacheReadTokens: u.cacheReadInputTokens,
        cacheWriteTokens: u.cacheCreationInputTokens,
        costUsd: u.costUSD
      }))
    for await (const msg of query({ prompt, options })) {
      if (msg.type === 'system' && msg.subtype === 'init') {
        // ANHALTEN: Die Sitzung ist ab jetzt bekannt, nicht erst am Ende des Laufs.
        port.postMessage({ type: 'session', runId, sessionId: msg.session_id, resumed: !!resume && msg.session_id === resume })
        // PROJEKTWISSEN: was das SDK im Projekt geladen hat, für die Anzeige in Verbindungen.
        if (req.projekt) port.postMessage({ type: 'wissen', runId, skills: msg.skills ?? [], agents: msg.agents ?? [], commands: msg.slash_commands ?? [], mcp: (msg.mcp_servers ?? []).map((s) => s.name) })
      } else if (msg.type === 'assistant') {
        const eigen = msg.parent_tool_use_id === null
        for (const b of msg.message.content) {
          if (b.type === 'text' && eigen) offen += `${offen ? '\n\n' : ''}${b.text}`
          if (b.type !== 'tool_use') continue
          // ERST ANTWORTEN: Nach diesem Text arbeitet der Agent weiter, also ist er eine eigene Nachricht, kein Ergebnis.
          if (eigen && offen.trim()) {
            port.postMessage({ type: 'zwischentext', runId, text: offen.trim() })
            verschickt = offen.trim()
            offen = ''
            text = ''
          }
          used.add(b.name)
          // ZWISCHENFRAGE: nur Name und kurzer Hinweis, nie Dateiinhalte.
          port.postMessage({ type: 'tool', runId, name: b.name, hint: werkzeugHinweis(b.name, b.input), id: b.id })
          const read = skillRead(b.name, b.input) ?? skillAufruf(b.name, b.input)
          if (read) skillReads.add(read)
          const file = (b.input as { file_path?: unknown } | null)?.file_path
          if (b.name === 'Read' && typeof file === 'string' && reads.size < 500) reads.add(file)
          if (b.name === 'Grep' || b.name === 'Glob') searches.add(b.id)
        }
      } else if (msg.type === 'user') {
        // Ergebnisse von Grep/Glob: Pfade von Markdown-Dateien merken (Gedächtnissuche im Vault).
        const content = (msg.message as { content?: unknown }).content
        for (const b of Array.isArray(content) ? content : []) {
          if (!b || typeof b !== 'object' || (b as { type?: unknown }).type !== 'tool_result') continue
          const id = String((b as { tool_use_id?: unknown }).tool_use_id)
          if ((b as { is_error?: unknown }).is_error === true) port.postMessage({ type: 'tool-fehler', runId, id })
          if (!searches.has(id)) continue
          for (const path of mdPaths(toolText((b as { content?: unknown }).content))) if (reads.size < 500) reads.add(path)
        }
      } else if (msg.type === 'stream_event') {
        const ev = msg.event
        if (msg.parent_tool_use_id === null && ev.type === 'content_block_start' && ev.content_block.type === 'text' && text) {
          text += '\n\n'
          port.postMessage({ type: 'delta', runId, text: '\n\n' })
        }
        if (msg.parent_tool_use_id === null && ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          text += ev.delta.text
          port.postMessage({ type: 'delta', runId, text: ev.delta.text })
        }
      } else if (msg.type === 'result') {
        if (msg.subtype === 'error_max_budget_usd') {
          // Kein Fehler: die Aufgabe pausiert und Thomas entscheidet über mehr Budget.
          port.postMessage({ type: 'done', runId, text: text.trim() ? text : verschickt, sessionId: msg.session_id, usage: usageOf(msg), tools: [...used], stopped: 'budget', skills: [...skillReads], reads: [...reads] })
          return
        }
        if (msg.subtype === 'error_max_turns') {
          // Kein Fehler: die Pipeline setzt dieselbe Sitzung fort (Thomas will keine Abbrüche wegen vieler Schritte).
          port.postMessage({ type: 'done', runId, text: text.trim() ? text : verschickt, sessionId: msg.session_id, usage: usageOf(msg), tools: [...used], stopped: 'turns', skills: [...skillReads], reads: [...reads] })
          return
        }
        if (msg.subtype !== 'success') {
          port.postMessage({ type: 'error', runId, message: `Lauf abgebrochen (${msg.subtype}). ${msg.errors.join(' ')}`.trim() })
          return
        }
        if (msg.is_error) {
          const hint = /authenticat|login|credential/i.test(msg.result) ? ' Claude ist nicht angemeldet: unter Verbindungen „Bei Claude anmelden“, ein Neustart ist nicht nötig.' : ''
          port.postMessage({ type: 'error', runId, message: `${msg.result}${hint}` })
          return
        }
        port.postMessage({ type: 'done', runId, text: msg.result || text || verschickt, sessionId: msg.session_id, usage: usageOf(msg), tools: [...used], skills: [...skillReads], reads: [...reads] })
        return
      }
    }
    port.postMessage({ type: 'error', runId, message: 'Der Lauf endete ohne Ergebnis.' })
  } catch (err) {
    const message = own.signal.aborted ? 'Abgebrochen.' : err instanceof Error ? err.message : String(err)
    port.postMessage({ type: 'error', runId, message })
  } finally {
    for (const resolve of pending.values()) resolve(false)
    pending.clear()
    for (const resolve of rpcs.values()) resolve('Abgebrochen.')
    rpcs.clear()
    if (abort === own) abort = null
  }
}

/** Zähler der Abbrüche: ein Lauf, der vor einem Abbruch eingereiht war und noch wartet, startet nicht mehr. */
let cancels = 0

port.on('message', ({ data }) => {
  if (data.type === 'cancel') {
    cancels++
    abort?.abort()
  } else if (data.type === 'permission-reply') {
    pending.get(data.permId)?.(data.allow)
    pending.delete(data.permId)
  } else if (data.type === 'rpc-reply') {
    rpcs.get(data.rpcId)?.(data.result)
    rpcs.delete(data.rpcId)
  } else if (data.type === 'run') enqueue(data)
})

/**
 * Läufe nacheinander. Das Ergebnis eines Laufs geht hinaus, bevor das SDK seinen Unterprozess ganz beendet hat;
 * die Pipeline schickt darauf sofort den nächsten Schritt. Der wartet hier, bis der vorige aufgeräumt hat
 * (höchstens CLEANUP_WAIT_MS, damit ein hängendes Aufräumen keine Aufgabe blockiert), statt mit
 * „noch beschäftigt“ zu scheitern.
 */
const CLEANUP_WAIT_MS = 15_000
let last: Promise<void> = Promise.resolve()
function enqueue(req: RunRequest): void {
  const before = last
  const seq = cancels
  last = (async () => {
    let timer: NodeJS.Timeout | undefined
    await Promise.race([before, new Promise<void>((r) => (timer = setTimeout(r, CLEANUP_WAIT_MS)))])
    clearTimeout(timer)
    // Abbrechen oder Anhalten kam, während dieser Lauf noch auf das Aufräumen des vorigen wartete.
    if (cancels !== seq) return port.postMessage({ type: 'error', runId: req.runId, message: 'Abgebrochen.' })
    await run(req)
  })().catch((err) => {
    port.postMessage({ type: 'error', runId: req.runId, message: err instanceof Error ? err.message : String(err) })
  })
}
