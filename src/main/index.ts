import { createHash } from 'node:crypto'
import { APP_ID, fensterIcon, logoPfad, taskleiste } from './logo'
import { fensterRettung } from './fensterRettung'
import { app, BrowserWindow, nativeImage, clipboard, ClipboardItem, dialog, ipcMain, Menu, net, type MenuItemConstructorOptions, safeStorage, Notification, webContents, protocol, shell, utilityProcess, type UtilityProcess } from 'electron'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { watch } from 'chokidar'
import { ACCOUNT_IDS, CATEGORIES, IMAGE_PROVIDERS, RATIOS, TEAMS, type AccountId, type AttentionItem, type CalendarStatus, type CalendarView, type EventInput, type Plan, type AgentEvent, type Card, type ImageProviderId, type ProjectInfo, type Ratio, type ChatMessage, type ChatTarget, type NewChatResult, type RunRequest, type SendOptions, type Task, type TaskChanges, type TeamAuftrag, type TeamDef, type TeamId, type Lane, laneOf, laneTeam, type WorkerEvent, type WorkerRequest } from '../shared/types'
import { chatIdFromUrl, chatUrl, isMarkColor, MARK_COLORS } from '../shared/chatmarks'
import { Attention } from './attention'
import { ArbeitsZeilen } from './arbeit'
import { istAnsage, leiseMeldung, teilFeld, werkzeugSchritt } from '../shared/schritte'
import { ASSET_NAME, Board, isCategory } from './board'
import { codexProvider, geminiProvider, Images, openaiProvider } from './images'
import { assetCors, assetResponse, ownOrigin } from './assetProtocol'
import { blockBrief, blocksFor, noteBlocksUsed } from './blocks'
import { stileVorschlagen, stilFrei } from './stilRezepte'
import { blenderArgs, findBlender, insideAssets } from './blender'
import { BlenderJobs, PROBE_DATEI, probeAsset } from './blenderJobs'
import { PolyHaven } from './polyhaven'
import { Blendkit, schluesselOk } from './blendkit'
import { BENCHMARK_TAG, benchmarkAuswahl, bewertungKurz, dreiBilder, material, MAX_AUSFAELLE, MAX_VERGLEICH, MIN_VERGLEICH, erzaehlerGrenze, nachLatte, safeZoneGrenze, schnittStreuung, stillstandHinweis, type Bewertung } from '../shared/videoBewertung'
import { abgelaufen, auftragMitKind, auftragPruefen, auftragText, fortsetzungPrompt, kindArbeitet, kindHaelt, MAX_AUFTRAEGE, naechsterSchritt, obersterAuftraggeber, WARTEN_GESAMT_MS, WARTEN_KETTE_MS, WARTEN_MAX_MS, wartetAufAuftrag } from './auftraege'
import { fetchLinkPreview, MEDIA_MAX } from './media'
import { COMMUNITY_HINWEIS, exportFigma, isFigmaCommunity, parseFigmaUrl } from './figma'
import { dateiName, elementeText, exportiereElemente, inProjektAblegen, ladeIndex, liesIndex, remotionAufruf, waehleBibliothek, type FigmaElement } from './figmaBibliothek'
import { ArtifactLinks, frameKeys, isArtifactFrameUrl, parseSnapshot, scopeOf, SNAPSHOT_JS, standalonePage } from './claudeArtifacts'
import { authUrl, checkInput, describe as describeEvent, exchangeCode, fetchIcs, GoogleCalendar, IcsCache, loopback, parseIcs, pkce, toInput } from './calendar'
import { findCode, openFileCommand, openFolderCommand, startDetached } from './editor'
import { fetchImage, fetchVideo } from './imports'
import { internerBefehl, internesWerkzeug } from './interneFreigaben'
import { agentEnv, autoApproves, commandRules, isDeploy, projectAllows, ruleEntry, TaskGrants, WEB_TOOLS } from './policy'
import { AnfrageFreigaben, ANFRAGE_HINWEIS, SONDER_LABEL, sonderBefehl, tokenSchwelle, werkzeugFuerAufgabe, type TokenStand } from './anfrageFreigabe'
import { autoSchritt, internerSchritt, loeschenFragt, URTEIL_SYSTEM, urteilLesen, urteilPrompt, UrteilSpeicher, urteilSchluessel } from './autoFreigabe'
import { entferneSkill, mitgelieferteSkills } from './skillEntfernen'
import { createCanvasHub, type CanvasHub } from './canvasHub'
import { CANVAS_METHODS } from './canvasTools'
import { FRAME_SCHEME, frameResponse } from './canvasFrame'
import { capturePlayable, fetchAllowed, playNavigationAllowed, playOverview, PlayStore, playResponse, recorderPreload, PLAY_MAX_BYTES, PLAY_MAX_FILE, type FrameLike, type PlayResult } from './playable'
import { gitRunner, projectFor, Projects } from './projects'
import { mergeArt } from './github'
// LIEFERN: Branch je Chat und Ausliefern nach „Freigeben“
import { AM_BRANCH, aufChatBranch, aufraeumenAlt, ChatArbeitStore, chatArbeitsort, Lieferung, lieferSperre, mitGeliefert, samePath, type LieferHalt } from './liefern'
import { DEFAULT_TITLE } from '../shared/chats'
import { Ledger, SessionTotals, usageCost, type SessionUsage } from './ledger'
import { reconcile, TaskQueue, TaskStore } from './tasks'
import { artifactDigest, type RunOutput } from './critic'
import { liefertSelbst, repoErlaubt, ROBLOX_REPO, ROBLOX_TEAM } from './robloxTeam'
import { RobloxAnsicht } from './robloxAnsicht' // ROBLOX-ANSICHT
import { BAXOS_REPO, BAXOS_TEAM, ensureBaxosProject, readSeedSkills, seedBaxosSkills, seedSkillFolders, upgradeSeedFolder } from './baxosTeam'
import { Secrets } from './secrets'
import { GENERALIZE_SYSTEM, Library, motionBrief } from './library'
import { autoApplySkill, Skills, slugify } from './skills'
import { ergebnisAktionen, extractJson, Pipeline, type StepRequest, type StepResult } from './pipeline'
import { CATEGORIZER_SYSTEM, executorSystem, FIGMA_TEAMS, LEARN_SYSTEM, orchestratorSystem, parseSendOptions, taskText } from './prompts'
import { accountInfos, accountsFor, addCustomConnector, allowedSecrets, removeCustomConnector, browserImageBlocker, connectorInfos, BUDGET_FACTOR, budgetLevel, connectorsFor, figmaBibliothekenOf, loadSettings, saveSettings, type Settings } from './settings'
import { ensureVault, Vault } from './vault'
import { appendJsonl, fileLabel, isObject, onCorrupt, readJson, writeJson } from './store'
import { compactDue, compactTeam, type CompactState } from './compact'
import { parseGeneralized } from '../shared/placeholders'
import { importLoginPath } from './health'
import { registerUi } from './uiIpc'
import { registerCloud, type CloudHandle } from './cloudIpc' // Cloud-Eingang
import { askAfterSkillChange, askForTask, type CrossDeps } from './crossSkills'
import { connectionNames, connectorName, neededConnections } from '../shared/facts'
import { ChatStore, migrateTasks, ownText, planMove } from './chats'
import { textMitAenderungen } from '../shared/vorgaben'
import { insideAttachments, parseAttachments, saveAttachments } from './attachments'
import { attachmentSection, fileKind, parseAttachmentSection } from '../shared/attachments'
import { ABNAHME_BILDER, ABNAHME_REFERENZEN, ABNAHME_TEAMS, abnahmeBilder, abnahmeUrteil, abnahmeVideo, BILD_ABNAHME_SYSTEM, bildAbnahmePrompt, parseBildAbnahme, referenzKartenIds, type Abnahme, type Fassung } from '../shared/abnahme'
import { chatViews, isChatId } from '../shared/chats'
import { Aktivitaeten, ANTWORT_MS, FRAGE_MAX, FRAGE_SYSTEM, fragePrompt, lagebild, masterUrteil, statusZeile } from '../shared/zwischenfrage'
import { aenderungMitWortlaut } from '../shared/vorgaben'
import { fortsetzbar } from '../shared/anhalten'
import { route, ruleRoute, type Route, type TeamProfile } from './router'
import { Handover, vonAnderemTeam } from './handover'
import { neuerAuftrag, type AuftragStart } from './neuerAuftrag'
import { isStandKey } from '../shared/chatStand'
import { Implementer } from './implement'
import { Updater, UPDATE_REPO } from './updater'
import { registerImplement } from './implementIpc'
import { registerSkillImport } from './skillImportIpc'
// PROJEKTWISSEN: CLAUDE.md, Regeln, Skills, Agenten und Befehle des Projekts; Standard-Skills je Team.
import { registerProjektwissen, type ProjektwissenHub } from './projektwissenIpc'
import { projektLauf, ProbeStore } from './projektwissen'
import { agentKontext, claudeDir, pfadMitNode } from './terminalKontext'
import { CODE_TEAMS } from './ablage'
import { freigeben, ordnerWechselPruefen, wechselHinweis } from './ordnerWechsel'
import { ABLAGE_TEAMS, ablageEinrichten, chatModusFuer, darfAusliefern } from './ablage'
import { nurEntwurf } from './draftGate'
import { istMedium } from '../shared/boardShared'
import { checkEnv, execCheck, runChecks, scanProject, validChecks } from './projectChecks'
import { ausgabeName, befehlText, KOMPOSITION, remotionFortschritt, remotionProjekt, renderArgs, starteRemotion, type RemotionLauf } from './remotionRender'
import { clipHolen } from './clipHolen'
// STUDIO: Live-Sicht auf die Video-Produktion der Teams.
import { StudioHub } from './studio'
import { CAPTION_SYSTEM, captionAusAntwort, captionPrompt, HOCHLADEN, hochladenText, szeneTitel, type HochladenZiel } from '../shared/studio'
// LEITPLANKEN: Regeln, Hook-Ideen und Mindestlatte für Videos (leitplanken.ts).
import { LeitplankenStore, registerLeitplanken } from './leitplanken'
import { auftragsReferenzen, kritikerKontext } from './kritikerKontext'
// META: Reels auf Instagram posten (meta.ts), nur auf Klick oder zu geplanten Zeiten.
import { MetaHub, metaTokenAblage } from './meta'
import { metaMelden, registerMeta } from './metaIpc'
import { naechsterSlot } from '../shared/meta'
// POSTING-DIENST: TikTok, Instagram, YouTube und Facebook über Upload-Post (uploadPost.ts).
import { UploadPostHub, upKeyAblage } from './uploadPost'
import { ffmpegInfo, runFfmpeg } from './video'
import { registerUploadPost, upMelden } from './uploadPostIpc'
import type { UpPlattform } from '../shared/uploadPost'
// REDAKTIONSPLAN: Serien mit Folgen, Produktion mit Vorlauf, Einplanen zum Termin (redaktion.ts).
import { RedaktionHub, type ProduktionStand } from './redaktion'
import { folgeAuftrag, vorschlagAuftrag } from '../shared/redaktion'
import { videosGruppieren } from '../shared/studio'
import { latteCheck, leitplankenPrompt } from '../shared/leitplanken'
// VIDEOTYPEN: Produkt-Animation, Story, Dialog, Wissen mit eigenem Maßstab (shared/videotypen.ts).
import { MIN_TYP_VERGLEICH, VIDEOTYPEN, videotypBestimmen, videotypZeile, type Videotyp } from '../shared/videotypen'
import { kannVerbessern, verbessernAuftrag } from '../shared/verbessern'
import { faktenAusBrief, pruefeQuelle, quellenGrenzen, quellenMarkdown, quellenPrompt, QuellenStore, STATUS_TEXT, type QuelleEintrag } from './quellen'
import { openFolderIfFound } from './editor'
// ZUSCHAUEN: Videos zerlegen und auswerten (watch.ts)
import { readsWatchingNote, registerWatch, watchAssetFile, watchRunOptions, type Watcher } from './watch'
// ── REMOTE: Cloud-Coding auf dem eigenen Server ──
import { registerRemote, RemoteHub, serverRepo } from './remote'
import { remoteExecutorSystem } from './prompts'
import { claudeBinary } from './health'
import { KRITIKER_WARNUNG, saveVideoConfig, VideoRenderer } from './videoTool' // VIDEO
import { VideoScripts } from './videoScripts'
import { FolderHolder, freeLane, LaneBook, LaneJobs, pickLane } from './lanes'
import { Serial } from './serial'
import { parseDrehbuch } from '../shared/video'
import { taktJson, taktSatz } from '../shared/takt'
import { STANDARD_STIL } from '../shared/videoEditor'
import { SKRIPT_FORMAT_NAME, type VideoVorlage } from '../shared/uiTypes'
import { GLB_SCHEME, openFrameSource } from './videoWindow'
import { shootElement } from './canvasShot'
import { tokenCss } from '../shared/designCheck'
import { credit, fetchTrack, musikErlaubt, musikZiel } from './openverse'
import { erzaehlerMaengel, pausenMaengel, satzZeiten, satzZeitenText } from '../shared/erzaehler'
import { auftragFreiFuerErzaehler, ERZAEHLER, pruefungText, voraussetzungenPruefen, voraussetzungsEingabe, type Pruefung } from './voraussetzungen'
import { STIMME_ID, StimmenVerlauf, stimmenLaden, stimmenMixMangel, stimmenText, ZeilenStimmen } from './stimmen'
import { IMMER, MERK_WUNSCH, Merksaetze, merksaetzeBlock, merksaetzeLesen, merksaetzeListe, regelnAusChats, RUECKSCHAU_ERSETZT, RUECKSCHAU_MERKSAETZE, RUECKSCHAU_QUELLE } from './merksaetze' // MERKSÄTZE // STIMMEN: Erzählerstimmen ohne Schlüssel im Agent
import { Klaenge, klangAssetFile, markenklang } from './klang' // KLANG: Musik und Geräusche von ElevenLabs

const ROOT = join(homedir(), 'BaxOS')
const CLAUDE_RECORDER = join(ROOT, 'claude-aufnahme.js')
const VAULT_DIR = join(ROOT, 'vault')
const CHAT_DIR = join(ROOT, 'chats')
const WORK_DIR = join(ROOT, 'workspaces')
const SETTINGS_FILE = join(ROOT, 'settings.json')
const PROJECTS_DIR = join(ROOT, 'projects')
const WORKTREES_DIR = join(ROOT, 'worktrees')
const CAL_CACHE = join(ROOT, 'calendar-cache.json')
/** Zone des Rechners. Termine ohne Zone und alle Eingaben gelten hier. */
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin'

// ZUSCHAUEN: 'watch' ist der eigene Worker für die Video-Auswertung, nie der eines Teams.
// ART DIRECTOR: 'artdirektor' prüft Standbilder eines Videos (video_kritik), ebenso nur mit Read auf den Bildordner.
// ZWISCHENFRAGE: 'frage' beantwortet Fragen an den Master in eigenem Prozess, damit sie nicht hinter Hintergrundjobs warten.
// AUTO-MODUS: 'urteil' prüft unklare Schritte in eigenem Prozess, damit es nicht hinter anderen Läufen wartet.
// Mehrere Kritiker gleichzeitig: jeder in eigenem Prozess (artdirektor, artdirektor~2 …), sonst verdrängt der zweite Lauf den ersten.
type KritikKey = 'artdirektor' | `artdirektor~${number}`
type WorkerKey = Lane | 'system' | 'watch' | KritikKey | 'frage' | 'urteil'
const isKritikKey = (k: WorkerKey): k is KritikKey => k.split('~')[0] === 'artdirektor'
const isTeamKey = (k: WorkerKey): k is Lane => k !== 'system' && k !== 'watch' && !isKritikKey(k) && k !== 'frage' && k !== 'urteil'
/** Höchstdauer einer Kritik des Art Directors. */
const KRITIK_MS = 10 * 60_000

/** Mitgelieferter Skill des Coding-Teams für „Fehler untersuchen“. */
/** Fingerabdruck des Skills „Video erstellen“ aus 0.32.0, um ihn unverändert zu aktualisieren. */
/** 3D: Fassungen des mitgelieferten Skills „3D-Szene bauen“, die beim Start auf den neuen Stand gehoben werden. */
const DREI_D_SKILL_OLD = ['411472096a06807d805b3d82a36ff7420d259742e0c4251a793b4757858a80df', '784a85b9e31b3131259d2e85f106bb0a7a0d7b07151f20a70851b5643417fbda', '35eb08c77b7cdae3bde4478cf2f36ae847be6ebb858157bec491207bd0d6084e', 'fae510a58ae40d56934d219926265d2b3a25cfb746f8a3bc78e4fab73838871a', 'f97f1b87cf52e4f876e000c446186275add7598b06742d4a3ec7a45eb3d56c06', 'eb88fd66306600f7bfda546fc86de0348aa736c19d9f1e1fabaf63c2055cf745', 'b412fa89af8147f67900be9d12c4be91f60774410290e84c4e41eb109351145f', '2e509c64d19b57676563c0d83788aadd945f152d01068b877dad8ad4bc65ea46', '998ef18e075b1e1e01bbd0a1c17d9f99bbe3fa2edc428553ee60e1eabf355332']

/** VIDEO-BRIEF: unveränderte Fassungen ab 0.47.0 (Anleitung und Datendateien), die auf die neue Fassung gehoben werden. */
const VIDEO_BRIEF_ALT = {
  skill: ['b68cf3bc51f61ae9b1309e97b590778f12c9db8461284df4fbb1b555380c7c97', '229920fa75b1a7270cb39bbf58e617f0429ffdddade4451d96d2ddf4d365e0f1', 'e86b0769773b1ac1290bbaa67c48e62727d74eb2b6251470cc923e4f006f65d3', 'ee6869b3350ec9298fa4c0b650d84c3cd24c0d843f6599effc7b6cb897cbe2ea', '34b4ae256c5076a2ad0f69796d7f5a55953525bf9c87016f75016ade82f9c80a', '839d354b660df7f7dbfdcd44a0e53696e0e8eb6d0bc5c8cca9a8667cdea97089', '966da2061d06f344686170ab46a1584a5ef4fbb5344048aba0d336c1a3eaff2c', '02a3697c49573cb39bee93442ce9245c50f83a880172f4af854c9f3094c7b33d', '0cc6a3057e7aa007d204bc2404ca029022ddb5001d2378268b80763ce12e6609', '72145b3a41145ab7b4ffdfd043691140ffa2f6674121092cd20b222cc8078304', 'e0f7fc03ace3487726f88367fb263c9d7a24d1500946d0e9e8f4d65d7fcddd37', '286c85cd7aca0d341a0652bc49ad397627d1ff3dcfdf973fb16fb2a1e60c64d9', '7c25651c5428eb49b91249f437dd8f8295d37387779a2f4f901fa548cc16ff61', '343dba3767dfde27f2b34155b962825bc59ec83da3a29368e0275752c5bfd6b6', '85202781cba434e343b3aadaa112795190482a19d51d0897a04c282af94a903b', '2317ded334e70a58f76247b8cd08f643a10f355f41efc4d4d1e74ff8c08edf3d'],
  dateien: {
    'vorlage.md': ['2951114c84287e940927bab54a3127bf1ff59b3a475dc7fa13a8b3c1f1069a8c', 'a34358f5aa46613258b5c9c5198577e9f77e51be2782d98a342f5340c8b2d171', '98054d81034de0c677938409a6ae55d8d382c83cae030de9f9c82fa8a25caa41', '9e7cfd053bf4b35cd60e0d2cb604ca784426524e1969c952f39d0df74f90a8bb', '6ef08d230b7df16b975a69d178ea93de34d0d7772c82893bf7c83d07d7edb85d', '5d434adab71f17161c90d16408b34f801709f1a7fc25dfed2dddd2c13cce122d', 'c44ee963bd0f42c3e670e4d56ace8ee06c7369506245c7b11978c4e5d21d944b', '0868f8148727d342893211a47b81ca51aef7b64ee9f9bb250b8a8a9627bfdc64', 'cfffd93244e62652a727a1f951c288cfb51329447ff7155fec8727d45b5499a0', '366bf136922445529b7b102deea2aaa5bb5628bbef394eaec7f976c1ce184094'],
    'marke-immomvp.md': ['1acf56c08e21ce085352fa949f38f5e6af27dab6bde7eb6d86b067313faccd28', '2353c6ee87ed8d7ced1a1f2097531e539f4e779a447862fd53fbde81a7f79951', 'd7036d77d45156a0c6860f88a775bff3b9245dd210839afff56aca3f89b3e53e', '09e7921165fb87218e46584c82aba65a98def5e03a9db8392b17f141c8b8b9b5', '43ae5e9c855479d737de67c843f5112fc507b2f2f6342486a14c4bbc8fc8ee13', 'e45c8f9a30952bfe6eccf35de8d71482dbc030fcccb4383d310d9d10ae195a8f']
  }
}
/** TUTORIAL: unveränderte frühere Vorlage, die auf die neue Fassung gehoben wird. */
const TUTORIAL_BRIEF_ALT = { skill: ['bf1d94dc71f3095e1687f17507ee51194791ff48d5c8977ad2812e89d5f9d7c4'], dateien: { 'vorlage.md': ['96e2017014ccea4649ae9f372e79bf8db9e33de6969c860f356794761ad98c15'] } }
/** VIDEO: unveränderte frühere Fassungen von „Video erstellen“ (bis 0.101 eine einzige lange Datei). */
const VIDEO_SKILL_OLD = { skill: ['e09a0f524696af614fe8fa73f1f5a32da06699120a8f3deabe46323f951d88ef', '3406d507c1754c36411cdddda48ed24db8d9526e66b855102b573aca4db180d7', 'b487cbe042368434d1ea8b0adb01fffb2a4963ca4ee8637e6a29c389c129266f', 'c8a24c7e2be92b60332f9260fc67283812ea2d664ec24ba0971c0eba9d50dd27', '0a808a6ff4bcf727f919bf444cc7b5052e7a86ad153b51509a1e8e53a8113af2', 'bba2c431f2f102ac4f9a513bf8bf6b4c2400ae5340eb989dc7ea8f9767b644ac', 'f6592a356a6a61e8d92bcdab87204086ab14f09686d53271f917163a6faa989f', 'fd16ed78e7dc46fa5bf46a045164d331a34b28b5984bb5db959a5922d98aa664', 'f4b05f47e1b61c9bbc632a88f8359ff8b444143b9fa3212b4b62f6827ab21924', '7e39e1d354d6210ab4498ab09fe054e68c9ebfffdc81eab5214a3c992f7ed0e2', 'abd636669490ffda8569cc47560f582f386c5c23b31ef045299333690a8aa1c7', '605db5184a7139d0ac381bfbf42950aa3233110c1f45530ce2538c46ef371f87', '926cced0bd73de4f0d9833967a66c5cea6bd68ef85ed5d81f7c8cb42c84f92f9', '63ad73b04741f0aff67de448a0f2f9e0960242034ed2f14b3ec3ff584717988a', '50b5f2c8ef6f40bb44ba16a3b574ef6d07835394d34654566c75fe4915701dc6', '3c78d9489f7521beba902c0bdcde0b081219d6ff4d082f91e5c52e71b6ef3d48', 'ca947a06b11c25ed9348b23d0543fe6ed889ad426237bc487957cd06ac48edb2', '8a0fad8eda78010b3f788cc93cce9897bcdb377c0b815d29dafbf569746a415a', '61280f0d94b4695f069e33c0b8f568747f005d9cb4823f226e2542ce4e42235b', '5acd40ba95e88e0e3cf9fa3fa87009a80efbcad76dbf019463f845b29a3d1d7a', '0acb0cbd9d1531e8f5c6884f1480dc6b75e24dbbcb3211bfb8b02465fc3db27e', '9ea95562da6bba7fccd37a2f09c7dbd0747d2782eab29f2822a24a422d4e4367', 'eb8a1641d1a11c7eb323d35953afd7737628e18f4903c2ca0d5c17155441dcc7', '55ac00514f45ea92744f38b20bd998d9ca4e321cbd2fcd2a829944a9a0c01134', 'b458942aee94340ecdeb44a1e3bce67c882654fe1b393773423fc5f4f4cb60e6', 'a5028f1a5c70d236048271a6990d30a22f5943b96f79c16db1e74ff898755b69'], dateien: {} }

const DEBUG_SKILL = [
  '1. Fehlermeldung und Stacktrace genau lesen: Datei, Zeile, Art des Fehlers.',
  '2. Den Code an dieser Stelle und seine Aufrufer lesen, bevor du etwas änderst. Mit Grep nach verwandten Stellen suchen.',
  '3. Eine Vermutung zur Ursache in einem Satz aufschreiben.',
  '4. Einen Test schreiben, der den Fehler nachstellt, und ihn laufen lassen: er muss vor der Behebung scheitern.',
  '5. Die kleinste Änderung machen, die die Ursache behebt, nicht nur das Symptom.',
  '6. Den Test erneut laufen lassen, dann alle Tests und die Analyse (npm test und npm run typecheck oder flutter test und flutter analyze).',
  '7. Committen mit deutscher Nachricht: „Behebt …: Ursache …“.',
  '8. In der Antwort: Ursache in einem Satz, geänderte Dateien, Name des neuen Tests, Ergebnis von Tests und Analyse.'
].join('\n')

/** Fester Plan für „Fehler untersuchen“. */
function debugPlan(project: string, fehler: string, schritte: string, erwartet: string): Plan {
  return {
    komplexitaet: 'L',
    modell: 'stark',
    kriterien: ['Die Ursache ist in einem Satz benannt.', 'Ein Test, der den Fehler nachstellt, liegt bei und ist grün.', 'Die Analyse läuft ohne neue Fehler.', 'Die Änderung ist committet.'],
    auftrag: [
      `Untersuche einen Fehler im Projekt ${project} und behebe ihn. Halte dich an den Skill „Fehler untersuchen“ deines Teams.`,
      `Fehlermeldung oder Beschreibung:\n${fehler}`,
      schritte ? `Schritte zum Nachstellen:\n${schritte}` : '',
      erwartet ? `Erwartetes Verhalten:\n${erwartet}` : '',
      'Vorgehen: Ursache finden, einen Test schreiben, der den Fehler nachstellt, beheben, dann Analyse und alle Tests laufen lassen und committen. Thomas debuggt eventuell parallel in seinem eigenen Ordner, du arbeitest nur in deiner Arbeitskopie.'
    ]
      .filter(Boolean)
      .join('\n\n')
  }
}

// Bilder aus dem Asset-Ordner laufen über ein eigenes Schema, damit das Fenster keinen Dateizugriff braucht.
// stream: Videos spielen über Teilabrufe.
// corsEnabled + supportFetchAPI: das Zerlegen lädt Videos mit crossOrigin und den Ton per fetch (CORS nur fürs eigene Fenster).
// Nur für Tests ohne Grafikkarte (z. B. CI): Software-WebGL für 3D-Szenen. Im Alltag aus, weil BaxOS auch
// fremde Seiten in Webviews zeigt.
if (process.env.BAXOS_SOFTWARE_GL === '1') app.commandLine.appendSwitch('enable-unsafe-swiftshader')
protocol.registerSchemesAsPrivileged([{ scheme: GLB_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }, { scheme: 'bax-asset', privileges: { standard: true, secure: true, stream: true, corsEnabled: true, supportFetchAPI: true } }, { scheme: FRAME_SCHEME, privileges: { standard: true, secure: true } }])

interface ActiveRun {
  runId: string
  role: StepRequest['role']
  stream: boolean
  /** Sitzung, die dieser Lauf fortsetzt. */
  resume?: string
  /** GESPRÄCH: resume gehört zur vorigen Nachricht des Chats. */
  gespraech?: boolean
  /** ERST ANTWORTEN: bisheriges JSON des Planers und wie viel der Antwort daraus schon im Fenster steht. */
  plan?: { json: string; gezeigt: number }
  resolve(r: StepResult): void
  reject(e: Error): void
}

let win: BrowserWindow | null = null
let vault: Vault
let ledger: Ledger
let attention: Attention
let pipeline: Pipeline
let board: Board
/** QUELLEN: geprüfte Belege je Video-Brief (quellen.ts). */
let quellen: QuellenStore
/** Canvas, Design-Systeme und „erst Entwurf, dann Code“ (canvasHub.ts). */
let canvasHub: CanvasHub
/** Spielbare Claude-Artifacts (bax-canvas://play/<id>). */
let playStore: PlayStore
let skills: Skills
let library: Library
let secrets: Secrets
let images: Images
let codexInstalled: boolean | null = null
let google: GoogleCalendar
let icsCache: IcsCache
/** Laufende Google-Anmeldung, damit ein zweiter Klick sie nicht doppelt startet. */
let connecting: Promise<string> | null = null

/** Umgebung für Verbindungen: gespeicherte Zugangsdaten gehen vor Umgebungsvariablen. */
const env = (): NodeJS.ProcessEnv => ({ ...process.env, ...secrets.all() })

function hasCodex(): boolean {
  if (codexInstalled === null) {
    try {
      execFileSync(process.platform === 'win32' ? 'where' : 'which', ['codex'], { stdio: 'ignore' })
      codexInstalled = true
    } catch {
      codexInstalled = false
    }
  }
  return codexInstalled
}
const workers = new Map<WorkerKey, UtilityProcess>()
const runs = new Map<WorkerKey, ActiveRun>()
/** ABNAHME: je Spur, in der gerade abgenommen wird, der Weg hinaus (Stopp, Anhalten, Änderung). */
const abnahmeStopps = new Map<Lane, () => void>()
/** Prozesse, die BaxOS nach „Stopp“ selbst beendet hat: ihr Ende ist ein Abbruch, kein Fehler. */
const beendet = new WeakSet<UtilityProcess>()
/** So lange darf ein Agent-Prozess nach „Stopp“ brauchen. Danach gilt er als eingefroren. */
const STOPP_MS = 10_000

/** Lauf einer Spur abbrechen. Reagiert der Prozess nicht, wird er beendet, sonst bliebe die Aufgabe für immer auf „arbeitet“. */
function laufAbbrechen(lane: Lane): void {
  // ABNAHME: Der Kritiker läuft nicht in der Spur. Die Aufgabe wartet nicht weiter auf ihn.
  abnahmeStopps.get(lane)?.()
  const w = workers.get(lane)
  const runId = runs.get(lane)?.runId
  w?.postMessage({ type: 'cancel' } satisfies WorkerRequest)
  if (!w || !runId) return
  setTimeout(() => {
    if (workers.get(lane) !== w || runs.get(lane)?.runId !== runId || !w.pid) return
    beendet.add(w)
    absturzProtokoll('agent-eingefroren', { team: lane })
    try {
      // Nicht w.kill(): das bittet unter macOS und Linux nur, ein eingefrorener Prozess hört das nicht.
      process.kill(w.pid, 'SIGKILL')
    } catch {
      // schon weg
    }
  }, STOPP_MS)
}

/** Abstürze und Hänger mit Zeit und Grund, damit sich die Ursache hinterher finden lässt. */
function absturzProtokoll(art: string, angaben: Record<string, unknown>): void {
  try {
    appendJsonl(join(ROOT, 'abstuerze.jsonl'), { at: new Date().toISOString(), version: app.getVersion(), art, ...angaben })
  } catch {
    // Das Protokoll darf nie selbst stören.
  }
}
/** ZWISCHENFRAGE: letzte Werkzeuge und Texte je Aufgabe, nur im Speicher. */
const aktivitaet = new Aktivitaeten()
/** EINE ZEILE: Schritte der laufenden Aufgaben im Chat (arbeit.ts). */
const arbeitsZeilen = new ArbeitsZeilen((chatId, message) => {
  chats.arbeit(chatId, message)
  const team = chats.get(chatId)?.team
  if (team) emit({ team, chatId, type: 'message', message })
})
/** PARALLEL: belegte Spuren (Team oder Team~n). Ohne Begrenzung: jede Aufgabe hat Agent-Prozess und Arbeitskopie für sich. */
const busy = new LaneBook()
/** Wer gerade direkt im Projektordner arbeitet (Modus „Im Projektordner“). Weitere Aufgaben bekommen eine Arbeitskopie. */
const folders = new FolderHolder()
const teamBusy = (team: TeamId): boolean => busy.of(team).length > 0
/** Chat, für den eine Spur arbeitet. Beim Start schon vor der Aufgabe bekannt. */
const chatOfLane = (lane: Lane): string | undefined => busy.chat(lane) ?? pipeline.task(lane)?.chatId
/** Spur, in der gerade die Aufgabe dieses Chats läuft. Ein Chat arbeitet immer nur eine Aufgabe zur Zeit ab. */
const laneOfChat = (team: TeamId, chatId: string): Lane | undefined => busy.of(team).find((l) => chatOfLane(l) === chatId)
/** Läuft diese Aufgabe gerade in einer Spur? */
const taskRuns = (taskId: string): boolean => [...busy].some((l) => pipeline.task(l)?.id === taskId)
/** Offene Werkzeug-Freigaben: Master-Eintrag → Antwort an den Agent-Prozess. */
const permissions = new Map<string, { team: Lane; permId: string; taskId?: string; fuerAufgabe?: { team: TeamId; key: string } }>()
/** Eine Freigabe pro Anfrage: gilt für alle weiteren Schritte der Aufgabe und ihrer Aufträge (anfrageFreigabe.ts). */
// Eine freigegebene Anfrage gilt für die ganze Auftragskette (Marketing → Content → 3D).
const anfragen = new AnfrageFreigaben((id) => obersterAuftraggeber(id, (x) => pipeline.byId(x)))
/** STUDIO: Was die Teams an einem Video tun, je Auftragskette (src/main/studio.ts). */
const studio = new StudioHub({
  dir: join(ROOT, 'studio'),
  wurzel: (id) => obersterAuftraggeber(id, (x) => pipeline.byId(x)) ?? id,
  task: (id) => pipeline.byId(id),
  karte: (id) => board?.card(id),
  changed: () => {
    win?.webContents.send('studio:changed')
    redaktionAnstossen()
  },
  // FASSUNGEN: Verbessern-Chats bauen eine neue Fassung des Videos auf ihrer alten Karte.
  vorgaenger: (id) => verbesserungFuer(pipeline.byId(id))?.alt,
  // CAPTION: Ohne Caption schreibt BaxOS nach dem Render selbst eine (du änderst sie im Studio).
  nachRender: (p) => {
    if (!p.caption?.trim() && p.video && p.format !== 'tutorial') void captionErzeugen(p.id).catch(() => undefined)
    else if (p.video) void autoPlanen(p.video.karte).catch(() => undefined)
  }
})
/** LEITPLANKEN: Regeln, Hook-Ideen, Mindestlatte und Posting-Zeiten für Videos (studio/leitplanken.json). */
const leitplanken = new LeitplankenStore(join(ROOT, 'studio'), () => win?.webContents.send('leit:changed'))
/** LEITPLANKEN: Block für den Ausführer von Marketing und Content, sonst leer. */
const leitBlock = (team: TeamId): string => (team === 'marketing' || team === 'content' ? leitplankenPrompt(leitplanken.get(), team) : '')
/** META: Instagram-Posten, angelegt in whenReady. */
let metaHub: MetaHub | null = null
/** POSTING-DIENST: Upload-Post, angelegt in whenReady. */
let upHub: UploadPostHub | null = null
/** REDAKTIONSPLAN: angelegt in whenReady. */
let redaktion: RedaktionHub | null = null
let redaktionTimer: ReturnType<typeof setTimeout> | null = null
/** Nach Änderungen im Studio den Redaktionsplan bald abgleichen (gebündelt). */
function redaktionAnstossen(): void {
  if (!redaktion || redaktionTimer) return
  redaktionTimer = setTimeout(() => {
    redaktionTimer = null
    void redaktion?.tick().catch(() => undefined)
  }, 5000)
}
/** REDAKTIONSPLAN: Stand der neuesten Fassung zu einem Chat einer Folge. */
function produktionZuChat(chatId: string): ProduktionStand | null {
  const v = videosGruppieren(studio.liste()).find((x) => x.fassungen.some((f) => f.chatId === chatId || f.aufgaben.some((a) => a.chatId === chatId)))
  if (!v) return null
  const p = v.aktuell
  return {
    id: p.id,
    ...(p.video ? { video: p.video.karte } : {}),
    latte: latteCheck(p.bewertung, leitplanken.get().latte),
    text: p.format === 'tutorial' ? !!p.youtube?.titel?.trim() : !!p.caption?.trim(),
    aktiv: v.fassungen.some((f) => f.aufgaben.some((a) => a.aktiv)),
    gepostet: v.fassungen.some((f) => !!f.gepostet)
  }
}
/** META: Mindestlatte für eine Video-Karte, nach der letzten Bewertung ihrer Produktion im Studio. */
function latteFuerKarte(karte: string): { ok: boolean; fehlt: string[] } {
  const p = studio.liste().find((x) => x.video?.karte === karte)
  if (!p) return { ok: false, fehlt: ['Keine Bewertung im Studio zu diesem Video'] }
  return latteCheck(p.bewertung, leitplanken.get().latte)
}
/**
 * META: Automatisch planen (Schalter in den Leitplanken). Ein fertiges Video über der Mindestlatte mit Caption kommt
 * zur nächsten freien Posting-Zeit in den Plan. Geplante Posts siehst und stoppst du im Studio.
 */
async function autoPlanen(karte: string): Promise<void> {
  const l = leitplanken.get()
  if (!l.posting.auto || !l.posting.zeiten.length) return
  const p = studio.liste().find((x) => x.video?.karte === karte)
  if (!p || !latteFuerKarte(karte).ok || p.gepostet) return
  // REDAKTIONSPLAN: Folgen einer Serie plant der Redaktionsplan zu ihrem Termin, nicht „Automatisch planen“.
  const kette = p.kette ?? p.id
  if (studio.liste().some((x) => (x.kette ?? x.id) === kette && (redaktion?.istSerienChat(x.chatId) || x.aufgaben.some((a) => redaktion?.istSerienChat(a.chatId))))) return
  // POSTING-DIENST zuerst: Reels auf die Standard-Kanäle, Tutorials auf YouTube. Geplant wird beim Dienst (läuft auch bei ausgeschaltetem Rechner).
  if (upHub?.status().verbunden) {
    const konten = upHub.status().konten ?? {}
    const kanaele = (p.format === 'tutorial' ? ['youtube'] : l.posting.kanaele).filter((k) => !!konten[k as UpPlattform]) as UpPlattform[]
    const tutorial = p.format === 'tutorial'
    if (!kanaele.length || (tutorial ? !p.youtube?.titel : !p.caption)) return
    if (upHub.liste().some((x) => x.karte === karte && x.status !== 'fehler' && x.status !== 'abgebrochen')) return
    const belegtUp = upHub.liste().filter((x) => x.status === 'geplant' && x.geplantFuer).map((x) => x.geplantFuer!)
    const r = await upHub.posten({ karte, produktion: p.id, plattformen: kanaele, caption: p.caption ?? p.youtube?.beschreibung ?? '', ...(p.youtube?.titel ? { titel: p.youtube.titel, beschreibung: p.youtube.beschreibung, tags: p.youtube.tags } : {}), wann: naechsterSlot(l.posting.zeiten, new Date(), belegtUp) })
    studio.notiz(p.id, 'id' in r ? `Automatisch geplant für ${new Date(r.geplantFuer ?? '').toLocaleString('de-DE')} (${kanaele.join(', ')}).` : `Nicht automatisch geplant: ${r.fehler}`)
    return
  }
  if (!metaHub || !p.caption || !metaHub.status().verbunden) return
  const belegt = metaHub.liste().filter((x) => x.status === 'geplant' && x.geplantFuer).map((x) => x.geplantFuer!)
  const r = await metaHub.posten({ karte, caption: p.caption, produktion: p.id, wann: naechsterSlot(l.posting.zeiten, new Date(), belegt) })
  studio.notiz(p.id, 'id' in r ? `Automatisch geplant für ${new Date(r.geplantFuer ?? '').toLocaleString('de-DE')}.` : `Nicht automatisch geplant: ${r.fehler}`)
}

/**
 * CAPTION: schreibt die Caption zu einem Video aus Auftrag, Sprechtext, Untertiteln, Szenen und Leitplanken
 * (ein Modellaufruf, kein Chat). Danach greift „Automatisch planen“, wenn es eingeschaltet ist.
 */
const captionLaeuft = new Set<string>()
async function captionErzeugen(id: string): Promise<{ caption: string } | { fehler: string }> {
  const p = studio.get(id)
  if (!p) return { fehler: 'Diese Produktion gibt es nicht.' }
  if (captionLaeuft.has(id)) return { fehler: 'Die Caption wird gerade geschrieben.' }
  captionLaeuft.add(id)
  try {
    const t = pipeline.byId(p.kette ?? p.id) ?? pipeline.byId(p.id)
    const prompt = captionPrompt(p, t?.original ?? t?.text ?? '', leitplankenPrompt(leitplanken.get(), 'marketing'))
    // Nacheinander im System-Prozess, wie systemAsk (ein Lauf zur Zeit).
    const run = systemQueue.then(() => runStep('system', { role: 'categorizer', model: loadSettings(SETTINGS_FILE).models.executorDefault, system: CAPTION_SYSTEM, prompt, tools: false, stream: false }))
    systemQueue = run.then(
      () => undefined,
      () => undefined
    )
    const r = await run
    const caption = captionAusAntwort(r.text)
    if (caption.length < 10) return { fehler: 'Die Caption ließ sich nicht schreiben. Versuch es noch einmal.' }
    studio.captionSetzen(id, caption)
    studio.notiz(id, 'BaxOS hat die Caption geschrieben. Du kannst sie unter „Posten“ ändern.')
    if (p.video) void autoPlanen(p.video.karte).catch(() => undefined)
    return { caption }
  } catch (e) {
    return { fehler: `Nicht geschrieben: ${e instanceof Error ? e.message : String(e)}` }
  } finally {
    captionLaeuft.delete(id)
  }
}

/** STUDIO: Aufgabe, deren video_rendern gerade läuft (der eigene Renderer rendert immer nur ein Video zur Zeit). */
let studioEigen: Task | null = null
/** AUTO-MODUS: Urteile je Aufgabe und Schritt, nur im Speicher. */
const urteile = new UrteilSpeicher()
let urteilQueue: Promise<unknown> = Promise.resolve()
const URTEIL_MS = 25_000

/** Kurzes Urteil eines Modells über einen unklaren Schritt. Fehler und Zeitüberschreitung heißen: fragen. */
function urteilen(o: Parameters<typeof urteilPrompt>[0]): Promise<{ frei: boolean; grund: string }> {
  const lauf = async (): Promise<{ frei: boolean; grund: string }> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const frist = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        workers.get('urteil')?.postMessage({ type: 'cancel' } satisfies WorkerRequest)
        reject(new Error('zu langsam'))
      }, URTEIL_MS)
    })
    try {
      const r = await Promise.race([runStep('urteil', { role: 'orchestrator', model: loadSettings(SETTINGS_FILE).models.analyzer, system: URTEIL_SYSTEM, prompt: urteilPrompt(o), tools: false, stream: false }), frist])
      return urteilLesen(r.text)
    } catch (err) {
      return { frei: false, grund: `Die automatische Prüfung ging nicht (${err instanceof Error ? err.message : String(err)}).` }
    } finally {
      clearTimeout(timer)
    }
  }
  const run = urteilQueue.then(lauf)
  urteilQueue = run.catch(() => undefined)
  return run
}
/** „Für diese Aufgabe erlauben“: je Team und Aufgabe, nur im Main-Prozess. */
const grants = new TaskGrants()
/** Offene Fragen aus ask_approval: Master-Eintrag → Antwort an den Agenten. */
const approvals = new Map<string, { team: Lane; answer: (approved: boolean) => void; always?: () => void; forTask?: () => void; /** Bietet „Für diese Anfrage freigeben“ an. */ anfrage?: boolean; /** Token-Freigabe, dabei läuft kein Agent. */ token?: boolean }>()
/** REMOTION-RENDER: laufender Render je Spur, endet mit dem Lauf. Belegt schon während der Freigabe. */
const remotionLaeufe = new Map<Lane, RemotionLauf>()
const remotionBelegt = new Set<Lane>()
/** Aufgaben und Warteschlange über einen Neustart hinweg (tasks.json). */
let store: TaskStore
let queue: TaskQueue
/** Was in einer Aufgabe an Artifacts und Bildern entstand: Karten-IDs für Prüfung und Kritik. */
const outputs = new Map<string, Set<string>>()
/** Verbrauch fortgesetzter Sitzungen nur einmal zählen. ANHALTEN: Der Stand überlebt einen Neustart (beim Start geladen). */
let sessionTotals = new SessionTotals()
const projects = new Projects({ run: gitRunner(), root: PROJECTS_DIR })

const teamDef = (team: TeamId): TeamDef => TEAMS.find((t) => t.id === team)!
const chatFile = (team: TeamId): string => join(CHAT_DIR, `${team}.json`)

/** Mehrere Chats je Team (chats.json und chats/<id>.json). */
let chats: ChatStore
/** Stand- und Todo-Datei je Chat im Gedächtnis, Werkzeuge der Chats untereinander. */
let handover: Handover | undefined
/** UMSETZUNG: Umsetzungs-Aufträge (implement.ts). */
let implementer: Implementer
// PROJEKTWISSEN
let projektwissen: ProjektwissenHub | undefined
/** ZUSCHAUEN: Video-Auswertung (watch.ts). */
let watcher: Watcher
let videos: VideoRenderer
let skripte: VideoScripts
/** KLANG: erzeugte Musik und Geräusche (ElevenLabs) unter ROOT/video/klang. */
const klaenge = new Klaenge(join(ROOT, 'video', 'klang'))
/** STIMMEN: welche Erzählerstimme zuletzt benutzt wurde, damit Reels abwechseln (stimmen.ts). */
const stimmenVerlauf = new StimmenVerlauf(join(ROOT, 'video', 'stimmen-verlauf.json'))
/** ZEILEN: Stimme je Sprechdatei, und in welche Ordner eine Aufgabe Sprache gelegt hat (für die Mix-Prüfung). */
const zeilenStimmen = new ZeilenStimmen(join(ROOT, 'video', 'zeilen-stimmen.json'))
const spracheOrdner = new Map<string, { ordner: string; root: string }[]>()
/** ERZÄHLER: Sprechtexte, die eine Aufgabe mit sprache_erzeugen (ordner) eingesprochen hat, je Datei der letzte. */
const spracheTexte = new Map<string, Map<string, string>>()
/** VORAUSSETZUNGEN: letzte Prüfung je Aufgabe, für Aufträge an Content mit Erzähler. */
const pruefungen = new Map<string, Pruefung>()
/** MERKSÄTZE: „Stichwort → Regel“ je Team aus Wünschen und Korrekturen von Thomas (merksaetze.ts). */
const merksaetze = new Merksaetze(join(ROOT, 'merksaetze.json'))
/** 3D: Blender-Szenen des 3D-Teams. */
let blenderJobs: BlenderJobs | undefined
/** Blendkit (auch für modell_import: Bauteile von Blendkit kommen nicht als eigene 3D-Datei ins Board). */
let blendkit: Blendkit | undefined

let chatsTimer: NodeJS.Timeout | null = null
/** Seitenleiste und Kopfleiste neu laden lassen, gebündelt. */
function chatsChanged(): void {
  if (chatsTimer) return
  chatsTimer = setTimeout(() => {
    chatsTimer = null
    win?.webContents.send('chats:changed')
  }, 40)
}

function emit(e: AgentEvent): void {
  win?.webContents.send('agent:event', e)
  if (e.type === 'task' || e.type === 'idle') chatsChanged()
}

/** Chat, in den eine Meldung des Teams ohne eigene Angabe gehört: der der laufenden Aufgabe, sonst der zuletzt benutzte. */
function chatOf(team: TeamId): string {
  const id = pipeline?.task(team)?.chatId
  return id && chats.get(id)?.team === team ? id : chats.resolve(team).id
}

/** Zeile im Chat. Ohne chatId landet sie im Chat der laufenden Aufgabe des Teams. Gibt die Nachricht zurück. */
function say(team: TeamId, role: ChatMessage['role'], who: string, text: string, chatId?: string, extra?: Pick<ChatMessage, 'zwischen'>): ChatMessage {
  const id = chatId && chats.get(chatId) ? chatId : chatOf(team)
  // EINE ZEILE: Freigaben und technische Meldungen gehören in die Schritte der Aufgabe, nicht als Zeile in den Chat.
  const leise = leiseMeldung({ role, who, text })
  const task = leise ? pipeline.byChat(id) : null
  if (leise && task && (arbeitsZeilen.schritt(task, leise) || !leise.was)) return nachricht(role, who, text)
  return sayTo(id, role, who, text, extra)
}

function nachricht(role: ChatMessage['role'], who: string, text: string): ChatMessage {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, role, who: who || undefined, text, at: new Date().toISOString() }
}

/** Zeile in einem bestimmten Chat, auch in einem ohne Team (Rückfrage des Masters). */
function sayTo(chatId: string, role: ChatMessage['role'], who: string, text: string, extra: Pick<ChatMessage, 'images' | 'scene' | 'frage' | 'aenderung' | 'zwischen'> = {}): ChatMessage {
  const message: ChatMessage = { ...nachricht(role, who, text), ...extra }
  chats.push(chatId, message)
  const team = chats.get(chatId)?.team
  if (team) emit({ team, chatId, type: 'message', message })
  return message
}

/** Ein eigener Prozess pro Team: stürzt ein Team ab, laufen die anderen weiter. */
function worker(team: WorkerKey): UtilityProcess {
  let w = workers.get(team)
  if (w) return w
  // Der Agent-Prozess bekommt keine Zugangsdaten: die Umgebung ist bereinigt (policy.ts).
  // TERMINAL-KONTEXT: node muss im Suchpfad liegen, Plugin-Hooks (etwa Ponytail) starten mit „node …“.
  const pfad = pfadMitNode({ path: process.env.PATH ?? process.env.Path ?? '', home: homedir(), platform: process.platform, shimDir: join(ROOT, 'node-shim'), execPath: process.execPath })
  w = utilityProcess.fork(join(import.meta.dirname, 'agentWorker.js'), [], { serviceName: `baxos-${team}`, env: { ...agentEnv(process.env), [process.platform === 'win32' && process.env.Path !== undefined && process.env.PATH === undefined ? 'Path' : 'PATH']: pfad, ENABLE_TOOL_SEARCH: process.env.ENABLE_TOOL_SEARCH ?? 'true' } })
  w.on('message', (ev: WorkerEvent) => onWorkerEvent(team, ev))
  const own = w
  w.on('exit', () => {
    // PARALLEL: nach Feierabend einer Spur beendet (retireWorker), eventuell läuft dort schon ein neuer Prozess.
    if (workers.get(team) !== own) return
    workers.delete(team)
    // Agent-Prozess weg: sein Blender (laufend oder eingereiht) und sein Remotion-Render ebenfalls.
    blenderJobs?.cancel(team)
    remotionLaeufe.get(team as Lane)?.stop()
    const run = runs.get(team)
    runs.delete(team)
    if (isTeamKey(team)) closeStalePermissions(team)
    run?.reject(new Error(beendet.has(own) ? 'Abgebrochen.' : 'Der Agent-Prozess wurde unerwartet beendet.'))
  })
  workers.set(team, w)
  return w
}

function onWorkerEvent(key: WorkerKey, ev: WorkerEvent): void {
  // PARALLEL: key ist die Spur (z. B. „design~2“), team das Team dahinter (Einstellungen, Name, Skills).
  const run = runs.get(key)
  const lane = key as Lane
  const team = laneTeam(key)
  if (!run || run.runId !== ev.runId) return
  // PROJEKTWISSEN: was der Ausführer beim Start im Projekt geladen hat.
  if (projektwissen?.event(ev)) return
  if (ev.type === 'delta' && run.role === 'orchestrator') {
    // ERST ANTWORTEN: Der Planer schreibt JSON. Ins Fenster geht nur seine Antwort an Thomas, schon während er plant.
    if (!run.stream || !isTeamKey(key)) return
    const p = (run.plan ??= { json: '', gezeigt: 0 })
    p.json += ev.text
    const antwort = teilFeld(p.json, 'antwort')
    if (antwort.length > p.gezeigt) emit({ team, chatId: pipeline.task(lane)?.chatId, type: 'delta', text: antwort.slice(p.gezeigt) })
    p.gezeigt = Math.max(p.gezeigt, antwort.length)
  } else if (ev.type === 'zwischentext') {
    const t = isTeamKey(key) && run.role === 'executor' ? pipeline.task(lane) : null
    if (!t) return
    // Reine Ansagen („Ich lese jetzt …“) gehören zu den Schritten, alles andere ist eine Nachricht an Thomas.
    if (istAnsage(ev.text)) arbeitsZeilen.schritt(t, { art: 'sagt', was: ev.text.replace(/:$/, '.') })
    else pipeline.zwischenmeldung(t.id, ev.text)
  } else if (ev.type === 'delta') {
    if (run.stream && isTeamKey(key)) emit({ team, chatId: pipeline.task(lane)?.chatId, type: 'delta', text: ev.text })
    // ZWISCHENFRAGE: was die Agenten zuletzt geschrieben haben, für das Lagebild des Masters.
    const t = isTeamKey(key) ? pipeline.task(lane) : null
    if (t) aktivitaet.text(t.id, ev.runId, run.role, ev.text)
  } else if (ev.type === 'tool') {
    const t = isTeamKey(key) ? pipeline.task(lane) : null
    if (t) aktivitaet.werkzeug(t.id, run.role, ev.name, ev.hint)
    const s = t && run.role === 'executor' ? werkzeugSchritt(ev.name, ev.hint) : null
    if (t && s) arbeitsZeilen.schritt(t, { ...s, ...(ev.id ? { id: ev.id } : {}) })
    // STUDIO: nur der Ausführer arbeitet am Video (Planer und Prüfer lesen nur).
    if (t && run.role === 'executor') studio.werkzeug(t, ev.name, ev.hint)
  } else if (ev.type === 'tool-fehler') {
    const t = isTeamKey(key) ? pipeline.task(lane) : null
    if (t) arbeitsZeilen.fehler(t, ev.id)
  } else if (ev.type === 'session') {
    // ANHALTEN: Sitzung des Ausführers sofort an der Aufgabe merken (tasks.json), nicht erst am Ende des Laufs.
    const t = isTeamKey(key) && run.role === 'executor' ? pipeline.task(lane) : null
    if (!t) return
    pipeline.setSession(t.id, ev.sessionId)
    // GESPRÄCH: Eine neue Nachricht ohne alte Sitzung startet still mit dem Verlauf; gemeldet wird nur eine unterbrochene Aufgabe.
    if (run.resume && !ev.resumed && !run.gespraech) say(team, 'note', 'Master', 'Die bisherige Sitzung des Agenten war nicht mehr da. Die Ausführung beginnt neu mit dem Plan und dem Hinweis, nichts doppelt zu machen.', t.chatId)
  } else if (ev.type === 'rpc') {
    const studioTask = isTeamKey(key) ? pipeline.task(lane) : null
    const reply = (result: string): void => {
      // STUDIO: Ergebnis des Werkzeugs (Schritt fertig oder Fehler).
      if (studioTask) studio.ergebnis(studioTask, ev.method, result)
      void workers.get(key)?.postMessage({ type: 'rpc-reply', rpcId: ev.rpcId, result } satisfies WorkerRequest)
    }
    if (!isTeamKey(key)) return reply('Nicht verfügbar.')
    // ZUSCHAUEN: Seh-Notiz und Bilder eines Videos, startet sonst die Auswertung.
    if (ev.method === 'video_ansehen') return reply(watcher.tool(ev.params, team))
    if (ev.method === 'image_generate') {
      void agentImages(lane, ev.params).then(reply)
      return
    }
    if (CANVAS_METHODS.has(ev.method)) return reply(canvasHub.rpc(lane, ev.method, ev.params))
    if (ev.method === 'ask_approval') {
      if (canvasHub.askDraft(lane, ev.params, reply)) return
      askApproval(lane, ev.params, reply)
      return
    }
    if (ev.method.startsWith('calendar_')) {
      void calendarTool(lane, ev.method, ev.params).then(reply)
      return
    }
    if (ev.method === 'skill_vorschlag') {
      const p = ev.params as Record<string, unknown>
      const name = typeof p.name === 'string' ? p.name.trim().slice(0, 60) : ''
      const body = typeof p.anleitung === 'string' ? p.anleitung.trim().slice(0, 8000) : ''
      if (!isTeamKey(key) || !name || !body) return void reply('Nicht angelegt: Name und Anleitung fehlen.')
      const s = library.proposeSkill({ kind: 'skill-neu', team, title: `Neuer Skill „${name}“`, why: 'Vom Team auf Wunsch von Thomas angelegt.', payload: { name, slug: slugify(name), description: typeof p.beschreibung === 'string' ? p.beschreibung.slice(0, 200) : '', body } })
      libraryChanged()
      return void reply(`Als Vorschlag abgelegt (${s.id}). Thomas bestätigt ihn unter Skills und Lernen, danach gilt der Skill für das Team.`)
    }
    if (ev.method === 'modell_import') {
      reply(importModel(lane, ev.params))
      return
    }
    if (ev.method === 'video_rendern') {
      void (async (): Promise<string> => {
        // STUDIO: 3D-Clips im Drehbuch erst nach deiner Freigabe (wenn eingeschaltet).
        const abgelehnt = await clipsFreigeben(studioTask, drehbuchClips(ev.params))
        if (abgelehnt) return abgelehnt
        studio.renderStart(studioTask, 'eigen')
        studioEigen = studioTask
        try {
          const r = await videos.tool(team, ev.params as Record<string, unknown>)
          const karte = /Karte: (\S+?)\./.exec(r)?.[1]
          studio.renderEnde(studioTask, !!karte, karte, karte ? undefined : r.split('\n')[0])
          return r
        } finally {
          if (studioEigen === studioTask) studioEigen = null
        }
      })()
        .catch((e: unknown) => `Render fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    // STUDIO: Content meldet die Szenen einer Remotion-Komposition für die Timeline.
    if (ev.method === 'studio_szenen') return reply(studio.szenen(studioTask, ev.params as Record<string, unknown>, studioProjekt(studioTask, (ev.params as Record<string, unknown>).projekt)))
    if (ev.method === 'studio_caption') return reply(studio.caption(studioTask, (ev.params as Record<string, unknown>).caption))
    // REDAKTIONSPLAN: Marketing legt Themenvorschläge für eine Serie ab (Thomas gibt sie frei).
    if (ev.method === 'serie_themen') return reply(redaktion ? redaktion.themenVomTeam((ev.params as Record<string, unknown>).serie, (ev.params as Record<string, unknown>).themen) : 'Der Redaktionsplan ist noch nicht bereit.')
    if (ev.method === 'studio_youtube') {
      reply(studio.youtube(studioTask, ev.params as Record<string, unknown>))
      const k = studioTask ? studio.liste().find((x) => x.aufgaben.some((a) => a.id === studioTask.id))?.video?.karte : undefined
      if (k) void autoPlanen(k).catch(() => undefined)
      return
    }
    if (ev.method === 'video_drehbuch') return reply(videos.drehbuch(ev.params as Record<string, unknown>))
    // AUFTRAG: Auftrag an ein anderes Team, das Ergebnis kommt zurück (auftraege.ts).
    if (ev.method === 'auftrag_an_team') {
      try {
        return reply(auftragAnTeam(lane, ev.params as Record<string, unknown>))
      } catch (err) {
        return reply(`Nicht übergeben: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    // 3D: Szenen in Blender (blenderJobs.ts). Fortschritt als Zeile im Chat der Aufgabe.
    if (ev.method.startsWith('blender_')) {
      const chatId = pipeline.task(lane)?.chatId
      if (!blenderJobs) return reply('Blender ist noch nicht bereit.')
      void blenderJobs
        .tool(ev.method, ev.params as Record<string, unknown>, {
          team,
          lane,
          taskId: pipeline.task(lane)?.id,
          ...(chatId ? { chatId } : {}),
          progress: (text) => say(team, 'note', 'Blender', text, chatId),
          // Vorschau und Probe als Bilder im Chat (Dateien im Probe-Ordner des Boards).
          images: (o) => {
            const list = o.bilder.map((b) => ({ asset: probeAssetOf(b.file), label: b.label })).filter((b): b is { asset: string; label: string } => !!b.asset)
            if (list.length) sayTo(chatId && chats.get(chatId) ? chatId : chatOf(team), 'note', 'Blender', o.text, { images: list, scene: o.szene })
          }
        })
        .catch((e: unknown) => `Blender: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'video_probe') {
      void videos.probe(ev.params as Record<string, unknown>).then(reply)
      return
    }
    if (ev.method === 'video_kritik') {
      void videos.kritik(ev.params as Record<string, unknown>).then(reply)
      return
    }
    // KRITIKER: fertiges Video gegen Brief und Vergleichs-Bibliothek bewerten (videoBewertung.ts).
    if (ev.method === 'video_bewerten') {
      void videoBewerten(lane, team, ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Bewertung fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'clip_import') {
      void importClip(lane, ev.params as Record<string, unknown>).then(reply)
      return
    }
    // VIDEO-EDITOR: Skripte im eigenen Reiter statt im Referenz-Board.
    if (ev.method === 'skript_speichern') {
      const p = ev.params as Record<string, unknown>
      const r = skripte.save({ id: typeof p.id === 'string' && p.id ? p.id : undefined, titel: p.titel, text: p.text, notiz: p.notiz, format: p.format }, team)
      if (typeof r === 'string') return reply(r)
      win?.webContents.send('video:skripteChanged')
      return reply(`Skript gespeichert (${r.id}, ${SKRIPT_FORMAT_NAME[r.format ?? 'reel']}, ${r.text.split('\n').filter((z) => z.trim()).length} Zeilen). Thomas findet es im Video-Editor unter „Skripte“.`)
    }
    if (ev.method === 'skript_liste') return reply(skripte.listText())
    // LEITPLANKEN: Marketing und Content legen Hook-Ideen in der zentralen Sammlung ab.
    if (ev.method === 'hook_speichern') {
      if (team !== 'marketing' && team !== 'content') return reply('Hooks speichern nur Marketing und Content.')
      const p = ev.params as Record<string, unknown>
      const r = leitplanken.hookAdd(p.text, p.notiz, team)
      return reply(typeof r === 'string' ? `Nicht gespeichert: ${r}` : 'Hook gespeichert. Thomas sieht ihn im Studio unter Leitplanken, er steht ab jetzt als Anregung in jedem Lauf von Marketing und Content.')
    }
    if (ev.method === 'skript_lesen') {
      const id = String((ev.params as Record<string, unknown>).id ?? '')
      const s = skripte.get(id)
      return reply(s ? `${s.titel} (${SKRIPT_FORMAT_NAME[s.format ?? 'reel']})\n\n${s.text}${s.notiz ? `\n\nNotiz: ${s.notiz}` : ''}` : `Das Skript ${id} gibt es nicht.`)
    }
    // KLANG: Musik oder Geräusch bei ElevenLabs erzeugen, für das Drehbuch oder in den Arbeitsordner (Remotion).
    // STIMMEN: Stimmen des ElevenLabs-Kontos und Sprache (Proben, Erzähler für Remotion). Der Schlüssel bleibt hier.
    // MERKSÄTZE: Ein Team legt selbst einen Merksatz oder eine Lern-Notiz ab (Vault und Gedächtnis-Ordner sind für Agents gesperrt).
    if (ev.method === 'merksatz_speichern') return reply(merksatzVomTeam(lane, team, ev.params as Record<string, unknown>))
    if (ev.method === 'lernnotiz_speichern') return reply(lernnotizVomTeam(lane, team, ev.params as Record<string, unknown>))
    if (ev.method === 'voraussetzungen_pruefen') {
      void voraussetzungenVomTeam(lane, ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Nicht geprüft: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'stimmen_liste') {
      void stimmenListe()
        .catch((e: unknown) => `Nicht geladen: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'sprache_erzeugen') {
      void spracheErzeugen(lane, team, ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Nicht erzeugt: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'klang_erzeugen') {
      void klangErzeugen(lane, team, ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Nicht erzeugt: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    // QUELLEN: Marketing belegt die Fakten eines Video-Briefs, BaxOS prüft das Zitat auf der Seite.
    if (ev.method === 'quellen_belegen') {
      void quellenBelegen(lane, ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Nicht geprüft: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    // REMOTION-RENDER: lange Renders im Main-Prozess, danach Video-Karte im Board.
    if (ev.method === 'remotion_rendern') {
      void remotionRendern(lane, ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Render fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    // FIGUREN: Video-Karte aus dem Board in den Ordner eines Remotion-Projekts (etwa 3D-Clips mit Alpha).
    if (ev.method === 'clip_holen') {
      void (async (): Promise<string> => {
        const karte = typeof (ev.params as Record<string, unknown>).karte === 'string' ? ((ev.params as Record<string, unknown>).karte as string).trim() : ''
        // STUDIO: Ist die Freigabe an, wartet der Clip auf Thomas; abgelehnt geht der Wunsch zurück an Content.
        const abgelehnt = karte ? await clipsFreigeben(studioTask, [karte]) : null
        if (abgelehnt) return abgelehnt
        const r = await clipHolen({ workspace: pipeline.task(lane)?.workspace?.path, card: (id) => board.card(id), assetPath: (a) => join(board.assets, a), ffmpeg: () => videos.ffmpeg() }, ev.params as Record<string, unknown>)
        if (karte && !/^Nicht /.test(r)) studio.clipInfo(studioTask, karte, clipInfoAusText(r))
        return r
      })()
        .catch((e: unknown) => `Nicht geholt: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'canvas_als_bild') {
      void canvasAsCards(lane, ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Nicht aufgenommen: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'figma_holen') {
      void figmaForAgent(lane, ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Nicht geholt: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'figma_elemente') {
      void figmaElementeForAgent(ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Nicht gesucht: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'figma_element_holen') {
      void figmaElementHolenForAgent(lane, ev.params as Record<string, unknown>)
        .catch((e: unknown) => `Nicht geholt: ${e instanceof Error ? e.message : String(e)}`)
        .then(reply)
      return
    }
    if (ev.method === 'image_import') {
      void importImage(lane, ev.params).then(reply)
      return
    }
    if (/^(chat|todo)_/.test(ev.method)) {
      const t = pipeline.task(lane)
      try {
        reply(handover ? handover.tool(ev.method, ev.params, { team, chatId: t?.chatId, taskId: t?.id, vonTeam: vonAnderemTeam(t) }) : 'Nicht verfügbar.')
      } catch (err) {
        reply(`Fehler: ${err instanceof Error ? err.message : String(err)}`)
      }
      return
    }
    const r = board.tool(ev.method, ev.params, team)
    reply(r.text)
    if (r.used) noteBlocksUsed(pipeline.task(lane), r.used)
    if (r.blockChanged) boardChanged()
    if (r.changed) {
      if (r.changed.kind === 'artifact') remember(lane, r.changed.id)
      boardChanged(r.changed.kind === 'artifact' ? r.changed.id : undefined)
    }
  } else if (ev.type === 'permission') {
    if (!isTeamKey(key)) return void workers.get(key)?.postMessage({ type: 'permission-reply', permId: ev.permId, allow: false } satisfies WorkerRequest)
    const taskId = pipeline.task(lane)?.id
    const reply = (allow: boolean): void => void workers.get(key)?.postMessage({ type: 'permission-reply', permId: ev.permId, allow } satisfies WorkerRequest)
    // Für diese Aufgabe schon erlaubt: derselbe Befehl bzw. Chrome-Server, oder alle Regeln des Befehls („npx vitest“).
    if (ev.kind !== 'mcp' && grants.has(team, taskId, ev.key)) return reply(true)
    const name = teamDef(team).name
    const bash = ev.kind === 'bash'
    const command = bash && ev.key.startsWith('bash:') && !ev.key.endsWith(' &') ? ev.key.slice(5) : ''
    const proj = bash ? projectOf(pipeline.task(lane)) : null
    const roots = proj ? taskRoots(pipeline.task(lane), proj) : null
    // „Immer erlauben“: Regeln aus Programm und Unterbefehl (policy.ts commandRules), je Projekt gespeichert.
    const rules = command && roots ? commandRules(command, roots) : null
    if (rules && !rules.reason && rules.rules.every((r) => grants.has(team, taskId, `regel:${r}`))) return reply(true)
    if (command && proj && roots && projectAllows(command, proj.allowedCommands, roots)) return reply(true)
    // Interne Schritte (Rendern, explainroo, Lesen) laufen immer ohne Freigabe, alles nach außen fragt weiter.
    if (command && roots && internerBefehl(command, roots)) {
      say(team, 'note', 'Master', `Intern, ohne Freigabe: ${command}`, pipeline.task(lane)?.chatId)
      return reply(true)
    }
    // Automatik-Modus: leichte Werkzeuge (Test, Typprüfung, Analyse, Bauen) gibt BaxOS selbst frei und schreibt es in den Chat.
    if (command && roots && loadSettings(SETTINGS_FILE).autoApprove === true && autoApproves(command, roots)) {
      say(team, 'note', 'Master', `Automatisch freigegeben: ${command}`, pipeline.task(lane)?.chatId)
      return reply(true)
    }
    // Eine Freigabe pro Anfrage: alles Weitere läuft, außer Veröffentlichen, Löschen, Token-Intensives und Unklares.
    const befehl = ev.key.startsWith('bash:') ? ev.key.slice(5) : ev.input
    const sonder = bash ? sonderBefehl(befehl, roots) : ev.sonder === undefined ? 'unklar' : ev.sonder
    // 3D und Roblox: interne Schritte laufen immer ohne Karte.
    if (internerSchritt(team, ev.kind, ev.tool, sonder)) return reply(true)
    const was = bash ? ev.input : `${ev.tool.replace(/^mcp__/, '').replace(/__/g, ' → ')} ausführen.\n${ev.input}`
    const chatId = pipeline.task(lane)?.chatId
    // „Für diese Aufgabe erlauben“: dasselbe Werkzeug eines Dienstes fragt bis zum Ende der Aufgabe nicht mehr, solange es unklar bleibt.
    const fuerAufgabe = werkzeugFuerAufgabe(sonder, ev.kind, ev.tool)
    if (fuerAufgabe && grants.has(team, taskId, fuerAufgabe)) {
      say(team, 'note', 'Master', `Für diese Aufgabe erlaubt: ${was.replace(/\s+/g, ' ').slice(0, 200)}`, chatId)
      return reply(true)
    }
    const karte = (pruefung?: string): void => {
      const item = attention.add({
        team,
        taskId,
        ...(chatId ? { chatId } : {}),
        kind: 'freigabe',
        title: sonder ? `Eigene Freigabe: ${SONDER_LABEL[sonder]}` : 'Freigabe für diese Anfrage',
        detail: `Das ${name}-Team möchte ${bash ? 'im Projekt ausführen:\n' : ''}${was.length > 4000 ? `${was.slice(0, 4000)} …` : was}${ev.reason ? `\n\nGrund der Nachfrage: ${ev.reason}` : ''}${pruefung ? `\n\nAutomatische Prüfung: ${pruefung}` : ''}${sonder ? '' : `\n\n${ANFRAGE_HINWEIS}`}`,
        actions: sonder
          ? [
              { id: 'allow', label: 'Freigeben', primary: true },
              ...(fuerAufgabe ? [{ id: 'allow-task', label: 'Für diese Aufgabe erlauben' }] : []),
              { id: 'deny', label: 'Ablehnen' }
            ]
          : [
              { id: 'allow-request', label: 'Für diese Anfrage freigeben', primary: true },
              { id: 'allow', label: 'Nur dieser Schritt' },
              { id: 'deny', label: 'Ablehnen' }
            ]
      })
      permissions.set(item.id, { team: lane, permId: ev.permId, taskId, ...(fuerAufgabe ? { fuerAufgabe: { team, key: fuerAufgabe } } : {}) })
      pipeline.pause(lane, 'Wartet auf deine Freigabe im Master.')
    }
    // AUTO-MODUS (Standard): Routine läuft, Unklares prüft ein Modell, nur Heikles kommt als Karte.
    if (loadSettings(SETTINGS_FILE).freigabe !== 'anfrage') {
      const art = bash ? 'bash' : ev.kind === 'chrome' ? 'chrome' : 'mcp'
      const schritt = autoSchritt(sonder, art, befehl, loeschenFragt(team, vonAnderemTeam(pipeline.task(lane))))
      const kurz = was.replace(/\s+/g, ' ').slice(0, 200)
      if (schritt === 'frei') {
        if (sonder === 'token') say(team, 'note', 'Master', `Automatisch freigegeben (Erzeugung): ${kurz}`, chatId)
        return reply(true)
      }
      if (schritt === 'pruefen') {
        // Chrome: das Urteil gilt nur für genau diese Aktion (autoFreigabe.ts urteilSchluessel).
        const urteilKey = urteilSchluessel(ev)
        const gemerkt = urteile.get(taskId, urteilKey)
        if (gemerkt === true) return reply(true)
        if (gemerkt === false) return karte('schon einmal als heikel eingestuft.')
        const laufId = runs.get(key)?.runId
        void urteilen({ aufgabe: pipeline.task(lane)?.text ?? '', team: name, art, schritt: was, hinweis: sonder ? SONDER_LABEL[sonder] : undefined, ordner: roots?.cwd }).then((u) => {
          urteile.set(taskId, urteilKey, u.frei)
          // Lauf inzwischen vorbei: keine Karte mehr für einen Schritt, auf den niemand wartet.
          if (!laufId || runs.get(key)?.runId !== laufId) return
          if (u.frei) {
            say(team, 'note', 'Master', `Automatisch geprüft und freigegeben: ${kurz}${u.grund ? ` (${u.grund})` : ''}`, chatId)
            reply(true)
          } else karte(u.grund)
        })
        return
      }
      return karte()
    }
    if (!sonder && anfragen.gilt(taskId)) {
      say(team, 'note', 'Master', `Mit der Anfrage freigegeben: ${was.replace(/\s+/g, ' ').slice(0, 200)}`, chatId)
      return reply(true)
    }
    karte()
  } else if (ev.type === 'done' || ev.type === 'error') {
    runs.delete(key)
    // Lauf vorbei oder abgebrochen: ein noch laufendes Blender dieser Spur wird beendet.
    blenderJobs?.cancel(key)
    remotionLaeufe.get(lane)?.stop()
    remotionLaeufe.delete(lane)
    if (isTeamKey(key)) closeStalePermissions(lane)
    if (ev.type === 'done') {
      const at = new Date().toISOString()
      let tokens = 0
      let costUsd = 0
      // Fortgesetzte Sitzungen melden die Summe seit Beginn, gebucht wird nur der Zuwachs.
      // Gemerkt werden nur Sitzungen des Ausführers: nur sie werden fortgesetzt (Nachbesserung, Fortsetzen).
      for (const u of sessionTotals.delta(ev.sessionId, !!run.resume, ev.usage, run.role === 'executor')) {
        ledger.add({ at, team: isTeamKey(key) ? team : 'system', role: run.role, ...u })
        tokens += u.inputTokens + u.outputTokens
        costUsd += usageCost(u)
      }
      // ZUSCHAUEN: Inhalte aus Videos (video_ansehen) gelten wie Webinhalt.
      // Eine gelesene Seh-Notiz (type watching, per Read oder als Fundstelle der Gedächtnissuche) zählt genauso.
      const webContent = (ev.tools ?? []).some((t) => t === 'WebFetch' || t === 'WebSearch' || /chrome|browser|video_ansehen|video_bewerten/i.test(t)) || readsWatchingNote(ev.reads ?? [], VAULT_DIR)
      // Für „Benutzt“ in der Leiste: Werkzeugnamen als verständliche Verbindungen, gelesene Skills.
      const known = Object.entries(loadSettings(SETTINGS_FILE).connectors).map(([id, c]) => ({ id, label: c.label }))
      // Höchstzahl an Schritten: nur der Ausführer einer Aufgabe macht in derselben Sitzung weiter, alle anderen Läufe enden wie bisher mit Fehler.
      if (ev.stopped === 'turns' && !(isTeamKey(key) && run.role === 'executor')) return run.reject(new Error('Lauf abgebrochen (error_max_turns). Der Lauf brauchte mehr Schritte als erlaubt.'))
      run.resolve({ text: ev.text, sessionId: ev.sessionId, tokens, costUsd, webContent, stopped: ev.stopped, connections: connectionNames(ev.tools ?? [], known), skills: ev.skills ?? [] })
    } else run.reject(new Error(ev.message))
  }
}

/** Das aktive Projekt eines Teams, nur wenn sein Ordner noch da ist. */
function activeProject(team: TeamId, st: Settings = loadSettings(SETTINGS_FILE)): ReturnType<typeof projectFor> {
  const p = projectFor(st.projects, team)
  return p && existsSync(p.path) ? p : null
}

/** Ordner, in dem eine Projekt-Aufgabe arbeitet: die Arbeitskopie oder der Projektordner. */
const workPath = (task: Task | null, p: { path: string } | null): string | null => (p ? (task?.workspace?.path ?? p.path) : null)

/** TERMINAL-KONTEXT: Rollen eines Teams, die wie Claude Code im Terminal laden (Einstellungen, Plugins, Preset). */
const TERMINAL_ROLLEN = new Set<StepRequest['role']>(['executor', 'orchestrator', 'analyzer', 'critic'])

/** TERMINAL-KONTEXT: Projektkontext für Planer, Prüfer und Kritiker (terminalKontext.ts). */
function kontextFuer(task: Task, role: 'orchestrator' | 'analyzer' | 'critic'): string {
  const p = activeProject(task.team)
  const dir = task.workspace?.path && existsSync(task.workspace.path) ? task.workspace.path : p?.path
  return agentKontext({ dir, role, codeTeam: CODE_TEAMS.includes(task.team), claudeDir: claudeDir() })
}

/** Führt einen Schritt der Aufgabe im Agent-Prozess des Teams aus. */
function runStep(team: WorkerKey, step: StepRequest, watchDir?: string): Promise<StepResult> {
  return new Promise((resolve, reject) => {
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const work = join(WORK_DIR, team.replace('~', '-'))
    mkdirSync(work, { recursive: true })
    const req: RunRequest = { type: 'run', runId, model: step.model, systemPrompt: step.system, prompt: step.prompt, tools: [], cwd: work, vaultDir: VAULT_DIR, sessionId: step.resume, maxTurns: 1, stream: step.stream, maxBudgetUsd: step.maxBudgetUsd, ...(step.fallbackPrompt ? { fallbackPrompt: step.fallbackPrompt } : {}) }
    // TERMINAL-KONTEXT: Ausführer, Planer, Prüfer und Kritiker eines Teams laden Einstellungen, Plugins und Skills
    // wie Claude Code im Terminal und behalten das Preset claude_code. Hilfsläufe (Kategorien, Urteile) bleiben schlank.
    if (isTeamKey(team) && TERMINAL_ROLLEN.has(step.role)) req.kontext = true
    else req.preset = false
    // ZUSCHAUEN und ART DIRECTOR: nur Read, nur Leserecht auf den Bildordner.
    if ((team === 'watch' || isKritikKey(team)) && watchDir) Object.assign(req, watchRunOptions(watchDir))
    if (step.tools && isTeamKey(team)) {
      const st = loadSettings(SETTINGS_FILE)
      const c = connectorsFor(st, laneTeam(team), env())
      // Mit Projekt arbeitet der Ausführer im Klon und darf dort schreiben, sonst nur lesen.
      // Bei einer Arbeitskopie gelten Rechte und Arbeitsordner nur dort, der Ordner des Nutzers bleibt tabu.
      const project = step.role === 'executor' ? activeProject(laneTeam(team), st) : null
      const dir = workPath(pipeline.task(team), project)
      if (dir && !existsSync(dir)) return reject(new Error(`Die Arbeitskopie ${dir} fehlt. Starte die Aufgabe neu.`))
      // ENTWURF: Design liest das Projekt nur (vorhandene Oberfläche, Tokens) und schreibt nie Code.
      const schreiben = !!dir && !nurEntwurf(laneTeam(team))
      Object.assign(req, {
        cwd: dir ?? work,
        tools: [...(schreiben ? ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'] : ['Read', 'Glob', 'Grep']), ...WEB_TOOLS],
        roots: { read: [...(dir ? [dir] : []), VAULT_DIR, board.assets, work], write: schreiben && dir ? [dir] : [] },
        // Browser-Arbeit (ChatGPT, Canvas) braucht viele kleine Schritte; 25 reichten dafür nicht.
        maxTurns: step.maxTurns ?? 60,
        mcpServers: c.mcpServers,
        extraArgs: c.extraArgs,
        autoAllow: c.autoAllowBy,
        nurListe: c.nurListe,
        chromeAllow: c.chromeAllow || undefined,
        boardTools: true,
        // 3D: Blender-Werkzeuge nur für das 3D-Team.
        blender: laneTeam(team) === '3d',
        extraDirs: [board.assets, work]
      })
      // PROJEKTWISSEN: im Projekt lädt das SDK CLAUDE.md, Regeln, Skills, Agenten und Befehle; dazu Skill und Agent.
      // TERMINAL-KONTEXT: immer, kritische Schlüssel der Projekt-Einstellungen überschreibt BaxOS ohne Einwilligung.
      if (dir && project && schreiben) {
        const lauf = projektLauf(dir, project, agentEnv(process.env))
        Object.assign(req, { projekt: lauf.projekt, tools: [...req.tools, ...lauf.tools] })
        projektwissen?.merke(runId, project.id)
      }
    }
    runs.set(team, { runId, role: step.role, stream: step.stream, resume: step.resume, gespraech: step.gespraech, resolve, reject })
    worker(team).postMessage(req)
  })
}

/**
 * ART DIRECTOR, Kritiker und Abnahme: frischer Blick in eigenem Prozess, nur Read auf den Bildordner, mit Zeitgrenze.
 * Jeder gleichzeitige Lauf bekommt einen freien Platz; zusätzliche Prozesse enden danach.
 */
async function kritikLauf(dir: string, system: string, prompt: string): Promise<string> {
  let key: KritikKey = 'artdirektor'
  for (let n = 2; runs.has(key); n++) key = `artdirektor~${n}`
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_ok, no) => (timer = setTimeout(() => no(new Error('Zeitgrenze erreicht')), KRITIK_MS)))
  const run = runStep(key, { role: 'critic', model: loadSettings(SETTINGS_FILE).models.executorHeavy, system, prompt, tools: true, stream: false }, dir)
  try {
    return (await Promise.race([run, late])).text
  } catch (e) {
    // Lauf abbrechen und auf sein Ende warten (höchstens 30 s), damit die nächste Kritik nicht in ihn fällt.
    workers.get(key)?.postMessage({ type: 'cancel' } satisfies WorkerRequest)
    await Promise.race([run.catch(() => undefined), new Promise((ok) => setTimeout(ok, 30_000))])
    throw e
  } finally {
    clearTimeout(timer)
    const w = key === 'artdirektor' || runs.has(key) ? undefined : workers.get(key)
    if (w) {
      workers.delete(key)
      w.kill()
    }
  }
}

/** 3D: Bilddatei im Probe-Ordner des Boards als Asset-Pfad (probe/blender/<name>), sonst null. */
function probeAssetOf(file: string): string | null {
  return probeAsset(board.assets, file)
}

/** Merkt eine Karte (Artifact oder Bild), die in der laufenden Aufgabe des Teams entstand. */
function remember(lane: Lane, cardId: string): void {
  rememberTask(pipeline.task(lane)?.id, cardId)
}

/** Karte als Ergebnis einer bestimmten Aufgabe merken (auch wenn die Spur inzwischen eine andere zeigt). */
function rememberTask(id: string | undefined, cardId: string): void {
  if (!id || !pipeline.byId(id)) return
  const set = outputs.get(id) ?? new Set<string>()
  set.add(cardId)
  outputs.set(id, set)
  const card = board.card(cardId)
  if (card) pipeline.addOutput(id, { cardId, title: card.title, kind: card.kind })
}

/** Für die Skill-Fragen zwischen Teams: Skills, Vorschläge und die jüngsten Aufgaben je Team. */
const cross = (): CrossDeps => ({
  skills,
  library,
  recentTasks: (team) =>
    store
      .tasks()
      .filter((t) => t.team === team)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 10)
      .map((t) => ownText(t.text).slice(0, 300))
})

/** Verbindungen, die ein Team gerade hat, mit denselben Namen wie in der Leiste. */
function availableConnections(team: TeamId): string[] {
  const st = loadSettings(SETTINGS_FILE)
  const names = Object.entries(st.connectors)
    .filter(([, c]) => c.enabled && (c.teams === 'alle' || c.teams.includes(team)))
    .map(([id, c]) => connectorName(id, c.label))
  if (google.connected() || secretOr('GCAL_ICS_URL')) names.push('Kalender')
  return names
}

/** Inhalte der Artifacts dieser Aufgabe (gekürzt), Bilder nur mit Titel und Art. */
function taskOutputs(task: Task): string {
  const items: RunOutput[] = []
  for (const cardId of outputs.get(task.id) ?? []) {
    const card = board.card(cardId)
    if (!card) continue
    if (card.kind === 'artifact' && card.artifactId) {
      const a = board.artifact(card.artifactId)
      items.push({ title: card.title, kind: `Artifact ${a?.artifact.kind ?? ''}, Version ${a?.version ?? '?'}`.replace('  ', ' '), content: a?.content ?? '' })
    } else items.push({ title: card.title, kind: card.kind === 'image' ? 'Bild' : card.kind })
  }
  return artifactDigest(items)
}

/** Rechte-Wurzeln einer Projekt-Aufgabe, wie sie der Agent-Lauf bekommt. */
function taskRoots(task: Task | null, p: { path: string }): { cwd: string; read: string[]; write: string[] } | null {
  const dir = workPath(task, p)
  return dir ? { cwd: dir, read: [dir, VAULT_DIR], write: [dir] } : null
}

/** Offene Freigaben eines Teams, deren Lauf vorbei ist, sind nicht mehr bedienbar. */
function closeStalePermissions(lane: Lane): void {
  for (const [id, p] of permissions) {
    if (p.team !== lane) continue
    permissions.delete(id)
    attention.close(id, 'abgelaufen')
  }
  for (const [id, a] of approvals) {
    if (a.team !== lane) continue
    approvals.delete(id)
    a.answer(false)
    attention.close(id, 'abgelaufen')
  }
  canvasHub.closeStale(lane)
  pipeline.unpause(lane)
}

/**
 * Push des Arbeits-Branches einer Aufgabe. Löst nur Thomas aus, nie ein Agent. Ein Push gilt als
 * Freigabe durch ihn. Nach einem Neustart unterbrochene Aufgaben dürfen ihre Änderungen ebenfalls pushen.
 * LIEFERN: holt vorher den Stand von GitHub und führt lokal zusammen, nie erzwungen (liefern.ts).
 */
async function pushTask(task: Task | null): Promise<string> {
  return task ? (await ausliefern(task.id, 'push')).grund : 'Zu dieser Aufgabe gehört kein Projekt.'
}

/**
 * Repo eines Projekts aus origin nachtragen: Bekommt ein lokal verbundener Ordner später ein GitHub-Repo, erkennt
 * BaxOS es selbst, ohne Trennen und neu Verbinden (Teams, Modus und Freigaben bleiben).
 */
async function repoNachtragen(p: { id: string; path: string; repo?: string } | null): Promise<string | undefined> {
  // Nur nachtragen, nie ersetzen: ein umgebogenes origin (etwa durch einen Agenten) ändert das verbundene Repo nicht.
  if (!p || p.repo || !existsSync(p.path)) return p?.repo
  const r = await projects.originRepo(p.path).catch(() => undefined)
  if (!r) return p.repo
  const st = loadSettings(SETTINGS_FILE)
  const x = st.projects.find((q) => q.id === p.id)
  if (x) {
    x.repo = r
    saveSettings(SETTINGS_FILE, st)
  }
  p.repo = r
  return r
}

/** Zeigt origin auf ein anderes Repo als das verbundene? Dann kein Push, kein Pull Request, kein Zusammenführen. */
async function repoAbweichung(p: { path: string; repo?: string } | null): Promise<string> {
  if (!p?.repo || !existsSync(p.path)) return ''
  const r = await projects.originRepo(p.path).catch(() => undefined)
  return r && r.toLowerCase() !== p.repo.toLowerCase() ? `origin zeigt auf ${r}, verbunden ist aber ${p.repo}. BaxOS pusht und führt nichts zusammen. Prüf die Adresse im Projektordner (git remote -v) oder verbinde das Projekt neu.` : ''
}

/** Projekte, bei denen der Hinweis „Stand von GitHub nicht geholt“ schon kam (einmal je Sitzung). */
const syncHinweise = new Set<string>()

const folderKey = (p: string): string => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))

/** Pull Request zu einer Aufgabe: vorhandenen öffnen, sonst bis zum Pull Request ausliefern. Fehlermeldung oder ''. */
async function pullRequestFor(task: Task | null, o: { oeffnen?: boolean } = {}): Promise<string> {
  if (!task) return 'Zu dieser Aufgabe gehört kein Projekt.'
  const vorhanden = task.shipped?.prUrl ?? task.liefern?.prUrl
  if (!vorhanden) {
    const r = await ausliefern(task.id, 'pr')
    if (r.grund) return r.grund
  }
  const url = pipeline.byId(task.id)?.shipped?.prUrl ?? vorhanden
  if (url && o.oeffnen !== false && /^https:\/\/github\.com\//.test(url)) void shell.openExternal(url)
  return ''
}

/**
 * Roblox liefert nach bestandener Prüfung selbst aus: Push und Pull Request, nur in sein Repo (robloxTeam.ts).
 * true = BaxOS übernimmt, kein „Ergebnis prüfen“. Geht es ohne Halt nicht (etwa ohne Token), kommt der Eintrag doch.
 */
function robloxLiefern(task: Task): boolean {
  if (!liefertSelbst(task.team, projectOf(task))) return false
  // Nach dem Gedächtnis-Pfleger, wie bei der Umsetzung im Canvas: approve() läuft erst zu Ende.
  setTimeout(() => {
    void ausliefern(task.id, 'pr').then((r) => {
      if (!r.grund || r.halt) return
      say(task.team, 'error', '', r.grund, task.chatId)
      attention.add({ team: task.team, taskId: task.id, ...(task.chatId ? { chatId: task.chatId } : {}), kind: 'ergebnis', title: 'Ergebnis prüfen', detail: `„${task.text.split('\n')[0].slice(0, 120)}“\nBaxOS konnte nicht selbst ausliefern: ${r.grund}`, actions: ergebnisAktionen(task.team) })
    })
  }, 2000)
  return true
}

// ── LIEFERN: Branch je Chat und Ausliefern (liefern.ts) ─────────────────────

/** Welcher Chat arbeitet auf welchem Branch und wo (chat-branches.json). Der Projektordner bleibt belegt bis ausgeliefert oder verworfen. */
let chatArbeit: ChatArbeitStore
/** Laufende Lieferungen: Aufgabe → Chat. Solange wartet neue Arbeit in diesem Chat. */
const lieferungen = new Map<string, string | undefined>()
const chatLiefert = (chatId: string): boolean => [...lieferungen.values()].includes(chatId)

function lieferung(): Lieferung {
  return new Lieferung({
    git: projects,
    token: githubToken,
    fetch: (u, init) => net.fetch(u, init),
    runChecks: (dir, cmds) => runChecks(dir, cmds, { exec: execCheck, env: agentEnv(process.env), platform: process.platform, exists: existsSync }),
    tempRoot: WORKTREES_DIR
  })
}

/** Text des Pull Requests aus Auftrag und Ergebnis, mit allen Aufgaben dieses Branchs. */
function prText(task: Task): { title: string; body: string } {
  const mit = mitGeliefert(task, pipeline.all())
  const body = [`Aufgabe an das ${teamDef(task.team).name}-Team in BaxOS:`, task.text.slice(0, 2000), '', 'Ergebnis:', (task.result ?? '').slice(0, 6000), ...(mit.length ? ['', 'Auf demselben Branch:', ...mit.map((t) => `- ${t.text.split('\n')[0].slice(0, 120)}`)] : [])].join('\n')
  return { title: task.text.split('\n')[0].slice(0, 72), body }
}

/**
 * Freigegebene Arbeit ausliefern: bis 'push', 'pr' oder 'merge' (Freigeben). Zeilen im Chat, bei einem Halt ein Eintrag
 * im Master mit passenden Knöpfen (halt: true). Ohne Start (gesperrt, kein Token …) nur der Grund. Je Aufgabe einmal zugleich.
 */
async function ausliefern(taskId: string, bisWunsch: 'push' | 'pr' | 'merge', o: { weiter?: boolean } = {}): Promise<{ grund: string; halt?: boolean }> {
  const task = pipeline.byId(taskId)
  if (!task?.workspace || !projectOf(task)) return { grund: 'Zu dieser Aufgabe gehört kein Projekt.' }
  if (lieferungen.has(task.id)) return { grund: '' }
  // Gleich belegen: ein zweiter Klick (Master und Aufgaben-Panel) startet keinen zweiten Lauf.
  lieferungen.set(task.id, task.chatId)
  try {
    return await ausliefernJetzt(task, bisWunsch, o)
  } finally {
    lieferungen.delete(task.id)
    startQueued(task.team)
  }
}

async function ausliefernJetzt(task: Task, bisWunsch: 'push' | 'pr' | 'merge', o: { weiter?: boolean }): Promise<{ grund: string; halt?: boolean }> {
  const p = projectOf(task)!
  const ws = task.workspace!
  // ABLAGE: Nur Code-Teams liefern nach GitHub aus, nie aus einer Ablage (Content landete sonst in main des Produkts).
  if (!darfAusliefern(task.team, p)) return { grund: `${teamDef(task.team).name}-Arbeit geht nicht nach GitHub. Sie bleibt in ${p.ablage ? 'der Ablage' : `${p.name} auf ${ws.branch}`}, Ergebnisse stehen im Board.` }
  if (task.status === 'cloud') return { grund: 'Die Aufgabe läuft in der Cloud. Erst abbrechen.' }
  if (task.status !== 'freigegeben' && !task.interrupted) return { grund: 'Ausgeliefert wird erst nach der Freigabe der Aufgabe.' }
  if (task.shipped?.merged) return { grund: '' }
  if (!existsSync(p.path)) return { grund: 'Der Projektordner fehlt.' }
  const sperre = lieferSperre(task, pipeline.all())
  if (sperre) return { grund: sperre }
  await repoNachtragen(p)
  const abw = await repoAbweichung(p)
  if (abw) return { grund: abw }
  const token = githubToken()
  let bis = bisWunsch
  if (bis !== 'push' && !p.repo) return { grund: 'Dieses Projekt liegt nicht auf GitHub. Einen Pull Request gibt es nur für GitHub-Repos.' }
  if (bis !== 'push' && !token) return { grund: 'Für Pull Request und Zusammenführen fehlt das GitHub-Token. Trag es unter Verbindungen ein.' }
  const zeile = (text: string): void => void say(task.team, 'note', 'BaxOS', text, task.chatId)
  if (bis === 'merge' && p.implement?.merge === false) {
    zeile('Zusammenführen ist für dieses Projekt abgeschaltet. BaxOS legt den Pull Request an, zusammenführen machst du selbst.')
    bis = 'pr'
  }
  const alt = task.liefern
  if (!o.weiter || !alt || alt.phase === 'offen' || alt.finished) pipeline.setLiefern(task.id, { phase: 'pruefen', bis, runden: 0, stoppedAt: undefined, reason: undefined, art: undefined, dateien: undefined, gegen: undefined, finished: undefined, ...(alt?.prUrl ? { prUrl: alt.prUrl, prNumber: alt.prNumber } : {}) })
  zeile(o.weiter ? 'Nach dem Neustart geht das Ausliefern weiter.' : bis === 'merge' ? `Ausliefern von ${ws.branch}: Stand von GitHub holen, pushen, Pull Request, Prüfungen abwarten, zusammenführen.` : bis === 'pr' ? `${ws.branch} wird gepusht und bekommt einen Pull Request.` : `${ws.branch} wird gepusht.`)
  const { title, body } = prText(task)
  const r = await lieferung().run(
    { repo: p.repo ?? '', projectPath: p.path, branch: ws.branch, target: p.defaultBranch, defaultBranch: p.defaultBranch, title, body, bis, checks: validChecks(p.implement?.checks), ...(p.repo && token ? { mergeArt: () => mergeArt(p.repo!, token, (u, init) => net.fetch(u, init)) } : {}) },
    {
      get: () => pipeline.byId(task.id)?.liefern,
      set: (patch) => {
        pipeline.setLiefern(task.id, patch)
        if (patch.phase === 'pr' && patch.sha) pipeline.ship(task.id, { pushed: true })
        if (patch.prUrl) pipeline.ship(task.id, { pushed: true, prUrl: patch.prUrl })
      },
      say: zeile
    }
  )
  if (!r.ok) {
    lieferHalt(task.id, r)
    return { grund: r.grund, halt: true }
  }
  pipeline.setLiefern(task.id, { finished: true })
  pipeline.ship(task.id, { pushed: true, ...(r.prUrl ? { prUrl: r.prUrl } : {}), ...(r.merged ? { merged: true } : {}), ...(r.entfernt ? { removed: true } : {}) })
  if (r.merged) geliefert(task, r.prUrl, r.nr, r.hinweise)
  else if (r.prUrl) zeile(`Pull Request: ${r.prUrl}`)
  return { grund: '' }
}

/** Nach dem Zusammenführen: alle Ergebnisse auf diesem Branch sind ausgeliefert, der Chat gibt Branch und Ordner frei. */
function geliefert(task: Task, prUrl: string | undefined, nr: number | undefined, hinweise: string[]): void {
  for (const t of [task, ...mitGeliefert(task, pipeline.all())]) {
    if (t.id !== task.id) pipeline.ship(t.id, { pushed: true, merged: true, ...(prUrl ? { prUrl } : {}) })
    attention.resolveWhere((i) => i.taskId === t.id && i.kind === 'ergebnis', 'geliefert')
    // Eine Umsetzung auf diesem Branch ist damit auch fertig (Elemente im Canvas auf „umgesetzt“).
    if (t.implement) void implementer.geliefertUeber(t.id, prUrl)
  }
  const ws = task.workspace!
  for (const a of chatArbeit.all()) if (a.projectId === ws.projectId && a.branch === ws.branch) chatArbeit.remove(a.chatId)
  say(task.team, 'note', 'BaxOS', [`Ausgeliefert: zusammengeführt${nr ? ` (Pull Request #${nr})` : ''}${prUrl ? `: ${prUrl}` : '.'}`, ...hinweise].join('\n'), task.chatId)
}

/** Halt beim Ausliefern: Grund im Chat, Eintrag im Master mit dem nächsten Schritt (Team löst, Team bessert nach, nochmal). */
function lieferHalt(taskId: string, h: LieferHalt): void {
  const task = pipeline.byId(taskId)
  if (!task) return
  const url = task.liefern?.prUrl ?? task.shipped?.prUrl
  const titel = h.art === 'konflikt' ? 'Konflikt beim Ausliefern' : h.art === 'rot' ? 'Prüfungen rot' : h.art === 'ungesichert' ? 'Nicht committete Änderungen' : 'Nicht ausgeliefert'
  const team = h.art === 'konflikt' ? [{ id: 'liefern:konflikt', label: 'Team löst den Konflikt', primary: true }] : h.art === 'rot' ? [{ id: 'liefern:nachbessern', label: 'Team bessert nach', primary: true }] : h.art === 'ungesichert' ? [{ id: 'liefern:commit', label: 'Team committet', primary: true }] : []
  say(task.team, 'note', 'Master', `Nicht ausgeliefert: ${h.grund}${url ? `\nDer Pull Request bleibt offen: ${url}` : ''}`, task.chatId)
  attention.add({
    team: task.team,
    taskId,
    ...(task.chatId ? { chatId: task.chatId } : {}),
    kind: 'ergebnis',
    title: titel,
    detail: `„${task.text.split('\n')[0].slice(0, 120)}“\n${h.grund}${url ? `\n${url}` : ''}`,
    actions: [...team, { id: 'liefern:retry', label: 'Nochmal ausliefern', primary: !team.length }, ...(url ? [{ id: 'liefern:pr', label: 'Pull Request öffnen' }] : []), { id: 'discard', label: 'Verwerfen' }]
  })
}

/** Folgeauftrag im selben Chat und auf demselben Branch: Konflikt lösen, rote Prüfungen beheben, Offenes committen. */
async function lieferAktion(item: { taskId?: string; chatId?: string; team: TeamId; title: string; detail: string; kind: AttentionItem['kind']; actions: AttentionItem['actions'] }, action: string): Promise<void> {
  const task = item.taskId ? pipeline.byId(item.taskId) : null
  if (!task?.workspace) return
  const s = task.liefern ?? task.implement?.ship
  const nochmal = (grund: string): void => {
    say(task.team, 'error', '', grund, task.chatId)
    attention.add({ team: item.team, taskId: task.id, ...(item.chatId ? { chatId: item.chatId } : {}), kind: item.kind, title: item.title, detail: item.detail, actions: item.actions })
  }
  if (action === 'liefern:pr') {
    const url = s?.prUrl ?? task.shipped?.prUrl
    if (url && /^https:\/\/github\.com\//.test(url)) void shell.openExternal(url)
    const { id: _i, at: _a, resolved: _r, ...rest } = item as AttentionItem
    attention.add(rest)
    return
  }
  if (action === 'liefern:retry') {
    const r = await ausliefern(task.id, task.liefern?.bis ?? 'merge')
    if (r.grund && !r.halt) nochmal(r.grund)
    return
  }
  const branch = task.workspace.branch
  const p = projectOf(task)
  const ziel = task.implement?.target ?? p?.defaultBranch ?? 'main'
  let text = ''
  if (action === 'liefern:konflikt') {
    const gegen = s?.gegen ?? `origin/${ziel}`
    const dateien = s?.dateien ?? []
    // Branch je Chat: BaxOS beginnt das Zusammenführen dort, wo der Chat arbeitet, die Konfliktmarker stehen dann in den Dateien.
    const a = task.chatId ? chatArbeit.get(task.chatId) : null
    let begonnen = false
    if (p && a && a.branch === branch && existsSync(a.path)) {
      try {
        const st = await projects.status(a.path)
        if (st.branch === branch && st.clean) {
          const offen = await projects.startConflictMerge(a.path, `refs/remotes/${gegen}`, `${gegen.replace(/^origin\//, '')} in ${branch} zusammengeführt`)
          begonnen = offen.length > 0
          if (!offen.length) return nochmal('Der Konflikt ist inzwischen weg, BaxOS hat zusammengeführt. Gib das Ergebnis mit „Nochmal ausliefern“ frei.')
        }
      } catch (err) {
        return nochmal(err instanceof Error ? err.message : String(err))
      }
    }
    text = [
      `Beim Ausliefern gab es einen Konflikt zwischen ${branch} und ${gegen}${dateien.length ? ` in: ${dateien.join(', ')}` : ''}.`,
      begonnen
        ? `BaxOS hat das Zusammenführen mit ${gegen} schon begonnen, die Dateien enthalten Konfliktmarker.`
        : `Führe ${gegen} in ${branch} zusammen (git merge ${gegen}), BaxOS hat den Stand schon geholt.`,
      'Löse jeden Konflikt so, dass beide Absichten erhalten bleiben: die Änderungen dieses Chats und die, die inzwischen auf dem Zielzweig dazukamen. Entferne alle Konfliktmarker, lass Tests und Analyse des Projekts laufen und schließe mit git add und git commit --no-edit ab.',
      'Nicht pushen und nicht rebasen: BaxOS liefert danach aus.'
    ].join('\n')
  } else if (action === 'liefern:nachbessern') {
    const rot = s?.dateien ?? s?.checks?.failed ?? []
    text = [
      `Die Prüfungen für ${branch} sind rot${rot.length ? `: ${rot.join(', ')}` : ''}.${s?.prUrl ? ` Pull Request: ${s.prUrl}` : ''}`,
      s?.reason ? `Meldung: ${s.reason.slice(0, 1500)}` : '',
      'Finde die Ursache (Tests und Analyse des Projekts hier laufen lassen), behebe sie auf diesem Branch und committe.',
      'Nicht pushen: BaxOS liefert danach aus.'
    ]
      .filter(Boolean)
      .join('\n')
  } else if (action === 'liefern:commit') {
    text = `Auf ${branch} liegen nicht committete Änderungen. Sieh sie dir an (git status, git diff) und committe, was zur Aufgabe gehört, mit einer kurzen deutschen Nachricht. Nicht pushen: BaxOS liefert danach aus.`
  } else return
  void send(task.team, text, undefined, {}, 'du', task.chatId)
}

/**
 * Verworfen: der Branch des Chats wird frei, wenn auf ihm nichts anderes mehr wartet. Der Projektordner geht zurück auf
 * den Standard-Branch (nur sauber), eine saubere Arbeitskopie verschwindet. Der Branch bleibt lokal erhalten.
 */
async function chatLoslassen(task: Task): Promise<void> {
  const a = task.chatId ? chatArbeit.get(task.chatId) : null
  if (!a || !task.workspace || a.branch !== task.workspace.branch || a.projectId !== task.workspace.projectId) return
  if (pipeline.byId(task.id)?.status !== 'verworfen') return
  const offen = new Set(attention.list().filter((i) => !i.resolved && i.kind === 'ergebnis' && i.taskId).map((i) => i.taskId))
  const wartet = pipeline.all().some((t) => t.id !== task.id && t.workspace?.projectId === a.projectId && t.workspace.branch === a.branch && (AM_BRANCH.includes(t.status) || (t.status === 'freigegeben' && !t.shipped?.merged && offen.has(t.id))))
  if (wartet || lieferungen.has(task.id)) return
  chatArbeit.remove(a.chatId)
  const p = loadSettings(SETTINGS_FILE).projects.find((x) => x.id === a.projectId)
  const teile = [`Der Branch ${a.branch} bleibt lokal erhalten, BaxOS arbeitet darauf nicht weiter. Die nächste Nachricht in diesem Chat startet frisch vom Stand auf GitHub.`]
  try {
    if (p && existsSync(a.path)) {
      const st = await projects.status(a.path)
      if (st.branch === a.branch && !st.clean) teile.push(`${a.worktree ? 'Die Arbeitskopie' : 'Der Projektordner'} bleibt auf ${a.branch}, weil dort noch Änderungen offen sind.`)
      else if (!a.worktree && st.branch === a.branch) {
        const h = await projects.syncDefault(p.path, p.defaultBranch, githubToken(), { wechseln: true, nurVon: a.branch, zeitMs: 30_000 })
        teile.push(h || `Der Projektordner steht wieder auf ${p.defaultBranch}.`)
      } else if (a.worktree && st.clean) {
        await projects.removeWorktree(p.path, a.path, p.defaultBranch, true)
        teile.push('Die Arbeitskopie des Chats ist entfernt.')
      }
    }
  } catch (err) {
    teile.push(`Aufräumen ging nicht ganz: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`)
  }
  say(task.team, 'note', 'Master', teile.join(' '), task.chatId)
}

// ── ABLAGE: eigener Arbeitsordner für Content (ablage.ts) ─────────────────────

/**
 * Richtet die Ablage eines Teams ein, falls es noch keine hat, und zieht es dorthin um: aus einem GitHub-Repo (dort
 * landete seine Arbeit sonst nach „Freigeben“ in main) oder, wenn es kein Projekt hat, neu. Ein lokaler Ordner ohne
 * GitHub, den Thomas dem Team selbst zugeordnet hat, bleibt (außer ausdrücklich). Am alten Ort ändert sich nichts.
 */
async function ablageUmzug(team: TeamId, ausdruecklich = false): Promise<{ ok: boolean; text: string }> {
  const st = loadSettings(SETTINGS_FILE)
  if (st.projects.some((p) => p.ablage && p.teams.includes(team))) return { ok: true, text: '' }
  const alt = projectFor(st.projects, team)
  if (alt && !alt.repo && !ausdruecklich) return { ok: true, text: '' }
  // Läuft, hält oder wartet gerade eine Aufgabe des Teams im alten Projekt, kommt der Umzug beim nächsten Start.
  if (alt && pipeline.all().some((t) => t.team === team && t.workspace?.projectId === alt.id && AM_BRANCH.includes(t.status))) return { ok: false, text: `Das ${teamDef(team).name}-Team arbeitet gerade in ${alt.name}. Der Umzug in die Ablage geht, sobald es fertig ist.` }
  const r = await ablageEinrichten({ root: ROOT, team, alt, id: `ablage-${team}` })
  const st2 = loadSettings(SETTINGS_FILE)
  for (const p of st2.projects) p.teams = p.teams.filter((t) => t !== team)
  st2.projects = [r.projekt, ...st2.projects.filter((p) => p.id !== r.projekt.id)]
  saveSettings(SETTINGS_FILE, st2)
  // Chats des Teams, die im alten Projekt gearbeitet haben: sie bekommen die Meldung und geben ihre Branches frei
  // (ihre Arbeit geht nie nach GitHub).
  const betroffen = new Set<string>()
  if (alt) {
    for (const a of chatArbeit.all()) {
      if (a.projectId !== alt.id || chats.get(a.chatId)?.team !== team) continue
      betroffen.add(a.chatId)
      chatArbeit.remove(a.chatId)
    }
    for (const t of pipeline.all()) if (t.team === team && t.workspace?.projectId === alt.id && t.chatId && chats.get(t.chatId)) betroffen.add(t.chatId)
  }
  const text = [
    `${teamDef(team).name} arbeitet ab jetzt in seiner eigenen Ablage ${r.projekt.path}: lokal, ohne GitHub, nichts geht mehr in ein Produkt-Repo.`,
    alt ? `${alt.name} ist dem ${teamDef(team).name}-Team nicht mehr zugeordnet, dort bleibt alles, wie es ist.` : '',
    r.uebernommen.length ? `Übernommen: ${r.uebernommen.join('; ')}. Abhängigkeiten (node_modules) holt das Team beim ersten Render neu.` : alt ? `Ein Remotion-Projekt fand BaxOS in ${alt.name} nicht.` : ''
  ]
    .filter(Boolean)
    .join(' ')
  const ziele = [...betroffen].sort((a, b) => (chats.get(b)?.usedAt ?? '').localeCompare(chats.get(a)?.usedAt ?? '')).slice(0, 3)
  if (!ziele.length && chats.lastUsed(team)) ziele.push(chats.lastUsed(team)!.id)
  for (const id of ziele) sayTo(id, 'note', 'Master', text)
  return { ok: true, text }
}

/** Projekt einer laufenden oder fertigen Aufgabe, über die beim Start gemerkte ID. */
function projectOf(task: Task | null): ReturnType<typeof projectFor> {
  const id = task?.workspace?.projectId
  return (id && loadSettings(SETTINGS_FILE).projects.find((p) => p.id === id)) || null
}

const githubToken = (): string | undefined => secrets.get('GITHUB_TOKEN') ?? process.env.GITHUB_TOKEN
let updater: Updater | null = null

async function projectInfos(): Promise<ProjectInfo[]> {
  const list = loadSettings(SETTINGS_FILE).projects
  return Promise.all(
    list.map(async (p, i) => {
      const shadowed = p.teams.filter((t) => list.slice(0, i).some((q) => q.teams.includes(t)))
      if (!existsSync(p.path)) return { ...p, exists: false, branch: '', clean: false, dirty: 0, shadowed, error: 'Der Ordner fehlt.' }
      try {
        // Ein später angelegtes GitHub-Repo (origin) zeigt die Liste gleich an.
        await repoNachtragen(p)
        const st = await projects.status(p.path)
        // ORDNER WECHSELN: liegt das Projekt im eigenen Klon von BaxOS, bietet die Karte den Wechsel an.
        const baxosKlon = samePath(dirname(p.path), join(ROOT, 'projects'))
        return { ...p, exists: true, branch: st.branch, clean: st.clean, dirty: st.dirty, shadowed, ...(baxosKlon ? { baxosKlon } : {}) }
      } catch (err) {
        return { ...p, exists: true, branch: '', clean: false, dirty: 0, shadowed, error: err instanceof Error ? err.message : String(err) }
      }
    })
  )
}

function addProject(p: Awaited<ReturnType<Projects['connectFolder']>>): string {
  const st = loadSettings(SETTINGS_FILE)
  if (st.projects.some((x) => x.path === p.path)) return 'Dieses Projekt ist schon verbunden.'
  // Ein neues Projekt bekommt Coding nur, wenn Coding noch keins hat.
  p.teams = st.projects.some((x) => x.teams.includes('coding')) ? [] : ['coding']
  st.projects.push(p)
  saveSettings(SETTINGS_FILE, st)
  return ''
}

/** Bildauftrag für einen Browser-Anbieter: das Design-Team bedient den Dienst über Chrome. */
function browserImageTask(provider: 'chatgpt-browser' | 'gemini-browser', r: { prompt: string; ratio: string; count: number; refCards: string[]; category: string; blocks?: string[] }): string {
  const service = provider === 'chatgpt-browser' ? 'ChatGPT (https://chatgpt.com)' : 'Gemini (https://gemini.google.com)'
  return [
    `Bildauftrag aus dem Bereich Bilder: Erzeuge ${r.count} ${r.count === 1 ? 'Bild' : 'Bilder'} im Format ${r.ratio} mit ${service} im angemeldeten Browser über die Chrome-Erweiterung.`,
    `Prompt:\n${r.prompt}`,
    r.refCards.length ? `Referenzbilder aus dem Board: ${r.refCards.join(', ')}. Sieh sie mit board_get an und beschreibe sie im Prompt mit.` : '',
    r.blocks?.length ? `Bausteine der Marke als Vorlage: ${r.blocks.join(', ')}. Lies sie mit baustein_get, lade ihre Bilder im Browser hoch, wenn der Dienst das erlaubt, sonst beschreibe sie im Prompt.` : '',
    `Lege jedes Ergebnis mit image_import in der Kategorie ${r.category} ab und nenne die Karten-IDs. Kein Text dazu, keine weiteren Aktionen im Konto.`
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Werkzeug ask_approval: ein Master-Eintrag, die Antwort geht an den wartenden Agenten. */
/** Gespeicherte Zugangsdaten vor Umgebungsvariablen, wie bei den Verbindungen. */
const secretOr = (name: string): string | undefined => secrets.get(name) ?? process.env[name]

const LONG_DAY = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ })
/** „Samstag, 21. November 2026 (Europe/Berlin, JJJJ-MM-TT 2026-11-21)“ für Planung und Assistenz. */
function todayText(): string {
  const now = Date.now()
  return `${LONG_DAY.format(now)}, Datum ${new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now)}, Zeitzone ${TZ}`
}

function calendarChanged(): void {
  win?.webContents.send('calendar:changed')
}

/** Termine im Zeitraum: über Google, wenn angemeldet, sonst über die iCal-Adresse. */
async function calendarView(fromMs: number, toMs: number, force = false): Promise<CalendarView> {
  if (google.connected()) {
    try {
      return { events: await google.list(fromMs, toMs), source: 'google', editable: true }
    } catch (err) {
      return { events: [], source: 'google', editable: true, error: err instanceof Error ? err.message : String(err) }
    }
  }
  const url = secretOr('GCAL_ICS_URL')
  if (!url) return { events: [], source: 'none', editable: false }
  try {
    const r = await icsCache.text(url, force)
    return { events: parseIcs(r.text, { fromMs, toMs, tz: TZ }), source: 'ics', editable: false, at: new Date(r.at).toISOString(), error: r.stale ? `Letzter Stand, neu laden ging nicht: ${r.stale}` : undefined }
  } catch (err) {
    return { events: [], source: 'ics', editable: false, error: err instanceof Error ? err.message : String(err) }
  }
}

const CAL_MISSING = 'Schreiben braucht die Anmeldung mit Google unter Verbindungen, Abschnitt Google Kalender. Mit der iCal-Adresse kann BaxOS nur lesen.'

/** Eingabe eines Agenten in eine Termin-Eingabe. Fehlende Felder kommen aus `base`. */
function agentInput(p: Record<string, unknown>, base?: EventInput): EventInput {
  const str = (k: string): string | undefined => (typeof p[k] === 'string' ? (p[k] as string).trim() : undefined)
  const allDay = typeof p.ganztaegig === 'boolean' ? p.ganztaegig : (base?.allDay ?? !str('start'))
  return {
    title: str('titel') ?? base?.title ?? '',
    date: str('datum') ?? base?.date ?? '',
    endDate: str('bisDatum') ?? (str('datum') ? undefined : base?.endDate),
    start: allDay ? undefined : (str('start') ?? base?.start),
    end: allDay ? undefined : (str('ende') ?? (str('start') ? undefined : base?.end)),
    allDay,
    location: str('ort') ?? base?.location,
    description: str('beschreibung') ?? base?.description
  }
}

/**
 * Kalender-Werkzeuge der Teams. Lesen läuft direkt. Anlegen, Ändern und Löschen legt immer einen
 * Master-Eintrag mit allen Angaben an, ausgeführt wird erst nach der Freigabe, vom Main-Prozess.
 */
async function calendarTool(lane: Lane, method: string, p: Record<string, unknown>): Promise<string> {
  const team = laneTeam(lane)
  try {
    if (method === 'calendar_list') {
      const day = (v: unknown, fallback: number): number => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : fallback)
      const from = day(p.von, Date.now() - 3_600_000)
      const to = Math.max(from + 86_400_000, day(p.bis, from + 7 * 86_400_000) + 86_400_000)
      if (to - from > 370 * 86_400_000) return 'Der Zeitraum ist zu lang, höchstens ein Jahr.'
      const v = await calendarView(from - 14 * 3_600_000, to + 14 * 3_600_000)
      if (v.source === 'none') return 'Kein Kalender verbunden. Thomas muss unter Verbindungen Google Kalender einrichten.'
      if (v.error && !v.events.length) return `Kalender nicht lesbar: ${v.error}`
      const list = v.events.map((e) => {
        const i = toInput(e, TZ)
        return `- ${e.title} | ${i.date}${i.endDate ? ` bis ${i.endDate}` : ''} | ${e.allDay ? 'ganztägig' : `${i.start}–${i.end}`}${e.location ? ` | ${e.location}` : ''} | id ${e.editable ? e.id : '(nur lesbar)'}`
      })
      return `${list.length ? list.join('\n') : 'Keine Termine im Zeitraum.'}\nQuelle: ${v.source === 'google' ? 'Google (änderbar)' : 'iCal (nur lesen)'}. Zeitzone ${TZ}.`
    }
    if (!google.connected()) return CAL_MISSING
    const name = teamDef(team).name
    let title = ''
    let detail = ''
    let run: () => Promise<string>
    if (method === 'calendar_create') {
      const input = agentInput(p)
      const err = checkInput(input)
      if (err) return `Nicht angelegt: ${err}`
      title = `Termin anlegen: ${input.title}`
      detail = `Das ${name}-Team möchte diesen Termin in Google Kalender anlegen:\n${describeEvent(input)}`
      run = async () => {
        const e = await google.create(input)
        return `Angelegt: ${e.title} (id ${e.id})`
      }
    } else if (method === 'calendar_update' || method === 'calendar_delete') {
      const id = typeof p.id === 'string' ? p.id : ''
      if (!id) return 'Die id des Termins fehlt. Hol sie mit calendar_list.'
      const before = toInput(await google.get(id), TZ)
      if (method === 'calendar_update') {
        const input = agentInput(p, before)
        const err = checkInput(input)
        if (err) return `Nicht geändert: ${err}`
        title = `Termin ändern: ${before.title}`
        detail = `Das ${name}-Team möchte diesen Termin in Google Kalender ändern.\n\nBisher:\n${describeEvent(before)}\n\nNeu:\n${describeEvent(input)}`
        run = async () => `Geändert: ${(await google.update(id, input)).title}`
      } else {
        title = `Termin löschen: ${before.title}`
        detail = `Das ${name}-Team möchte diesen Termin aus Google Kalender löschen:\n${describeEvent(before)}`
        run = async () => {
          await google.remove(id)
          return `Gelöscht: ${before.title}`
        }
      }
    } else return 'Unbekanntes Kalender-Werkzeug.'
    // Anlegen und Ändern deckt die Freigabe der Anfrage, Löschen fragt immer einzeln.
    // AUTO-MODUS: Anlegen und Ändern laufen ohne Karte (eigener Kalender, Termine ohne Gäste), Löschen fragt weiter.
    const einzeln = method === 'calendar_delete'
    const autoModus = loadSettings(SETTINGS_FILE).freigabe !== 'anfrage'
    if (!einzeln && autoModus) say(team, 'note', 'Master', `Automatisch freigegeben: ${title}`, pipeline.task(lane)?.chatId)
    const approved =
      (!einzeln && (autoModus || anfragen.gilt(pipeline.task(lane)?.id))) ||
      (await new Promise<boolean>((resolve) => {
        const item = attention.add({
          team,
          taskId: pipeline.task(lane)?.id,
          ...(pipeline.task(lane)?.chatId ? { chatId: pipeline.task(lane)?.chatId } : {}),
          kind: 'freigabe',
          title: einzeln ? `Eigene Freigabe: ${title}` : title,
          detail: einzeln ? detail : `${detail}\n\n${ANFRAGE_HINWEIS}`,
          actions: einzeln
            ? [
                { id: 'approve', label: 'Freigeben', primary: true },
                { id: 'deny', label: 'Ablehnen' }
              ]
            : [
                { id: 'allow-request', label: 'Für diese Anfrage freigeben', primary: true },
                { id: 'approve', label: 'Nur dieser Schritt' },
                { id: 'deny', label: 'Ablehnen' }
              ]
        })
        approvals.set(item.id, { team: lane, answer: resolve, ...(einzeln ? {} : { anfrage: true }) })
        pipeline.pause(lane, 'Wartet auf deine Freigabe im Master.')
      }))
    if (!approved) return 'Von Thomas abgelehnt, nichts geändert.'
    const result = await run()
    calendarChanged()
    return result
  } catch (err) {
    return `Kalender-Fehler: ${err instanceof Error ? err.message : String(err)}`
  }
}

/** Anmeldung bei Google: PKCE, lokaler Rückruf, Systembrowser. Das Refresh-Token bleibt im Main-Prozess. */
async function connectGoogle(): Promise<string> {
  const clientId = secretOr('GOOGLE_CLIENT_ID')
  const clientSecret = secretOr('GOOGLE_CLIENT_SECRET')
  if (!clientId || !clientSecret) return 'Trag zuerst Client-ID und Client-Secret deines OAuth-Clients ein.'
  if (!secrets.available()) return 'Auf diesem Rechner ist keine sichere Ablage verfügbar. Die Anmeldung kann nicht gespeichert werden.'
  const p = pkce()
  const lb = await loopback(p.state)
  try {
    await shell.openExternal(authUrl(clientId, lb.redirectUri, p.challenge, p.state))
    const code = await lb.code
    const t = await exchangeCode((u, init) => net.fetch(u, init), { code, verifier: p.verifier, redirectUri: lb.redirectUri, clientId, clientSecret })
    if (!t.refreshToken) return 'Google hat keine dauerhafte Anmeldung geliefert. Entferne BaxOS unter myaccount.google.com/permissions und verbinde neu.'
    const err = secrets.set('GOOGLE_REFRESH_TOKEN', t.refreshToken)
    if (err) return err
    google.forget()
    calendarChanged()
    return ''
  } catch (err) {
    lb.close()
    return err instanceof Error ? err.message : String(err)
  }
}

/** Eigene Freigabe für eine sehr token-intensive Aufgabe. Dabei läuft kein Agent; Stopp beantwortet sie mit Nein. */
function askToken(task: Task, s: TokenStand): Promise<boolean> {
  const lane = laneOf(task)
  const zahl = (n: number): string => n.toLocaleString('de-DE')
  return new Promise<boolean>((resolve) => {
    const item = attention.add({
      team: task.team,
      taskId: task.id,
      ...(task.chatId ? { chatId: task.chatId } : {}),
      kind: 'freigabe',
      title: `Eigene Freigabe: ${SONDER_LABEL.token}`,
      detail: `„${task.text.slice(0, 120)}“\nDie Aufgabe braucht geschätzt ${zahl(Math.max(s.schaetzung, s.verbraucht))} Token oder mehr. Deine Schwelle: ${zahl(s.schwelle)}. Bisher verbraucht: ${zahl(s.verbraucht)}.`,
      actions: [
        { id: 'approve', label: 'Weiterarbeiten', primary: true },
        { id: 'deny', label: 'Aufgabe verwerfen' }
      ]
    })
    approvals.set(item.id, { team: lane, answer: resolve, token: true })
    pipeline.pause(lane, 'Wartet auf deine Freigabe im Master.')
  })
}

/** Stopp, während die Token-Freigabe offen ist: als Nein beantworten, sonst wartet die Aufgabe für immer. */
function tokenFrageSchliessen(lane: Lane): void {
  for (const [id, a] of approvals) {
    if (a.team !== lane || !a.token) continue
    approvals.delete(id)
    attention.close(id, 'abgelaufen')
    pipeline.unpause(lane)
    a.answer(false)
  }
}

function askApproval(lane: Lane, p: Record<string, unknown>, reply: (r: string) => void): void {
  const team = laneTeam(lane)
  const send = (ok: boolean): void => reply(ok ? 'Freigegeben' : 'Abgelehnt, nicht ausführen')
  const aktion = (typeof p.aktion === 'string' ? p.aktion : 'Aktion').trim().slice(0, 200) || 'Aktion'
  const inhalt = (typeof p.inhalt === 'string' ? p.inhalt : '').slice(0, 8000)
  const item = attention.add({
    team,
    taskId: pipeline.task(lane)?.id,
    ...(pipeline.task(lane)?.chatId ? { chatId: pipeline.task(lane)?.chatId } : {}),
    kind: 'freigabe',
    title: `Freigabe: ${aktion}`,
    detail: `Das ${teamDef(team).name}-Team fragt vor dieser Aktion:\n${inhalt || '(ohne Inhalt)'}`,
    actions: [
      { id: 'approve', label: 'Freigeben', primary: true },
      { id: 'deny', label: 'Ablehnen' }
    ]
  })
  approvals.set(item.id, { team: lane, answer: send })
  pipeline.pause(lane, 'Wartet auf deine Freigabe im Master.')
}

/** Werkzeug modell_import: eine .glb von der Festplatte ins Board. Nur aus dem Arbeitsordner der Aufgabe, dem Temp-Ordner oder dem BaxOS-Ordner. */
function importModel(lane: Lane, p: Record<string, unknown>): string {
  const team = laneTeam(lane)
  try {
    const raw = typeof p.pfad === 'string' ? p.pfad.trim() : ''
    if (!raw) return 'Nicht abgelegt: Es fehlt der Pfad.'
    const file = resolve(raw)
    const allowed = [pipeline.task(lane)?.workspace?.path, tmpdir(), ROOT].filter((x): x is string => !!x).map((x) => resolve(x))
    if (!allowed.some((dir) => file === dir || file.startsWith(dir + sep))) return 'Nicht abgelegt: Die Datei liegt außerhalb des Arbeitsordners, des Temp-Ordners und des BaxOS-Ordners.'
    // Lizenz von Blendkit: Bauteile nur eingebaut in Bilder und Videos, nicht als eigene 3D-Datei (auch nicht als Kopie).
    if (blendkit?.kennt(file)) return 'Nicht abgelegt: Das ist ein Bauteil von Blendkit. Die Lizenz erlaubt es nur eingebaut in Bilder und Videos, nicht als eigene 3D-Datei.'
    if (!/\.glb$/i.test(file)) return 'Nicht abgelegt: Nur .glb-Dateien. Exportiere in Blender mit bpy.ops.export_scene.gltf(filepath=…, export_format="GLB").'
    if (statSync(file).size > 150 * 1024 * 1024) return 'Nicht abgelegt: Die Datei ist größer als 150 MB.'
    const title = (typeof p.titel === 'string' && p.titel.trim()) || basename(file, '.glb')
    const card = board.addFile(basename(file), readFileSync(file), 'generiert', { title, category: isCategory(p.kategorie) ? p.kategorie : 'Content', tags: ['3d', 'generiert'], team, only: 'model' })
    if (typeof card === 'string') return `Nicht abgelegt: ${card}`
    remember(lane, card.id)
    boardChanged()
    return `In den Medien abgelegt, Thomas sieht es im Reiter 3D. Karte: ${card.id}.`
  } catch (err) {
    return `Nicht abgelegt: ${err instanceof Error ? err.message : String(err)}`
  }
}

/** Bild eines Canvas-Elements (letzte Fassung), optional nur ein Ausschnitt in Element-Pixeln. */
async function shootCanvas(el: NonNullable<ReturnType<typeof canvasHub.canvas.get>>, crop: { x: number; y: number; w: number; h: number } | null): Promise<Buffer> {
  const v = el.versions[el.versions.length - 1]
  const sys = canvasHub.systems.get(el.systemId ?? canvasHub.canvas.page(el.pageId)?.systemId)
  let png = await shootElement({ resDir: join(app.getAppPath(), 'resources', 'video'), html: v.html, css: v.css, vars: tokenCss(sys?.tokens ?? []), w: v.w, h: v.h })
  if (crop) {
    const im = nativeImage.createFromBuffer(png)
    const f = im.getSize().width / v.w
    const x = Math.round(Math.min(crop.x, v.w - 10) * f)
    const y = Math.round(Math.min(crop.y, v.h - 10) * f)
    const cut = im.crop({ x, y, width: Math.max(10, Math.min(Math.round(crop.w * f), im.getSize().width - x)), height: Math.max(10, Math.min(Math.round(crop.h * f), im.getSize().height - y)) })
    png = cut.toPNG()
  }
  return png
}

/**
 * Werkzeug canvas_als_bild: Canvas-Elemente (einzeln oder eine ganze Seite) als Bild-Karten ins Board, damit
 * Videos echte Screens aus dem Design-File zeigen. Höchstens 12 je Aufruf.
 */
async function canvasAsCards(lane: Lane, p: Record<string, unknown>): Promise<string> {
  const team = laneTeam(lane)
  const ids = (Array.isArray(p.ids) ? p.ids : typeof p.id === 'string' ? [p.id] : []).filter((x): x is string => typeof x === 'string').slice(0, 12)
  const page = typeof p.seite === 'string' ? p.seite : ''
  const els = page ? canvasHub.canvas.list(page).slice(0, 12) : ids.map((id) => canvasHub.canvas.get(id)).filter((e): e is NonNullable<typeof e> => !!e)
  if (!els.length) return 'Keine passenden Canvas-Elemente. Liste sie mit canvas_list und gib IDs (ids) oder eine Seite (seite) an.'
  const out: string[] = []
  // Ausschnitt (in Pixeln des Elements): nur bei genau einem Element, etwa ein Screen aus einer Übersicht.
  const a = p.ausschnitt as Record<string, unknown> | undefined
  const crop = a && els.length === 1 ? { x: Number(a.x), y: Number(a.y), w: Number(a.w), h: Number(a.h) } : null
  if (crop && ![crop.x, crop.y, crop.w, crop.h].every((n) => Number.isFinite(n) && n >= 0)) return 'ausschnitt braucht x, y, w und h in Pixeln des Elements (Größe siehe canvas_list).'
  for (const el of els) {
    const v = el.versions[el.versions.length - 1]
    if (!v) continue
    const png = await shootCanvas(el, crop)
    const r = board.addFile(`${el.name || 'screen'}${crop ? '-ausschnitt' : ''}.png`, png, 'generiert', { title: `${el.name || 'Screen aus dem Canvas'}${crop ? ` (Ausschnitt ${Math.round(crop.x)},${Math.round(crop.y)})` : ''}`, origin: 'canvas', only: 'image', team, category: isCategory(p.kategorie) ? p.kategorie : 'Content', tags: ['canvas', 'screen'] })
    if (typeof r === 'string') out.push(`${el.name}: ${r}`)
    else {
      remember(lane, r.id)
      out.push(`${r.id} (${el.name}, Element ${v.w}×${v.h} px${crop ? `, Ausschnitt ${Math.round(crop.w)}×${Math.round(crop.h)}` : ''})`)
    }
  }
  boardChanged()
  return `Als Bild-Karten im Board: ${out.join(', ')}. Zeigt ein Element mehrere Screens nebeneinander, sieh dir die Karte an (Read) und hol den einzelnen Screen mit ausschnitt {x, y, w, h} in Element-Pixeln. Für Videos in screen- oder bild-Szenen einsetzen.`
}

/** Werkzeug figma_holen: Frames aus einem Figma-Link als Bild-Karten ins Board. Das Token bleibt im Hauptprozess. */
async function figmaForAgent(lane: Lane, p: Record<string, unknown>): Promise<string> {
  const team = laneTeam(lane)
  const url = typeof p.link === 'string' ? p.link.trim() : ''
  const fig = parseFigmaUrl(url)
  if (!fig) return 'Das ist kein Figma-Link. Nötig ist ein Link auf eine Datei oder einen Frame (figma.com/design/…).'
  const token = secretOr('FIGMA_TOKEN')
  if (!token) return 'Für Figma fehlt das Token. Sag Thomas: unter Verbindungen, Figma, das Token eintragen.'
  const imgs = await exportFigma(fig, token, { apiFetch: (u, init) => net.fetch(String(u), init as RequestInit), fetchFn: (u, init) => net.fetch(u, init) })
  if (typeof imgs === 'string') return imgs
  const ids: string[] = []
  for (const im of imgs) {
    // MEDIEN: vom Agenten geholt, also Medium (vorher landete es als „Link“ im Eingang des Referenz-Boards).
    const r = board.addFile(`${im.name}.png`, im.data, 'agent', { title: im.name, url, origin: 'figma', only: 'image', team, category: isCategory(p.kategorie) ? p.kategorie : 'Content', tags: ['figma'] })
    if (typeof r !== 'string') {
      ids.push(`${r.id} (${im.name})`)
      remember(lane, r.id)
    }
  }
  boardChanged()
  return ids.length ? `In den Medien abgelegt: ${ids.join(', ')}.` : 'Figma lieferte keine Bilder.'
}

/** Zwischenspeicher der Figma-Bibliotheken (Verzeichnis der Bauteile je Datei). */
const FIGMA_DIR = join(ROOT, 'figma')
const figmaLibs = (): { name: string; key: string }[] => loadSettings(SETTINGS_FILE).figmaBibliotheken ?? []

/** Werkzeug figma_elemente: Bauteile einer Figma-Bibliothek suchen (oder Überblick ohne suche). Das Token bleibt im Hauptprozess. */
async function figmaElementeForAgent(p: Record<string, unknown>): Promise<string> {
  const token = secretOr('FIGMA_TOKEN')
  if (!token) return 'Für Figma fehlt das Token. Sag Thomas: unter Verbindungen, Figma, das Token eintragen.'
  const lib = waehleBibliothek(figmaLibs(), p.bibliothek)
  if (typeof lib === 'string') return lib
  const idx = await ladeIndex(lib.key, token, { dir: FIGMA_DIR, apiFetch: (u, init) => net.fetch(String(u), init as RequestInit) })
  if (typeof idx === 'string') return idx
  const max = typeof p.max === 'number' && Number.isFinite(p.max) ? p.max : 25
  return elementeText(idx, typeof p.suche === 'string' ? p.suche : '', max)
}

/**
 * Werkzeug figma_element_holen: Bauteile 1:1 als PNG (Medien) oder PNG/SVG in einen Ordner des Remotion-Projekts.
 * Namen und Größen kommen aus dem Verzeichnis der Bibliothek, falls vorhanden.
 */
async function figmaElementHolenForAgent(lane: Lane, p: Record<string, unknown>): Promise<string> {
  const token = secretOr('FIGMA_TOKEN')
  if (!token) return 'Für Figma fehlt das Token. Sag Thomas: unter Verbindungen, Figma, das Token eintragen.'
  const lib = waehleBibliothek(figmaLibs(), p.bibliothek)
  if (typeof lib === 'string') return lib
  const ids = Array.isArray(p.ids) ? p.ids.filter((x): x is string => typeof x === 'string').slice(0, 8) : []
  if (!ids.length) return 'ids fehlt: die IDs der Bauteile aus figma_elemente (höchstens 8).'
  const format = p.format === 'svg' ? 'svg' : 'png'
  const ordner = typeof p.ordner === 'string' && p.ordner.trim() ? p.ordner.trim() : undefined
  if (format === 'svg' && !ordner) return 'SVG geht nur in einen Ordner des Projekts (ordner). In die Medien kommen PNG.'
  const name = typeof p.name === 'string' && /^[a-z0-9-]{1,50}$/i.test(p.name.trim()) ? p.name.trim().toLowerCase() : undefined
  if (p.name !== undefined && !name) return 'name darf nur Buchstaben, Ziffern und Bindestriche enthalten (höchstens 50 Zeichen), ohne Endung.'
  const groesse = typeof p.groesse === 'number' ? p.groesse : 3
  const dateien = await exportiereElemente(lib.key, ids, token, { format, groesse }, { apiFetch: (u, init) => net.fetch(String(u), init as RequestInit), fetchFn: (u, init) => net.fetch(u, init) })
  if (typeof dateien === 'string') return dateien
  const idx = liesIndex(FIGMA_DIR, lib.key)
  const info = (id: string): FigmaElement => idx?.elemente.find((e) => e.id === id) ?? { id, name: `figma-${id.replace(':', '-')}` }
  const titel = (e: FigmaElement): string => (e.set ? `${e.set} / ${e.name}` : e.name)
  const zeilen: string[] = []
  const fehlt = ids.map((i) => i.trim().replace('-', ':')).filter((i) => !dateien.some((d) => d.id === i))
  const team = laneTeam(lane)
  const vergeben = new Set<string>()
  // Gleiche Namen in einem Aufruf (etwa zwei Varianten ohne Unterschied im Namen) bekommen -2, -3 …
  const eindeutig = (b: string): string => {
    let n = b
    for (let i = 2; vergeben.has(n); i++) n = `${b.slice(0, 56)}-${i}`
    vergeben.add(n)
    return n
  }
  for (const d of dateien) {
    const e = info(d.id)
    const groesseText = e.w && e.h ? `, ${e.w}×${e.h} pt` : ''
    const link = `https://www.figma.com/design/${lib.key}?node-id=${d.id.replace(':', '-')}`
    const basis = eindeutig(name && dateien.length === 1 ? name : dateiName(e))
    if (ordner) {
      const rel = inProjektAblegen(pipeline.task(lane)?.workspace?.path, ordner, `${basis}.${d.ext}`, d.data, { ersetzen: !!name })
      if (typeof rel !== 'string') {
        zeilen.push(`${d.id}: nicht abgelegt. ${rel.fehler}`)
        continue
      }
      zeilen.push(`${d.id} (${titel(e)}${groesseText}): ${rel}. In Remotion: ${remotionAufruf(rel)}`)
    } else {
      const r = board.addFile(`${basis}.png`, d.data, 'agent', { title: titel(e), url: link, origin: 'figma', only: 'image', team, category: 'Content', tags: ['figma', 'figma-element'] })
      if (typeof r === 'string') {
        zeilen.push(`${d.id}: ${r}`)
        continue
      }
      remember(lane, r.id)
      zeilen.push(`${d.id} (${titel(e)}${groesseText}): Karte ${r.id}`)
    }
  }
  if (!ordner) boardChanged()
  return [
    `Aus Figma „${lib.name}“ geholt, 1:1 ${format === 'svg' ? 'als SVG' : `als PNG in ${Math.min(4, Math.max(1, Math.round(groesse)))}-facher Größe`}:`,
    ...zeilen,
    fehlt.length ? `Ohne Bild: ${fehlt.join(', ')}.` : '',
    'Unverändert verwenden: nicht nachzeichnen, nicht umfärben, nicht verzerren; nur gleichmäßig skalieren. Eigener Text (etwa in einer Mitteilung) kommt als Ebene darüber.'
  ]
    .filter(Boolean)
    .join('\n')
}

/** Werkzeug image_import: Bild von einer https-Adresse laden und als Karte ablegen. */
/**
 * KI-CLIPS: Video aus ChatGPT/Sora (oder einem anderen Dienst) ins Board, als Clip-Szene nutzbar.
 * Entweder https-Adresse oder Datei aus Arbeitsordner, Temp, BaxOS-Ordner oder Downloads (Browser-Download).
 */
async function importClip(lane: Lane, p: Record<string, unknown>): Promise<string> {
  const team = laneTeam(lane)
  try {
    const title = (typeof p.titel === 'string' && p.titel.trim().slice(0, 120)) || 'KI-Clip'
    const opts = { title, category: isCategory(p.kategorie) ? p.kategorie : 'Content', tags: ['ki-clip', 'generiert'], team, only: 'video' as const }
    let card: Card | string
    if (typeof p.url === 'string' && p.url.trim()) {
      const { data, ext } = await fetchVideo(p.url.trim())
      card = board.addFile(`clip.${ext}`, data, 'generiert', { ...opts, note: `Quelle: ${p.url.slice(0, 500)}` })
    } else {
      const raw = typeof p.pfad === 'string' ? p.pfad.trim() : ''
      if (!raw) return 'Nicht abgelegt: url oder pfad fehlt.'
      const file = resolve(raw)
      // Echte Pfade vergleichen (Verknüpfungen aufgelöst), unter Windows ohne Groß/Klein.
      const real = (x: string): string => {
        const r = realpathSync(x)
        return process.platform === 'win32' ? r.toLowerCase() : r
      }
      const allowed = [pipeline.task(lane)?.workspace?.path, tmpdir(), ROOT, app.getPath('downloads')].filter((x): x is string => !!x && existsSync(x)).map(real)
      if (!existsSync(file)) return 'Nicht abgelegt: Die Datei gibt es nicht.'
      const rf = real(file)
      if (!allowed.some((dir) => rf.startsWith(dir + sep))) return 'Nicht abgelegt: Die Datei liegt außerhalb von Arbeitsordner, Temp, BaxOS-Ordner und Downloads.'
      if (!/\.(mp4|webm|mov)$/i.test(file)) return 'Nicht abgelegt: Nur MP4, WebM oder MOV.'
      card = await board.addFilePath(file, basename(file), 'generiert', opts)
    }
    if (typeof card === 'string') return `Nicht abgelegt: ${card}`
    remember(lane, card.id)
    boardChanged()
    return `Clip in den Medien abgelegt. Karte: ${card.id}. Im Drehbuch: {"typ": "clip", "karte": "${card.id}", …} oder als Hintergrund einer freien Szene.`
  } catch (err) {
    return `Nicht importiert: ${err instanceof Error ? err.message : String(err)}`
  }
}

async function importImage(lane: Lane, p: Record<string, unknown>): Promise<string> {
  const team = laneTeam(lane)
  try {
    const { data, ext } = await fetchImage(typeof p.url === 'string' ? p.url : '')
    const title = (typeof p.titel === 'string' && p.titel.trim()) || 'Importiertes Bild'
    const card = board.addImage(`import.${ext}`, data, 'generiert', { title, note: `Quelle: ${String(p.url).slice(0, 500)}`, category: isCategory(p.kategorie) ? p.kategorie : 'Content', tags: ['generiert', 'import'], team })
    if (!card) return 'Das Bild ließ sich nicht ablegen.'
    remember(lane, card.id)
    boardChanged()
    return `In den Medien abgelegt. Karte: ${card.id}.`
  } catch (err) {
    return `Nicht importiert: ${err instanceof Error ? err.message : String(err)}`
  }
}

/** Bildgenerierung im Auftrag eines Teams. Die Antwort geht als kurzer Text an den Agenten zurück. */
async function agentImages(lane: Lane, p: Record<string, unknown>): Promise<string> {
  const team = laneTeam(lane)
  const st = loadSettings(SETTINGS_FILE)
  if (!st.images.agentsMayGenerate) return 'Bildgenerierung durch Teams ist in den Einstellungen abgeschaltet.'
  if (st.images.provider === 'chatgpt-browser' || st.images.provider === 'gemini-browser') {
    const label = IMAGE_PROVIDERS[st.images.provider]
    const id = st.images.provider === 'chatgpt-browser' ? 'chatgpt' : 'gemini'
    return accountsFor(st, team).some((a) => a.id === id)
      ? `Eingestellt ist ${label}. Erzeuge die Bilder selbst im Browser über die Chrome-Erweiterung und lege sie mit image_import in den Medien ab.${Array.isArray(p.bausteine) && p.bausteine.length ? ' Dieser Weg nimmt Bausteine nicht als Referenzbilder an: lies sie mit baustein_get und lade ihre Bilder im Browser selbst hoch oder beschreibe sie im Prompt.' : ''}`
      : `Eingestellt ist ${label}, das Konto ist für dein Team aber nicht verbunden. Sag Thomas, dass er unter Verbindungen das Konto und Chrome für dein Team anschalten muss.`
  }
  // Bausteine als Vorlage: nur die, die das Team sehen darf.
  const usedBlocks = (Array.isArray(p.bausteine) ? p.bausteine : []).flatMap((id) => {
    const b = typeof id === 'string' ? board.block(id) : null
    return b && !b.draft && (b.teams === 'alle' || b.teams.includes(team)) ? [b] : []
  })
  if (Array.isArray(p.bausteine) && p.bausteine.length && !usedBlocks.length) return 'Nicht gestartet: Baustein nicht gefunden. Die Kennungen liefert baustein_get ohne id.'
  noteBlocksUsed(pipeline.task(lane), usedBlocks)
  try {
    const job = await images.generate(
      {
        prompt: typeof p.prompt === 'string' ? p.prompt : '',
        ratio: (typeof p.format === 'string' && p.format in RATIOS ? p.format : '1:1') as Ratio,
        count: typeof p.anzahl === 'number' ? p.anzahl : 1,
        refCards: Array.isArray(p.referenzKarten) ? p.referenzKarten.filter((x): x is string => typeof x === 'string').slice(0, 4) : [],
        category: isCategory(p.kategorie) ? p.kategorie : 'Content',
        team,
        blocks: usedBlocks.map((b) => b.id)
      },
      team
    )
    for (const c of job.cards) remember(lane, c.id)
    boardChanged()
    if (job.status === 'fehler') return `Fehlgeschlagen: ${job.error}`
    return `${job.cards.length} Bild(er) erzeugt und in den Medien abgelegt. Karten: ${job.cards.map((c) => c.id).join(', ')}.${job.error ? ` ${job.error}` : ''}`
  } catch (err) {
    return `Nicht gestartet: ${err instanceof Error ? err.message : String(err)}`
  }
}

// ── Cloud-Eingang (src/main/cloudIpc.ts) ──
let cloud: CloudHandle | null = null

function boardChanged(openedCardId?: string): void {
  win?.webContents.send('board:changed', openedCardId)
  cloud?.boardChanged() // Cloud-Eingang: Board-Auszug gedrosselt hochladen
}

let systemQueue: Promise<void> = Promise.resolve()

/** Lässt Haiku eine neue Karte einordnen. Läuft nacheinander im Hintergrund, ein Fehler lässt die Karte bei „Zu prüfen“. */
function categorize(card: Card): void {
  systemQueue = systemQueue.then(async () => {
    try {
      const facts = [`Titel: ${card.title}`, `Art: ${card.kind}`, card.url && `Link: ${card.url}`, card.text && `Text: ${card.text.slice(0, 1200)}`].filter(Boolean).join('\n')
      const r = await runStep('system', { role: 'categorizer', model: loadSettings(SETTINGS_FILE).models.analyzer, system: CATEGORIZER_SYSTEM, prompt: facts, tools: false, stream: false })
      const j = extractJson<Record<string, unknown>>(r.text)
      // Hat Thomas die Karte inzwischen selbst eingeordnet oder entfernt, gilt seine Entscheidung.
      if (!j || !isCategory(j.kategorie) || !board.card(card.id)?.review) return
      board.update(card.id, { category: j.kategorie, tags: Array.isArray(j.tags) ? (j.tags as string[]).slice(0, 4) : [], review: j.sicher !== true })
      boardChanged()
    } catch {
      // bleibt bei „Zu prüfen“
    }
  })
}

function libraryChanged(): void {
  win?.webContents.send('library:changed')
}

/**
 * Nach einer Freigabe: Skill anlegen oder verbessern und passende Vorschläge für andere Teams erzeugen.
 * Ohne Rückfrage nur, wenn die Aufgabe freigegeben wurde und nachweislich keinen Webinhalt gelesen hat (autoApplySkill).
 * Sonst entsteht ein Vorschlag unter „Skills und Lernen“, den du übernimmst oder verwirfst.
 */
/** Hat Thomas in der Aufgabe ausdrücklich um einen Skill oder ein festes Vorgehen gebeten? Fragen nie. */
export function wantsSkill(task: Pick<Task, 'text' | 'plan'>): boolean {
  if (task.plan?.art === 'frage') return false
  return /\bskills?\b|anleitung|vorgehen (merken|speichern)|merk dir|immer so (machen|vorgehen)|als standard/i.test(task.text)
}

function learn(team: TeamId, task: Task, j: Record<string, unknown>, noteId: string | null): void {
  const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null)
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
  // Hat die Aufgabe Webinhalte gelesen, wird aus dem Gelernten nur ein Vorschlag, nie von selbst ein Skill.
  const auto = autoApplySkill({ approvedTask: task.status === 'freigegeben', webContent: task.webContent === true })
  const why = `Aus der Aufgabe „${task.text.replace(/\s+/g, ' ').slice(0, 80)}“.`
  let changed: { slug: string; name: string } | null = null
  let proposed = false
  // Neue Skills nur, wenn Thomas ausdrücklich darum gebeten hat. Sonst entstand nach fast jeder Aufgabe ein Skill
  // oder Vorschlag und die Liste lief über (Thomas, 23.11.2026). Bestehende Skills dürfen weiter verbessert werden.
  const fresh = wantsSkill(task) ? obj(j.skill) : null
  if (fresh && str(fresh.name) && str(fresh.anleitung)) {
    if (!auto) {
      const exists = skills.list(team).find((s) => s.slug === slugify(str(fresh.name)))
      library.proposeSkill({ kind: exists ? 'skill-update' : 'skill-neu', team, title: exists ? `Skill „${exists.name}“ ändern` : `Neuer Skill „${str(fresh.name).slice(0, 60)}“`, why, payload: { name: str(fresh.name).slice(0, 60), slug: slugify(str(fresh.name)), description: str(fresh.beschreibung).slice(0, 200), body: str(fresh.anleitung), base: exists?.version } })
      proposed = true
    } else {
      const s = skills.create(team, str(fresh.name), str(fresh.beschreibung), str(fresh.anleitung))
      if (s) {
        changed = s
        say(team, 'note', 'Master', `Skill „${s.name}“ gespeichert.`, task.chatId)
      }
    }
  }
  const upd = obj(j.skillUpdate)
  if (upd && str(upd.name) && str(upd.anleitung)) {
    const cur = skills.list(team).find((s) => s.slug === slugify(str(upd.name)))
    if (cur && !auto) {
      if (skills.body(team, cur.slug) !== str(upd.anleitung)) {
        library.proposeSkill({ kind: 'skill-update', team, title: `Skill „${cur.name}“ ändern`, why: str(upd.grund) || why, payload: { name: cur.name, slug: cur.slug, description: cur.description, body: str(upd.anleitung), base: cur.version } })
        proposed = true
      }
    } else if (cur) {
      const s = skills.improve(team, cur.slug, str(upd.anleitung), str(upd.grund))
      if (s) {
        changed = s
        say(team, 'note', 'Master', `Skill „${s.name}“ verbessert.`, task.chatId)
      }
    }
  }
  if (proposed) say(team, 'note', 'Master', 'Vorschlag für die Skills des Teams liegt unter „Skills und Lernen“. Er gilt erst, wenn du ihn übernimmst.', task.chatId)
  // MERKSÄTZE: aus den Wünschen von Thomas. Hat die Aufgabe Webinhalte gelesen (auch Videos), könnte ein Merksatz von
  // dort stammen: dann nur als Vorschlag, den Thomas mit einem Klick übernimmt. Sonst gilt er sofort.
  const quelle = task.text.replace(/\s+/g, ' ').slice(0, 120)
  const gemerkt: string[] = []
  const vorgeschlagen: string[] = []
  // „So arbeiten wir“ galt bisher nur im eigenen Chat. Was Thomas dort als Regel nennt, gilt jetzt im ganzen Team.
  const chatTeil = obj(j.chat)
  const arbeitsweise = Array.isArray(chatTeil?.arbeitsweise) ? chatTeil.arbeitsweise.map((x) => ({ stichwort: IMMER, regel: x })) : []
  for (const m of [...merksaetzeLesen(j.merksaetze), ...merksaetzeLesen(arbeitsweise)]) {
    if (task.webContent === true) {
      const neu = library.suggest({ kind: 'merksatz', title: `Merksatz „${m.stichwort}“`, fromTeam: 'lernen', toTeam: team, why: m.regel, ref: `merksatz/${slugify(m.stichwort)}/${slugify(m.regel).slice(0, 60)}`, payload: { description: m.stichwort, body: m.regel, ...(m.ersetzt ? { slug: m.ersetzt } : {}) } })
      if (neu) vorgeschlagen.push(`${m.stichwort} → ${m.regel}`)
      proposed = true
    } else {
      const neu = merksaetze.merken(team, m, quelle)
      if (neu) gemerkt.push(`${neu.stichwort} → ${neu.regel}`)
    }
  }
  if (gemerkt.length) say(team, 'note', 'Master', `Gemerkt für das nächste Mal: ${gemerkt.join(' · ')} (änderbar unter „Skills und Lernen“, Merksätze).`, task.chatId)
  // Video-Aufgaben lernen immer nur auf Vorschlag. Ohne diese Zeile sah Thomas nicht, dass eine Regel auf ihn wartet.
  if (vorgeschlagen.length) say(team, 'note', 'Master', `Aus deinen Wünschen gelernt, gilt aber erst, wenn du es unter „Skills und Lernen“ übernimmst: ${vorgeschlagen.join(' · ')}`, task.chatId)
  if (proposed) libraryChanged()
  for (const t of Array.isArray(j.fuerTeams) ? j.fuerTeams : []) {
    const o = obj(t)
    if (!o || !isTeam(o.team) || o.team === team) continue
    // Skills: gefragt wird nur, wenn der Skill auch ohne Modell messbar zum Team passt (askAfterSkillChange unten).
    if (!changed && noteId) library.suggest({ kind: 'notiz', title: `Notiz „${vault.read(noteId)?.title ?? noteId}“`, fromTeam: team, toTeam: o.team, why: str(o.grund), ref: noteId })
  }
  if (changed) {
    const info = skills.list(team).find((x) => x.slug === changed.slug)
    const named = (Array.isArray(j.fuerTeams) ? j.fuerTeams : []).map((t) => obj(t)?.team).filter((t): t is TeamId => isTeam(t))
    if (info) askAfterSkillChange(cross(), info, named)
  }
  vault.reload()
  libraryChanged()
}

/** Beim Speichern eines Workflows: Haiku ersetzt einmalige Angaben durch Platzhalter. Scheitert das, bleibt der Auftrag unverändert. */
function generalizeWorkflow(id: string, auftrag: string, kriterien: string[]): void {
  systemQueue = systemQueue.then(async () => {
    try {
      const r = await runStep('system', { role: 'categorizer', model: loadSettings(SETTINGS_FILE).models.analyzer, system: GENERALIZE_SYSTEM, prompt: `Auftrag:\n${auftrag.slice(0, 4000)}\n\nKriterien:\n${kriterien.map((k) => `- ${k}`).join('\n')}`, tools: false, stream: false })
      const g = parseGeneralized(r.text, { auftrag, kriterien })
      if (g && library.generalizeWorkflow(id, g)) libraryChanged()
    } catch {
      // bleibt unverändert gespeichert
    }
  })
}

/**
 * Ausgang einer beendeten Aufgabe: Erfolgsquote der benutzten Skills und des Workflows.
 * Für PipelineDeps.outcome (Verdrahtung beim Zusammenführen). Meldet einmal, wenn eine neue Skill-Version deutlich schlechter abschneidet.
 */
export function recordOutcome(o: { team: TeamId; taskId: string; skills: string[]; workflowId?: string; passed: boolean; attempts: number; webContent: boolean }): void {
  for (const s of skills.recordSkillOutcome(o.team, o.skills, o.passed)) {
    const r = s.regression!
    say(o.team, 'note', 'Master', `Skill „${s.name}“ besteht seit der letzten Änderung seltener: ${r.current.passed} von ${r.current.runs} Aufgaben statt ${r.before.passed} von ${r.before.runs}. Unter „Skills und Lernen“ kannst du die vorherige Version zurückholen.`, pipeline.byId(o.taskId)?.chatId)
  }
  if (o.workflowId) library.recordWorkflowOutcome(o.workflowId, o.passed)
  libraryChanged()
}

const COMPACT_FILE = join(ROOT, 'compact.json')
const localDay = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Gedächtnis verdichten: je Team höchstens einmal am Tag und nie, während das Team arbeitet. */
function compactMemory(): void {
  systemQueue = systemQueue.then(async () => {
    const today = localDay()
    const state = readJson<CompactState>(COMPACT_FILE, {}, { valid: (v): v is CompactState => isObject(v) })
    for (const t of TEAMS) {
      if (!compactDue(state, t.id, today) || teamBusy(t.id)) continue
      const r = await compactTeam({
        vault,
        team: t.id,
        today,
        isBusy: () => teamBusy(t.id),
        summarize: async (system, prompt) => (await runStep('system', { role: 'categorizer', model: loadSettings(SETTINGS_FILE).models.analyzer, system, prompt, tools: false, stream: false })).text
      }).catch((err: unknown) => ({ status: 'fehler' as const, message: err instanceof Error ? err.message : String(err) }))
      if (r.status === 'beschaeftigt') continue
      state[t.id] = today
      writeJson(COMPACT_FILE, state)
      if (r.status === 'ok' && r.archived.length) {
        win?.webContents.send('vault:changed')
        say(t.id, 'note', 'Master', `Gedächtnis aufgeräumt: ${r.archived.length} ältere Sitzungsnotizen stecken jetzt in ${r.facts.length} Faktennotizen. Die Originale liegen im Archiv des Teams.`)
      }
    }
  })
}

function learnStatus(text: string): void {
  win?.webContents.send('learn:status', text)
}

/** Wertet Lernmaterial abschnittsweise mit Haiku aus: eine Notiz fürs Gedächtnis, bei einem Vorgehen ein Skill-Vorschlag. */
function learnFromText(target: TeamId | 'shared', title: string, text: string, source: string): string {
  const clean = text.replace(/^\d+\s*$|^\d\d:\d\d[:\d.,]*\s*-->.*$|^WEBVTT.*$/gm, '').replace(/\n{2,}/g, '\n').trim()
  if (clean.length < 200) return 'Der Text ist zu kurz, um daraus zu lernen.'
  const SIZE = 7000
  const MAX = 10
  const chunks: string[] = []
  for (let i = 0; i < clean.length && chunks.length < MAX; i += SIZE) chunks.push(clean.slice(i, i + SIZE))
  const cut = clean.length > SIZE * MAX
  systemQueue = systemQueue.then(async () => {
    const points: string[] = []
    const steps: string[] = []
    try {
      for (const [i, chunk] of chunks.entries()) {
        learnStatus(`„${title}“: Abschnitt ${i + 1} von ${chunks.length} wird ausgewertet …`)
        const r = await runStep('system', { role: 'categorizer', model: loadSettings(SETTINGS_FILE).models.analyzer, system: LEARN_SYSTEM, prompt: `Titel: ${title}\n\nAbschnitt ${i + 1} von ${chunks.length}:\n${chunk}`, tools: false, stream: false })
        const j = extractJson<Record<string, unknown>>(r.text)
        const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])
        points.push(...list(j?.punkte).slice(0, 6))
        steps.push(...list(j?.schritte))
      }
      if (!points.length) return learnStatus(`„${title}“: Es ließ sich nichts Verwertbares entnehmen.`)
      const day = new Date().toISOString().slice(0, 10)
      const folder = target === 'shared' ? 'shared' : `teams/${target}`
      const body = [`---\ntype: learning\nteam: ${target}\ntags: [lernen]\nupdated: ${day}\n---`, `# ${title}`, `Quelle: ${source}`, points.map((p) => `- ${p}`).join('\n'), cut ? 'Hinweis: Das Material war länger, ausgewertet wurde nur der Anfang.' : ''].filter(Boolean).join('\n\n')
      vault.write(folder, `lernen-${title}`, body + '\n')
      if (steps.length >= 3) {
        const teams = target === 'shared' ? TEAMS.map((t) => t.id) : [target]
        for (const t of teams) {
          library.suggest({ kind: 'skill-neu', title: `Neuer Skill aus „${title}“`, fromTeam: 'lernen', toTeam: t, why: `Das Material beschreibt ein Vorgehen in ${steps.length} Schritten.`, ref: `lernen/${slugify(title)}`, payload: { description: `Vorgehen aus „${title}“`, body: steps.slice(0, 20).map((x, i) => `${i + 1}. ${x}`).join('\n') } })
        }
      }
      libraryChanged()
      learnStatus(`„${title}“: Notiz mit ${points.length} Punkten gespeichert${steps.length >= 3 ? ', dazu ein Skill-Vorschlag' : ''}${cut ? '. Nur der Anfang wurde ausgewertet' : ''}.`)
    } catch (err) {
      learnStatus(`„${title}“: Auswertung fehlgeschlagen. ${err instanceof Error ? err.message : ''}`)
    }
  })
  return `Auswertung gestartet (${chunks.length} Abschnitt${chunks.length === 1 ? '' : 'e'}).`
}

/** Erstellt ein Transkript mit dem lokalen Whisper-Programm, falls es installiert ist. */
function transcribe(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const out = mkdtempSync(join(tmpdir(), 'baxos-whisper-'))
    execFile('whisper', [file, '--output_format', 'txt', '--output_dir', out], { timeout: 60 * 60 * 1000 }, (err) => {
      if (err) return reject(new Error((err as NodeJS.ErrnoException).code === 'ENOENT' ? 'Für Videos und Audio braucht BaxOS das Programm „whisper“ auf diesem Rechner. Alternativ das Transkript als Text einfügen.' : `Whisper meldet einen Fehler: ${err.message.slice(0, 200)}`))
      const txt = readdirSync(out).find((f) => f.endsWith('.txt'))
      if (!txt) return reject(new Error('Whisper hat kein Transkript geliefert.'))
      resolve(readFileSync(join(out, txt), 'utf8'))
    })
  })
}

/** Ordner der Datei-Anhänge aus dem Chat. Agents lesen board.assets schon, darum liegt er dort. */
const attachmentRoot = (): string => join(board.assets, 'anhaenge')

/**
 * Auftrag an ein Team in einem Chat. Ohne chatId: der zuletzt benutzte Chat des Teams.
 * origin: du = neue Nachricht, queue = aus der Warteschlange, move = nach „Anderes Team“ (die Nachricht steht schon im Chat).
 */
async function send(team: TeamId, text: string, preset?: Parameters<Pipeline['start']>[2], options: SendOptions = {}, origin: 'du' | 'queue' | 'move' | 'auftrag' = 'du', chatId?: string): Promise<void> {
  const chatIdResolved = chats.resolve(team, chatId).id
  // AUFTRAG: Nachrichten anderer Teams stehen als Notiz mit Absender im Chat, nicht als Nachricht von Thomas.
  const absender = options.auftragVon?.team ?? options.uebergabe?.team
  const fromTeam = absender ? `${teamDef(absender).name}-Team` : ''
  const sayIncoming = (body: string): void => void (origin === 'auftrag' ? say(team, 'note', fromTeam || 'Auftrag', body, chatIdResolved) : say(team, 'user', '', body, chatIdResolved))
  // AUFTRAG: Wartet niemand mehr auf diesen Auftrag (Auftraggeber fertig oder verworfen, Zeit abgelaufen), startet er nicht.
  if (options.auftragVon && !auftragWartet(options.auftragVon)) {
    say(team, 'note', 'Master', `Auftrag ${options.auftragVon.nr} entfällt: das ${teamDef(options.auftragVon.team).name}-Team wartet nicht mehr darauf.`, chatIdResolved)
    return
  }
  // Angehängte Karten und Dateien sichtbar an der eigenen Nachricht.
  const attachedCards = (options.cards ?? []).map((id) => board.card(id)).filter((c): c is Card => !!c)
  const shown = [
    text,
    attachedCards.length ? `Referenz-Karten im Board: ${attachedCards.map((c) => `${c.id} (${(c.title || 'ohne Titel').replace(/[(),]/g, ' ').trim()})`).join(', ')}` : '',
    attachmentSection(options.files ?? [])
  ]
    .filter(Boolean)
    .join('\n\n')
  // AUFTRAG: Wartet die letzte Aufgabe dieses Chats auf ein anderes Team, reiht sich die Nachricht dahinter ein.
  if (chatWaits(chatIdResolved)) {
    // Workflows reihen sich nicht ein: sie starten nur auf Knopfdruck.
    if (preset) {
      say(team, 'note', 'Master', 'Der Chat wartet gerade auf das Ergebnis eines anderen Teams. Starte den Workflow danach oder in einem neuen Chat.', chatIdResolved)
      return
    }
    if (origin !== 'move' && origin !== 'queue') sayIncoming(shown)
    queue.add(team, text, options, chatIdResolved)
    if (origin !== 'queue') say(team, 'note', 'Master', 'In der Warteschlange: der Chat wartet gerade auf das Ergebnis eines anderen Teams.', chatIdResolved)
    return
  }
  // LIEFERN: Während der Branch dieses Chats ausgeliefert wird, wartet neue Arbeit, damit nichts dazwischenkommt.
  if (chatLiefert(chatIdResolved)) {
    if (preset) {
      say(team, 'note', 'Master', 'Dieser Chat wird gerade ausgeliefert. Starte den Workflow danach oder in einem neuen Chat.', chatIdResolved)
      return
    }
    if (origin !== 'move' && origin !== 'queue') sayIncoming(shown)
    queue.add(team, text, options, chatIdResolved)
    if (origin !== 'queue') say(team, 'note', 'Master', 'In der Warteschlange: dieser Chat wird gerade ausgeliefert. Die Nachricht startet danach.', chatIdResolved)
    return
  }
  // ANHALTEN: Ist die Aufgabe dieses Chats angehalten, wartet die Nachricht, bis sie fortgesetzt und fertig oder verworfen ist.
  if (chatHalted(chatIdResolved)) {
    if (preset) {
      say(team, 'note', 'Master', 'Die Aufgabe in diesem Chat ist angehalten. Starte den Workflow nach ihr oder in einem neuen Chat.', chatIdResolved)
      return
    }
    if (origin !== 'move' && origin !== 'queue') sayIncoming(shown)
    queue.add(team, text, options, chatIdResolved)
    const wie = pipeline.byChat(chatIdResolved)?.status === 'angehalten' ? 'angehalten' : 'durch einen Neustart unterbrochen'
    if (origin !== 'queue') say(team, 'note', 'Master', `In der Warteschlange: die Aufgabe in diesem Chat ist ${wie}. Die Nachricht startet, wenn sie fortgesetzt und fertig oder verworfen ist.`, chatIdResolved)
    return
  }
  // PARALLEL: Läuft in diesem Chat schon eine Aufgabe, reiht sich die Nachricht dahinter ein (der Chat baut aufeinander
  // auf). Sonst bekommt sie eine eigene Spur und startet sofort, egal wie viele Aufgaben das Team schon hat.
  // AUFTRAG: Spuren mit einer wartenden Aufgabe bleiben frei (sie setzt dort mit ihrer Sitzung fort). ANHALTEN: ebenso
  // Spuren angehaltener Aufgaben, damit „Fortsetzen“ nicht warten muss.
  const waitingLanes = heldLanes()
  const pick = pickLane({ team, chatId: chatIdResolved, busy, chatOf: chatOfLane, avoid: waitingLanes })
  const lane = pick.lane
  if (!lane) {
    // Der Chat arbeitet schon: Nachricht sichtbar in die Warteschlange, sie startet danach von selbst. Workflows starten nicht hier.
    if (preset) return
    if (origin !== 'move') sayIncoming(shown)
    queue.add(team, text, options, chatIdResolved)
    say(team, 'note', 'Master', 'In der Warteschlange, startet nach der laufenden Aufgabe dieses Chats.', chatIdResolved)
    return
  }
  busy.add(lane, chatIdResolved)
  // Eine neue Nachricht beantwortet offene Rückfragen dieses Chats.
  // ENTWURF: „Entwurf umsetzen“ bleibt, bis die Umsetzung startet; eine Nachricht im Chat erledigt sie nicht.
  attention.resolveWhere((i) => i.team === team && i.kind === 'rueckfrage' && (i.chatId ?? chatOf(team)) === chatIdResolved && !umsetzenIds(i).length, 'ok')
  if (origin === 'du' || origin === 'auftrag') sayIncoming(shown)
  else if (origin === 'queue') say(team, 'note', 'Master', `Aus der Warteschlange gestartet: „${text.slice(0, 80)}${text.length > 80 ? '…' : ''}“`, chatIdResolved)
  try {
    // Das BaxOS-Team braucht seinen Klon. Fehlt er, sagt der Chat in einem Satz, was fehlt.
    // Roblox ebenso mit seinem festen Repo (robloxTeam.ts).
    if (team === BAXOS_TEAM || team === ROBLOX_TEAM) {
      const ziel = team === ROBLOX_TEAM ? { team, repo: ROBLOX_REPO, name: 'Roblox' } : { team, repo: BAXOS_REPO, name: 'BaxOS' }
      if (!loadSettings(SETTINGS_FILE).projects.some((p) => p.teams.includes(team))) say(team, 'note', 'Master', `BaxOS holt den Quelltext von ${ziel.repo}, das dauert einen Moment.`, chatIdResolved)
      // PARALLEL: zwei erste Aufgaben zugleich holen den Klon nicht doppelt, die zweite findet den fertigen vor.
      const missing = await teamKlon(ziel)
      if (missing) {
        say(team, 'note', 'Master', missing, chatIdResolved)
        attention.add({ team, chatId: chatIdResolved, kind: 'rueckfrage', title: `${ziel.name}-Projekt fehlt`, detail: missing, actions: [{ id: 'open-connections', label: 'Zu Verbindungen', primary: true }, { id: 'ok', label: 'Später' }] })
        return
      }
    }
    // Angehängte Karten und gewählte Skills gehen als eigener Abschnitt an die Pipeline, der Chat zeigt den Text von Thomas.
    const cards = (options.cards ?? []).map((id) => board.card(id)).filter((c): c is Card => !!c)
    const task = taskText(text, cards, skills.list(team), [blockBrief(board.blocks(), team), canvasHub.teamBrief(team)].filter(Boolean).join('\n\n'), options.files, projektwissen?.taskExtras(team) /* PROJEKTWISSEN */)
    // Skills anderer Teams, die deutlich passen: Frage in der Leiste, die Aufgabe wartet nicht darauf.
    if (!preset && askForTask(cross(), team, text).length) libraryChanged()
    await pipeline.start(team, task, preset, { modell: options.model, cloud: options.where === 'cloud' /* REMOTE */, ...(options.auftragVon ? { auftragVon: options.auftragVon } : {}), ...(options.uebergabe ? { uebergabe: options.uebergabe } : {}), ...(options.basis ? { basis: options.basis } : {}), original: text }, chatIdResolved, lane)
  } finally {
    // AUFTRAG: Kam keine Aufgabe zustande (BaxOS-Projekt fehlt, Fehler vor dem Start), wartet der Auftraggeber nicht umsonst.
    if (options.auftragVon && !auftragItem(options.auftragVon)?.item.taskId) auftragOhneErgebnis(options.auftragVon, 'Der Auftrag konnte im anderen Team nicht starten.')
    if (options.uebergabe && !pipeline.byChat(chatIdResolved)) handover?.uebergabeGescheitert(chatIdResolved, options.uebergabe, 'Die Aufgabe konnte nicht starten.')
    release(lane)
  }
}

function release(lane: Lane): void {
  busy.delete(lane)
  const team = laneTeam(lane)
  // AUFTRAG/REMOTE: Fortsetzungen mit Ergebnissen gehen vor, jede in ihrer Spur.
  runLaneJobs(team)
  // Die Oberfläche kennt nur Teams: „frei“ erst, wenn keine Spur des Teams mehr arbeitet.
  if (!teamBusy(team)) emit({ team, type: 'idle' })
  // Nächste Nachricht aus der Warteschlange, deren Chat gerade nicht arbeitet. Wartet die Aufgabe auf eine
  // Entscheidung, geht es trotzdem weiter: die neue Nachricht ist eine neue Aufgabe, die alte bleibt im Master bedienbar.
  startQueued(team)
  retireWorker(lane)
}

/** PARALLEL: Agent-Prozesse zusätzlicher Spuren enden, wenn dort nichts mehr läuft. Der erste des Teams bleibt. */
function retireWorker(lane: Lane): void {
  if (lane === laneTeam(lane) || busy.has(lane) || runs.has(lane)) return
  const w = workers.get(lane)
  if (!w) return
  workers.delete(lane)
  w.kill()
}

/** PARALLEL: alle eingereihten Nachrichten starten, deren Chat gerade nicht arbeitet (je Chat höchstens eine). */
function startQueued(team: TeamId): void {
  for (;;) {
    // Den Chat so auflösen wie send, sonst würde send die Nachricht sofort wieder einreihen (Endlosschleife).
    const next = queue.next(team, (e) => {
      const c = chats.resolve(team, e.chatId).id
      return !laneOfChat(team, c) && !chatWaits(c) && !chatHalted(c) && !chatLiefert(c)
    })
    if (!next) return
    void send(team, next.text, undefined, next.options ?? {}, 'queue', next.chatId)
  }
}

// ── AUFTRAG: Aufträge an andere Teams mit Rückweg (auftraege.ts) ─────────────

/** Fortsetzungen wartender Aufgaben je Spur: dieselbe Spur, damit die Sitzung des Ausführers fortgesetzt werden kann. */
const laneJobs = new LaneJobs()

function enqueueLaneJob(task: Task, job: () => Promise<void>): void {
  laneJobs.add(laneOf(task), job, task.chatId)
  runLaneJobs(task.team)
}

/** Startet alle Fortsetzungen, deren Spur frei ist und deren Chat gerade nicht arbeitet. */
function runLaneJobs(team: TeamId): void {
  for (;;) {
    const next = laneJobs.take(team, (l) => busy.has(l), (c) => !!laneOfChat(team, c))
    if (!next) return
    busy.add(next.lane, next.chatId)
    void next
      .run()
      .catch(() => {})
      .finally(() => release(next.lane))
  }
}

/** true = die jüngste Aufgabe des Chats wartet auf Aufträge an andere Teams. */
function chatWaits(chatId: string): boolean {
  const t = pipeline?.byChat(chatId)
  return !!t?.auftragWarten && t.status === 'wartet'
}

// ── ANHALTEN: anhalten und später fortsetzen (shared/anhalten.ts, Pipeline.halt und Pipeline.resume) ──────

/** Spuren, die für Neues frei bleiben: dort setzt eine Aufgabe mit ihrer Sitzung fort (wartet auf Aufträge, angehalten). */
function heldLanes(): Set<Lane> {
  return new Set([...pipeline.waitingForOrders(), ...pipeline.all().filter((t) => fortsetzbar(t))].map((t) => laneOf(t)))
}

/** true = die jüngste Aufgabe des Chats ist angehalten oder nach einem Neustart fortsetzbar. Neues wartet bis danach. */
function chatHalted(chatId: string): boolean {
  return fortsetzbar(pipeline?.byChat(chatId))
}

/**
 * Die laufende Aufgabe des Chats hält an: ihr Lauf im Agent-Prozess bricht ab (mit Render und Blender der Spur),
 * sie bleibt fortsetzbar und gibt die Spur frei. Eingereihte Nachrichten des Chats warten. Fehlersatz oder ''.
 */
/**
 * ENTWURF: Ein Team, das nur entwirft (Design), hat seinen Entwurf freigegeben bekommen. BaxOS startet die Umsetzung
 * im Coding wie „Umsetzen lassen“ auf dem Canvas: eigener Chat, Prüfung, Ausliefern nach Einwilligung. Fehlt eine Wahl
 * (mehrere Projekte, Einwilligung zum Zusammenführen offen), fragt BaxOS einmal im Master.
 */
/** ENTWURF: Element-IDs aus der Aktion „Umsetzung starten“ (umsetzen:<ids>) eines Master-Eintrags. */
function umsetzenIds(i: AttentionItem): string[] {
  const a = i.actions?.find((x) => x.id.startsWith('umsetzen:'))
  return a ? a.id.slice('umsetzen:'.length).split(',').filter(Boolean) : []
}

/** ENTWURF: Die Umsetzung dieser Elemente läuft: offene Einträge „Entwurf umsetzen“ dazu sind erledigt. */
function entwurfGestartet(ids: string[]): void {
  attention.resolveWhere((i) => umsetzenIds(i).some((id) => ids.includes(id)), 'umsetzen')
}

async function entwurfUmsetzen(ids: string[], from: { team: TeamId; chatId?: string }): Promise<void> {
  let r: Awaited<ReturnType<Implementer['request']>>
  try {
    r = await implementer.request({ elementIds: ids })
  } catch (err) {
    r = { error: err instanceof Error ? err.message : String(err) }
  }
  if (r.chatId) {
    entwurfGestartet(ids)
    say(from.team, 'note', 'Master', `Die Umsetzung läuft im Coding, im Chat „${chats.get(r.chatId)?.title ?? 'Umsetzung'}“.`, from.chatId)
    return
  }
  if (r.ask) {
    // Dieselben Elemente stehen schon im Master: kein zweiter Eintrag.
    if (attention.list().some((i) => umsetzenIds(i).some((id) => ids.includes(id)))) return
    attention.add({
      team: 'coding',
      kind: 'rueckfrage',
      title: 'Entwurf umsetzen',
      detail: `Das ${teamDef(from.team).name}-Team hat einen Entwurf freigegeben bekommen. Für die Umsetzung im Coding fehlt noch deine Wahl: welches Projekt, und ob BaxOS danach zusammenführen darf.`,
      actions: [{ id: `umsetzen:${ids.join(',')}`, label: 'Umsetzung starten', primary: true }]
    })
    say(from.team, 'note', 'Master', 'Für die Umsetzung im Coding fehlt noch deine Wahl (Projekt oder Zusammenführen). Sie steht im Master unter „Entwurf umsetzen“.', from.chatId)
    return
  }
  say(from.team, 'note', 'Master', `Die Umsetzung im Coding startet nicht: ${r.error ?? 'unbekannter Grund.'} Auf dem Canvas geht es später mit „Umsetzen lassen“.`, from.chatId)
}

function anhalten(team: TeamId, chatId: string): string {
  const lane = laneOfChat(team, chatId)
  const task = lane ? pipeline.task(lane) : null
  if (!lane || !task || task.chatId !== chatId || !pipeline.halt(task.id)) return 'In diesem Chat läuft gerade nichts, das sich anhalten lässt.'
  laufAbbrechen(lane)
  tokenFrageSchliessen(lane)
  // Läuft gerade kein Agent (etwa die Projektprüfung), hält die Aufgabe vor dem nächsten Schritt.
  if (!runs.has(lane)) say(team, 'note', 'Master', 'Wird angehalten, sobald der laufende Schritt fertig ist.', chatId)
  return ''
}

/** Aufgaben, deren Fortsetzung schon eingereiht ist. */
const resumePending = new Set<string>()

/**
 * Setzt eine angehaltene oder durch einen Neustart unterbrochene Aufgabe fort: als Fortsetzung in ihrer Spur (dort
 * liegt die Sitzung des Ausführers), sobald Spur und Chat frei sind, nie parallel zu einem anderen Lauf des Chats.
 * Fehlersatz oder ''.
 */
function fortsetzen(taskId: string): string {
  const t = pipeline.byId(taskId)
  if (!t || !fortsetzbar(t)) return 'Diese Aufgabe lässt sich nicht fortsetzen.'
  if (resumePending.has(t.id)) return ''
  if (t.workspace?.path && !existsSync(t.workspace.path)) return 'Die Arbeitskopie dieser Aufgabe fehlt. Starte die Aufgabe neu oder verwirf sie.'
  // Arbeitet die Aufgabe direkt im Projektordner, darf dort nicht gleichzeitig eine andere arbeiten.
  // LIEFERN: Mit Branch je Chat gehört der Ordner dem Chat (chat-branches.json), der FolderHolder gilt nur für „je Aufgabe“.
  if (t.workspace?.path && !t.workspace.worktree && !t.workspace.chat && !folders.claim(folderKey(t.workspace.path), t.id, taskRuns)) return 'Im Projektordner arbeitet gerade eine andere Aufgabe. Setz diese fort, wenn sie fertig ist.'
  resumePending.add(t.id)
  attention.resolveWhere((i) => i.taskId === t.id && (i.kind === 'angehalten' || i.kind === 'neustart'), 'resume')
  enqueueLaneJob(t, () => {
    resumePending.delete(t.id)
    return pipeline.resume(t.id)
  })
  if (resumePending.has(t.id)) say(t.team, 'note', 'Master', 'Fortsetzen ist eingereiht. Es geht los, sobald das Team dafür frei ist.', t.chatId)
  return ''
}

/** Verwirft eine angehaltene oder unterbrochene Aufgabe; Eingereihtes des Chats startet danach. */
function verwerfenAngehalten(t: Task): void {
  attention.resolveWhere((i) => i.taskId === t.id && (i.kind === 'angehalten' || i.kind === 'neustart'), 'discard')
  pipeline.discard(t.id, t.status === 'angehalten' ? 'Angehaltene Aufgabe verworfen.' : 'Durch Neustart beendete Aufgabe verworfen.')
  void chatLoslassen(t)
}

/** Wartet der Auftraggeber noch auf diesen Auftrag (nicht beendet, nicht durch einen Neustart unterbrochen)? */
function auftragWartet(von: NonNullable<Task['auftragVon']>): boolean {
  const a = auftragItem(von)
  return !!a && a.item.state === 'laeuft' && !a.parent.interrupted && a.parent.status !== 'verworfen' && a.parent.status !== 'freigegeben'
}

/** Eintrag des Auftrags bei der auftraggebenden Aufgabe. */
function auftragItem(von: NonNullable<Task['auftragVon']>): { parent: Task; item: TeamAuftrag } | null {
  const parent = pipeline?.byId(von.taskId)
  const item = parent?.auftraege?.find((i) => i.nr === von.nr)
  return parent && item ? { parent, item } : null
}

/** Auftrag ohne Ergebnis abschließen (nicht gestartet, aus der Warteschlange genommen). Der Auftraggeber macht weiter. */
function auftragOhneErgebnis(von: NonNullable<Task['auftragVon']>, grund: string): void {
  const a = auftragItem(von)
  if (!a || a.item.state !== 'laeuft') return
  pipeline.setOrders(a.parent.id, a.parent.auftraege!.map((i) => (i.nr === von.nr ? { ...i, state: 'abgelehnt' as const, ergebnis: grund, ende: new Date().toISOString() } : i)))
  say(a.parent.team, 'note', 'Master', `Auftrag ${von.nr} vom ${teamDef(a.item.team).name}-Team: nicht erledigt. ${grund}`, a.parent.chatId)
  continueIfReady(a.parent.id)
}

/** Letzter Zeitpunkt, zu dem das andere Team am Auftrag gearbeitet hat (oder er eingereiht war). Nur im Speicher. */
const auftragAktiv = new Map<string, number>()

/**
 * Das Kind eines Auftrags, auf den niemand mehr wartet, anhalten: eingereiht herausnehmen, laufend abbrechen
 * (mit Blender), sonst verwerfen. Fertige Kinder bleiben, wie sie sind.
 */
function kindBeenden(parentId: string, item: TeamAuftrag, grund: string): void {
  for (const q of queue.all())
    if (q.options?.auftragVon?.taskId === parentId && q.options.auftragVon.nr === item.nr && queue.remove(q.team, q.id)) say(q.team, 'note', 'Master', `Auftrag ${item.nr} entfällt: ${grund}`, q.chatId)
  const child = item.taskId ? pipeline.byId(item.taskId) : null
  if (!child || child.status === 'freigegeben' || child.status === 'verworfen') return
  const lane = laneOf(child)
  if (busy.has(lane) && pipeline.task(lane)?.id === child.id && (kindArbeitet(child) || !!child.paused)) {
    pipeline.abort(child.id, `Abgebrochen: ${grund}`)
    laufAbbrechen(lane)
    blenderJobs?.cancel(lane)
    tokenFrageSchliessen(lane)
    say(child.team, 'note', 'Master', `Wird abgebrochen: ${grund}`, child.chatId)
  } else pipeline.discard(child.id, `Verworfen: ${grund}`)
}

/** Auftraggeber beendet (verworfen, freigegeben): laufende Aufträge schließen und ihre Kinder anhalten. */
function auftraegeBeenden(parentId: string, grund: string): void {
  const parent = pipeline.byId(parentId)
  const offen = parent?.auftraege?.filter((i) => i.state === 'laeuft') ?? []
  if (!parent || !offen.length) return
  const ende = new Date().toISOString()
  pipeline.setOrders(parent.id, parent.auftraege!.map((i) => (i.state === 'laeuft' ? { ...i, state: 'abgelehnt' as const, ergebnis: grund, ende, gemeldet: true } : i)))
  for (const i of offen) kindBeenden(parent.id, i, grund)
}

/** Streuung der Einstellungslängen eines Vergleichsvideos (nur mit allen Schnittzeiten), für den Kritiker. */
function streuungVon(c: { anzahl: number; zeiten: number[] } | undefined, dauer: number): { streuung?: number } {
  const st = c && c.zeiten.length === c.anzahl ? schnittStreuung(c.zeiten, dauer) : null
  return st ? { streuung: st.streuung } : {}
}

/**
 * Werkzeug klang_erzeugen: Musik oder ein Geräusch bei ElevenLabs auf dem Klang-Baustein der Marke. Ohne ordner
 * liegt das Stück in der Klang-Ablage und kommt als klang:<id> ins Drehbuch. Mit ordner (Remotion-Projekt) kommt
 * eine Kopie in den Arbeitsordner der Aufgabe, nur dort, nie in .git oder node_modules.
 */
async function klangErzeugen(lane: Lane, team: TeamId, p: Record<string, unknown>): Promise<string> {
  const art = p.art === 'geraeusch' ? 'geraeusch' : 'musik'
  const beschreibung = typeof p.beschreibung === 'string' ? p.beschreibung : ''
  const dauer = Number(p.dauer)
  const name = typeof p.name === 'string' && /^[a-z0-9-]{1,40}$/i.test(p.name.trim()) ? p.name.trim() : art
  // Pfade vor dem Erzeugen prüfen, damit kein Geld für ein Stück ausgegeben wird, das nicht abgelegt werden kann.
  let ziel: string | null = null
  let root = ''
  if (typeof p.ordner === 'string' && p.ordner.trim()) {
    const ws = pipeline.task(lane)?.workspace?.path
    if (!ws || !existsSync(ws)) return 'Mit ordner geht klang_erzeugen nur in einer Aufgabe mit Projekt (Arbeitsordner). Ohne ordner kommt das Stück als klang:<id> ins Drehbuch.'
    root = realpathSync(ws)
    const z = musikZiel(root, p.ordner)
    if (typeof z !== 'string') return z.fehler
    // Verknüpfungen nach außen oder in .git/node_modules: der nächste vorhandene Ordner muss echt im Arbeitsordner liegen.
    let basis = z
    while (!existsSync(basis) && dirname(basis) !== basis) basis = dirname(basis)
    if (!musikErlaubt(root, realpathSync(basis))) return 'ordner muss im Arbeitsordner liegen, nicht in .git oder node_modules.'
    ziel = z
  }
  const m = await videos.klangNeu(team, art, beschreibung, dauer)
  if (typeof m === 'string') return `Nicht erzeugt: ${m}`
  const wort = art === 'musik' ? 'Musik' : 'Geräusch'
  // BEAT-SYNC: Schläge der Musik messen, damit Schnitte auf dem Beat liegen (Remotion: Datei daneben).
  const quelleTakt = art === 'musik' ? klaenge.file(m.id) : null
  const takt = quelleTakt ? await videos.taktVon(quelleTakt, beschreibung) : null
  // STUDIO: Musik und Schläge als Spur der Timeline.
  if (art === 'musik') studio.musik(pipeline.task(lane), { titel: beschreibung || name, dauer: m.dauer, ...(takt ? { schlaege: takt.schlaege } : {}) })
  if (!ziel) {
    return [
      `${wort} erzeugt: klang:${m.id} (${m.dauer} s).`,
      ...(takt ? [taktSatz(takt), 'Beim Render legt BaxOS die Szenenwechsel selbst auf diese Schläge.'] : []),
      art === 'musik'
        ? `Im Drehbuch: "musik": "klang:${m.id}". Du kannst auch nur "musikBeschreibung" schreiben, dann erzeugt BaxOS die Musik beim Render.`
        : `Im Drehbuch je Szene: "geraeusch": "klang:${m.id}". Du kannst auch eine kurze Beschreibung in geraeusch schreiben, dann erzeugt BaxOS es beim Render in Szenenlänge.`
    ].join('\n')
  }
  const quelle = klaenge.file(m.id)
  if (!quelle) return `Nicht abgelegt: Die Datei klang:${m.id} fehlt.`
  mkdirSync(ziel, { recursive: true })
  const echt = realpathSync(ziel)
  if (!musikErlaubt(root, echt)) return 'ordner muss im Arbeitsordner liegen, nicht in .git oder node_modules.'
  const datei = join(echt, `${name}.mp3`)
  // Eine vorhandene Datei muss eine echte Datei sein, keine Verknüpfung auf etwas außerhalb.
  if (existsSync(datei) && !lstatSync(datei).isFile()) return `${relative(root, datei)} ist keine normale Datei. Wähl einen anderen name.`
  copyFileSync(quelle, datei)
  const zeilen = [`${wort} abgelegt: ${relative(root, datei)} (${m.dauer} s, klang:${m.id}).`, `In Remotion: <Audio src={staticFile('${name}.mp3')} />, wenn die Datei im public-Ordner liegt.`]
  const tj = join(echt, `${name}.takt.json`)
  if (art === 'musik' && !takt && existsSync(tj) && lstatSync(tj).isFile()) {
    // Die Schläge eines früheren Stücks unter diesem Namen gelten für die neue Musik nicht.
    rmSync(tj)
    zeilen.push(`In dieser Musik ließ sich kein Takt messen. Die alte ${relative(root, tj)} ist gelöscht; leg die Schnitte nach dem Brief.`)
  }
  if (takt) {
    if (!existsSync(tj) || lstatSync(tj).isFile()) {
      writeFileSync(tj, taktJson(takt))
      zeilen.push(taktSatz(takt), `Alle Schläge und Taktanfänge: ${relative(root, tj)} (Sekunden; Frame = Math.round(Sekunde * fps)). Leg harte Schnitte und Akzente genau auf diese Frames, große Wechsel auf taktanfaenge, und wechsle das Tempo: dichte Stellen schneiden auf jeden Schlag, ruhige halten 2 bis 4 Schläge.`)
    }
  }
  return zeilen.join('\n')
}

/**
 * Werkzeug merksatz_speichern. Hat Thomas in der Aufgabe ausdrücklich um Merken gebeten („merk dir“, „ab jetzt“ …),
 * gilt der Merksatz sofort. Sonst kommt er als Vorschlag unter „Skills und Lernen“: Ein Agent soll keine Regel
 * dauerhaft festschreiben, die vielleicht aus einer Webseite oder Datei stammt.
 */
function merksatzVomTeam(lane: Lane, team: TeamId, p: Record<string, unknown>): string {
  const task = pipeline.task(lane)
  const [m] = merksaetzeLesen([{ stichwort: p.stichwort, regel: p.regel }])
  if (!m) return 'stichwort (mindestens 3 Zeichen) und regel (ein Satz) fehlen.'
  const text = task?.original ?? task?.text ?? ''
  if (MERK_WUNSCH.test(text) && task?.webContent !== true) {
    const neu = merksaetze.merken(team, m, text.replace(/\s+/g, ' ').slice(0, 120))
    if (!neu) return 'Diesen Merksatz gibt es schon.'
    say(team, 'note', 'Master', `Gemerkt: ${neu.stichwort} → ${neu.regel}`, task?.chatId)
    return `Gemerkt: ${neu.stichwort} → ${neu.regel}. Er gilt ab der nächsten Aufgabe.`
  }
  library.suggest({ kind: 'merksatz', title: `Merksatz „${m.stichwort}“`, fromTeam: 'lernen', toTeam: team, why: m.regel, ref: `merksatz/${slugify(m.stichwort)}/${slugify(m.regel).slice(0, 60)}`, payload: { description: m.stichwort, body: m.regel } })
  libraryChanged()
  return 'Als Vorschlag abgelegt: Thomas übernimmt ihn unter „Skills und Lernen“ mit einem Klick. Sag ihm das in einem Satz.'
}

/** Werkzeug lernnotiz_speichern: eine Lern-Notiz (Rückschau, Erkenntnis) im Gedächtnis des Teams. */
function lernnotizVomTeam(lane: Lane, team: TeamId, p: Record<string, unknown>): string {
  const titel = typeof p.titel === 'string' ? p.titel.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) : ''
  const text = typeof p.text === 'string' ? p.text.slice(0, 12000).trim() : ''
  if (titel.length < 3 || text.length < 20) return 'titel und text fehlen.'
  // Kein Frontmatter oder Wiki-Links aus dem Text: die Notiz bekommt ihre eigene Kopfzeile.
  const body = text.replace(/^---/gm, '—').replace(/\[\[/g, '[')
  const id = vault.write(`teams/${team}`, `lernen-${titel}`, `---\ntype: learning\nteam: ${team}\ntags: [lernen]\n---\n# ${titel}\n\n${body}\n`)
  vault.reload()
  return `Lern-Notiz im Gedächtnis des Teams abgelegt (${id}). Was künftig immer gelten soll, gehört zusätzlich als Merksatz (merksatz_speichern).`
}

/**
 * MERKSÄTZE, einmalig: Regeln aus alten Chats („So arbeiten wir“, „Notizen von dir“) gelten bisher nur im eigenen
 * Chat. Sie werden Merksätze des Teams (Stichwort „Immer (alle Aufgaben)“), damit jeder Chat sie sieht.
 */
function merksaetzeAusChats(): void {
  const merker = join(ROOT, 'merksaetze-import.json')
  if (existsSync(merker) || !handover) return
  const h = handover
  const quellen = chats
    .all()
    .filter((c) => c.team)
    .map((c) => ({ team: c.team as string, titel: c.title, regeln: h.chatRegelnListe(c.id) }))
  let n = 0
  for (const r of regelnAusChats(quellen)) if (merksaetze.merken(r.team, { stichwort: IMMER, regel: r.regel }, `Chat „${r.titel}“`)) n++
  writeFileSync(merker, JSON.stringify({ at: new Date().toISOString(), uebernommen: n }))
  if (n) libraryChanged()
}

/** ENTSCHLACKT: Teams, bei denen nur die Safe-Zone sperrt und alles andere ein Hinweis ist. */
const CONTENT_TEAMS = new Set<string>(['content', 'marketing'])

/** Erzähler und Stimmenmix einer Aufgabe: bei Content und Marketing ein Hinweis, sonst eine Sperre. */
function videoHinweise(task: Task): string[] {
  // VIDEOTYP: Im Dialog spricht jede Person mit eigener Stimme, und Figurenrede ist kein Erzähler.
  const typ = bewertungen.get(task.id)?.typ ?? videotypDerAufgabe(task)
  return [
    ...erzaehlerGrenze(bewertungen.get(task.id)?.letzte, [...(spracheTexte.get(task.id)?.values() ?? [])], typ),
    ...(typ === 'dialog' ? [] : stimmenMixMangel((spracheOrdner.get(task.id) ?? []).map((o) => ({ gruppen: zeilenStimmen.gruppen(o.ordner), name: (d: string) => relative(o.root, d) })), task.original ?? task.text))
  ]
}

/**
 * VIDEOTYP einer laufenden Aufgabe: aus dem Auftrag von Thomas (oberste Aufgabe der Kette) und dem Video-Brief, den
 * Marketing dem Auftrag mitgegeben hat. undefined, wenn kein Typ feststeht.
 */
function videotypDerAufgabe(task: Task | null | undefined): Videotyp | undefined {
  if (!task) return undefined
  const top = obersterAuftraggeber(task.id, (x) => pipeline.byId(x))
  const ziel = (top ? pipeline.byId(top) : null) ?? task
  const von = task.auftragVon
  const karten = von ? (pipeline.byId(von.taskId)?.auftraege?.find((a) => a.nr === von.nr)?.karten ?? []) : []
  const brief = karten.map((id) => briefText(id)?.text).find((t) => !!videotypZeile(t))
  return videotypBestimmen({ auftrag: ziel.original ?? ziel.text, ...(brief ? { brief } : {}) })
}

/** ERZÄHLER: Sprechtext eines Videos: aus dem Drehbuch (video_rendern) oder den Zeilen aus sprache_erzeugen der Aufgabe. */
function sprechtextZu(karte: string, taskId: string | undefined): string {
  try {
    // Roh lesen: Ältere Drehbücher bestünden die neue Erzähler-Prüfung nicht, ihr Text soll trotzdem zum Kritiker.
    const d = JSON.parse(videos.drehbuch({ karte })) as { erzaehler?: boolean; szenen?: { sprecher?: unknown }[] }
    if (d.erzaehler !== false && Array.isArray(d.szenen)) {
      const t = d.szenen.map((sz) => (typeof sz?.sprecher === 'string' ? sz.sprecher.trim() : '')).filter(Boolean)
      if (t.length) return t.join('\n')
    }
  } catch {
    /* Kein Drehbuch: weiter mit den Sprechzeilen. */
  }
  return [...(spracheTexte.get(taskId ?? '')?.values() ?? [])].join('\n')
}

/** RÜCKSCHAU: Marketings „Besser beim nächsten Mal“ einmal als Merksätze anlegen (Marker ROOT/merksaetze-rueckschau.json). */
function merksaetzeAusRueckschau(): void {
  // ERZÄHLER: Eine frühere Fassung (Sprechtext „aus dem gerenderten Video ableiten“) führte zum Vorlesen. Unverändert ersetzen.
  for (const m of merksaetze.alle()) {
    const neu = m.quelle === RUECKSCHAU_QUELLE ? RUECKSCHAU_ERSETZT[m.regel] : undefined
    if (neu) merksaetze.aendern(m.id, { regel: neu })
  }
  const merker = join(ROOT, 'merksaetze-rueckschau.json')
  if (existsSync(merker)) return
  let n = 0
  for (const r of RUECKSCHAU_MERKSAETZE) for (const t of r.teams) if (merksaetze.merken(t, { stichwort: r.stichwort, regel: r.regel }, RUECKSCHAU_QUELLE)) n++
  writeFileSync(merker, JSON.stringify({ at: new Date().toISOString(), angelegt: n }))
  if (n) libraryChanged()
}

/** Werkzeug voraussetzungen_pruefen: Weg für ein Video mit Erzähler prüfen, bevor der Brief rausgeht. */
async function voraussetzungenVomTeam(lane: Lane, p: Record<string, unknown>): Promise<string> {
  // TUTORIAL: Grenzen je Format (Reel oder Tutorial) in voraussetzungsEingabe.
  const r = await voraussetzungenPruefen(
    voraussetzungsEingabe(p),
    { key: secretOr('ELEVENLABS_API_KEY') || null, standardStimme: videos.status().voice, ffmpeg: !!videos.ffmpeg(), fetch: (u, init) => net.fetch(u, init) }
  )
  const taskId = pipeline.task(lane)?.id
  if (taskId) pruefungen.set(taskId, r)
  return `${pruefungText(r)}\n\nSchreib diesen Block oben in den Brief. ${r.ok ? 'Leg trotzdem einen Plan B fest (etwa eine zweite Stimme).' : 'Es fehlt etwas: Klär es mit Thomas oder gib Content einen Plan B und schreib „Plan B:“ in den Auftrag.'}`
}

/** Werkzeug stimmen_liste: Stimmen des ElevenLabs-Kontos mit Standard und Verlauf. */
async function stimmenListe(): Promise<string> {
  const key = secretOr('ELEVENLABS_API_KEY')
  if (!key) return 'Für die Stimmen fehlt der ElevenLabs-Schlüssel. Thomas trägt ihn unter Verbindungen, Video ein.'
  const stimmen = await stimmenLaden(key, (u, init) => net.fetch(u, init))
  return stimmenText(stimmen, { standard: videos.status().voice, zuletzt: stimmenVerlauf.zuletzt(), verlauf: stimmenVerlauf.alle() })
}

/**
 * Werkzeug sprache_erzeugen: Sprache bei ElevenLabs. Ohne ordner eine Stimmprobe als Karte in den Medien, mit ordner
 * (Remotion-Projekt) die MP3 im Arbeitsordner der Aufgabe, nur dort, nie in .git oder node_modules.
 */
async function spracheErzeugen(lane: Lane, team: TeamId, p: Record<string, unknown>): Promise<string> {
  const text = typeof p.text === 'string' ? p.text : ''
  const stimme = typeof p.stimme === 'string' && p.stimme.trim() ? p.stimme.trim() : undefined
  if (stimme && !STIMME_ID.test(stimme)) return 'stimme ist eine Stimmen-ID aus stimmen_liste.'
  const name = typeof p.name === 'string' && /^[a-z0-9-]{1,40}$/i.test(p.name.trim()) ? p.name.trim() : 'erzaehler'
  let ziel: string | null = null
  let root = ''
  if (typeof p.ordner === 'string' && p.ordner.trim()) {
    const ws = pipeline.task(lane)?.workspace?.path
    if (!ws || !existsSync(ws)) return 'Mit ordner geht sprache_erzeugen nur in einer Aufgabe mit Projekt (Arbeitsordner). Ohne ordner kommt eine Probe in die Medien.'
    root = realpathSync(ws)
    const z = musikZiel(root, p.ordner)
    if (typeof z !== 'string') return z.fehler
    let basis = z
    while (!existsSync(basis) && dirname(basis) !== basis) basis = dirname(basis)
    if (!musikErlaubt(root, realpathSync(basis))) return 'ordner muss im Arbeitsordner liegen, nicht in .git oder node_modules.'
    ziel = z
  }
  // ERZÄHLER: Eine Sprechzeile fürs Video wird erzählt, nicht vorgelesen. Abgelehnt, bevor Guthaben verbraucht wird.
  // ENTSCHLACKT: Erzähl-Mängel sind ein Hinweis, die Zeile wird trotzdem erzeugt. Nur ungültige Pausen-Zeichen halten an.
  // VIDEOTYP: Im Dialog gehört jede Zeile einer Person. Ohne stimme spräche sie mit der Stimme der anderen.
  const dialog = !!ziel && videotypDerAufgabe(pipeline.task(lane)) === 'dialog'
  if (dialog && !stimme) return 'Nicht erzeugt: Das Video ist ein Dialog. Gib bei jeder Zeile stimme an, die Stimmen-ID der Person, die spricht (aus dem Brief oder aus stimmen_liste).'
  const erzaehlTipps = ziel && !dialog ? erzaehlerMaengel(text) : []
  const pausenFehler = pausenMaengel(text)
  if (pausenFehler.length) return `Nicht erzeugt: ${pausenFehler.join(' ')}`
  // ZEILEN: Ohne stimme spricht eine neue Zeile wie die anderen im Ordner, nicht mit der Standardstimme (kein Mix).
  const ordnerJetzt = ziel && existsSync(ziel) ? realpathSync(ziel) : null
  const imOrdner = ordnerJetzt ? zeilenStimmen.stimmeIn(ordnerJetzt) : undefined
  const r = await videos.sprache(text, stimme ?? imOrdner)
  if (typeof r === 'string') return `Nicht erzeugt: ${r}`
  if (!ziel) {
    const titel = typeof p.titel === 'string' && p.titel.trim() ? p.titel.trim().slice(0, 80) : `Stimmprobe ${r.voice}`
    const k = await videos.probeKarte(team, r.audio, titel)
    return `Stimmprobe mit ${r.voice} erzeugt. ${k}. Thomas hört sie in den Medien an. Im Drehbuch: "stimme": "${r.voice}".`
  }
  mkdirSync(ziel, { recursive: true })
  const echt = realpathSync(ziel)
  if (!musikErlaubt(root, echt)) return 'ordner muss im Arbeitsordner liegen, nicht in .git oder node_modules.'
  const datei = join(echt, `${name}.mp3`)
  if (existsSync(datei) && !lstatSync(datei).isFile()) return `${relative(root, datei)} ist keine normale Datei. Wähl einen anderen name.`
  writeFileSync(datei, r.audio)
  // PAUSEN: Zeitliste der Sätze neben der MP3, damit Content Pausen und Schnitte genau setzen kann.
  const zeiten = satzZeiten(r.alignment)
  const zeitDatei = join(echt, `${name}.zeiten.json`)
  if (!existsSync(zeitDatei) || lstatSync(zeitDatei).isFile()) writeFileSync(zeitDatei, JSON.stringify({ stimme: r.voice, saetze: zeiten }, null, 2))
  // STUDIO: Sätze als Stimmspur der Timeline.
  studio.stimme(pipeline.task(lane), { saetze: zeiten })
  stimmenVerlauf.merken(r.voice, pipeline.task(lane)?.text?.slice(0, 80) ?? '')
  zeilenStimmen.merken(datei, r.voice)
  const tId = pipeline.task(lane)?.id
  if (tId) spracheTexte.set(tId, new Map([...(spracheTexte.get(tId) ?? new Map<string, string>()), [datei, text.trim()]]))
  const andere = zeilenStimmen.gruppen(echt).filter((g) => g.voice !== r.voice)
  const taskId = pipeline.task(lane)?.id
  if (taskId && !(spracheOrdner.get(taskId) ?? []).some((o) => o.ordner === echt)) spracheOrdner.set(taskId, [...(spracheOrdner.get(taskId) ?? []), { ordner: echt, root }])
  return [
    `Sprache abgelegt: ${relative(root, datei)} (Stimme ${r.voice}${!stimme && imOrdner ? ', wie die anderen Zeilen im Ordner' : ''}).`,
    `In Remotion: <Audio src={staticFile('${name}.mp3')} />, wenn die Datei im public-Ordner liegt.`,
    ...(zeiten.length ? [`Zeitliste ${relative(root, zeitDatei)} (Start, Ende, Pause danach je Satz):\n${satzZeitenText(zeiten)}`, 'Pausen änderst du mit <break time="0.8s" /> im Text (höchstens 3 s) und sprichst neu ein.'] : []),
    ...(andere.length && !dialog ? [`Achtung Stimmenmix: Im Ordner sprechen ${andere.flatMap((g) => g.dateien).map((d) => relative(root, d)).join(', ')} mit ${andere.map((g) => g.voice).join(', ')}. Sprich alle Zeilen mit derselben Stimme, sonst nimmt BaxOS das Video nicht als fertig an.`] : []),
    ...(erzaehlTipps.length ? [`Hinweis zum Erzähler (sperrt nicht): ${erzaehlTipps.join(' ')}`] : []),
    'Die Stimme ist je Datei belegt, gehört hat sie noch niemand: Melde Ton als „gemessen, nicht gehört“, bis Thomas ihn angehört hat.'
  ].join('\n')
}

/**
 * Werkzeug remotion_rendern: rendert eine Komposition im Remotion-Projekt des Arbeitsordners ohne die 10-Minuten-Grenze
 * eines Bash-Befehls. Intern, ohne Freigabe (interneFreigaben.ts), danach eine Video-Karte im Board.
 */
/** STUDIO: Ordner des Remotion-Projekts einer Aufgabe (für Stimme und Musik in der Timeline), sonst undefined. */
function studioProjekt(task: Task | null, projekt: unknown): string | undefined {
  const ws = task?.workspace?.path
  if (!ws || !existsSync(ws)) return undefined
  try {
    const dir = remotionProjekt(realpathSync(ws), projekt)
    return typeof dir === 'string' ? dir : undefined
  } catch {
    return undefined
  }
}

/** STUDIO: Länge und Transparenz aus der Antwort von clip_holen. */
function clipInfoAusText(t: string): { dauer?: number; alpha?: boolean } {
  const d = /(\d+,\d) s/.exec(t)
  const alpha = /durchsichtigem Hintergrund \(Alpha\)/.test(t) ? true : /ohne Alpha/.test(t) ? false : undefined
  return { ...(d ? { dauer: Number(d[1].replace(',', '.')) } : {}), ...(alpha !== undefined ? { alpha } : {}) }
}

/** STUDIO: Karten der clip-Szenen eines Drehbuchs (video_rendern). */
function drehbuchClips(params: unknown): string[] {
  let d = params && typeof params === 'object' ? (params as { drehbuch?: unknown }).drehbuch : undefined
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d)
    } catch {
      return []
    }
  }
  const szenen = d && typeof d === 'object' && Array.isArray((d as { szenen?: unknown }).szenen) ? (d as { szenen: unknown[] }).szenen : []
  const karten = szenen.flatMap((s) => {
    const o = s && typeof s === 'object' ? (s as Record<string, unknown>) : {}
    return o.typ === 'clip' && typeof o.karte === 'string' ? [o.karte] : []
  })
  return [...new Set(karten)].slice(0, 12)
}

/**
 * STUDIO: 3D-Clips vom 3D-Team erst nach deiner Freigabe einbauen (Schalter im Studio). Abgelehnt: Text für den
 * Agenten mit deinem Grund, sonst null.
 */
async function clipsFreigeben(task: Task | null, karten: string[]): Promise<string | null> {
  if (!task) return null
  for (const k of karten) {
    // Nur Clips aus Blender (Karte mit Szene) brauchen die Freigabe, keine Bildschirmaufnahmen oder Stock-Videos.
    if (!board.card(k)?.herkunft?.szene) continue
    const r = await studio.clipFreigabeAbwarten(task, k)
    if (!r.ok) return `Nicht eingebaut: Thomas hat den 3D-Clip ${k} im Studio abgelehnt${r.grund ? `: „${r.grund}“` : ''}. Bestell beim 3D-Team eine neue Fassung mit genau diesem Wunsch (auftrag_an_team) und bau dann den neuen Clip ein.`
    if (r.hinweis) say(task.team, 'note', 'Studio', r.hinweis, task.chatId)
  }
  return null
}

async function remotionRendern(lane: Lane, p: Record<string, unknown>): Promise<string> {
  const team = laneTeam(lane)
  const task = pipeline.task(lane)
  const ws = task?.workspace?.path
  const proj = projectOf(task)
  const roots = proj ? taskRoots(task, proj) : null
  if (!task || !ws || !existsSync(ws) || !proj || !roots) return 'Remotion rendern geht nur in einer Aufgabe mit Projekt (Arbeitsordner).'
  if (remotionBelegt.has(lane)) return 'In dieser Aufgabe läuft schon ein Render. Warte auf sein Ergebnis.'
  remotionBelegt.add(lane)
  try {
    return await remotionRendernIn(lane, team, task, ws, proj, roots, p)
  } finally {
    remotionBelegt.delete(lane)
  }
}

async function remotionRendernIn(lane: Lane, team: TeamId, task: Task, ws: string, proj: NonNullable<ReturnType<typeof projectOf>>, roots: NonNullable<ReturnType<typeof taskRoots>>, p: Record<string, unknown>): Promise<string> {
  const root = realpathSync(ws)
  const dir = remotionProjekt(root, p.projekt)
  if (typeof dir !== 'string') return dir.fehler
  // STUDIO: Stimme und Musik aus dem public-Ordner, falls die Timeline sie noch nicht kennt.
  studio.projektTon(task, dir)
  const komposition = typeof p.komposition === 'string' ? p.komposition.trim() : ''
  if (!KOMPOSITION.test(komposition)) return 'komposition fehlt oder enthält Zeichen außer Buchstaben, Ziffern, - und _.'
  const ganz = (x: unknown): number | undefined => (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 1_000_000 ? x : undefined)
  const von = ganz(p.von)
  const bis = ganz(p.bis)
  if (von !== undefined && bis !== undefined && bis < von) return 'bis muss größer oder gleich von sein.'
  // Für Freigabe und Regeln zählt der Befehl ohne Datum; der Dateiname entsteht erst nach der Freigabe.
  const befehl = befehlText(renderArgs(komposition, `out/${komposition}.mp4`, von, bis))
  const rootsProj = { ...roots, cwd: dir }
  // Schon erlaubt: Rendern ist intern (interneFreigaben.ts). Sonst Regel im Projekt („Immer erlauben“) oder für diese Aufgabe.
  const regeln = commandRules(befehl, rootsProj)
  const erlaubt = internesWerkzeug('remotion_rendern') || projectAllows(befehl, proj.allowedCommands, rootsProj) || (!regeln.reason && regeln.rules.length > 0 && regeln.rules.every((r) => grants.has(team, task.id, `regel:${r}`)))
  if (!erlaubt) {
    const immer = !regeln.reason && regeln.rules.length > 0
    const ok = await new Promise<boolean>((done) => {
      const item = attention.add({
        team,
        taskId: task.id,
        ...(task.chatId ? { chatId: task.chatId } : {}),
        kind: 'freigabe',
        title: 'Freigabe für einen Render (Remotion)',
        detail: `Das ${teamDef(team).name}-Team möchte das Remotion-Projekt ${relative(root, dir) || '.'} rendern:\n${befehl}\n\nRemotion führt dabei den Code des Projekts aus. Der Render kann lange dauern, der Fortschritt steht im Chat.${immer ? `\n\n„Immer erlauben“ gilt in diesem Projekt künftig für: ${regeln.rules.map(ruleEntry).join(', ')}` : ''}`,
        actions: [{ id: 'approve', label: 'Einmal erlauben', primary: true }, ...(immer ? [{ id: 'allow-project', label: 'Immer erlauben' }, { id: 'allow-task', label: 'Für diese Aufgabe erlauben' }] : []), { id: 'deny', label: 'Ablehnen' }]
      })
      approvals.set(item.id, {
        team: lane,
        answer: done,
        ...(immer ? { forTask: () => regeln.rules.forEach((r) => grants.grant(team, task.id, `regel:${r}`)) } : {}),
        ...(immer
          ? {
              always: () => {
                const st = loadSettings(SETTINGS_FILE)
                const pr = st.projects.find((x) => x.id === proj.id)
                if (!pr) return
                const entries = regeln.rules.map(ruleEntry)
                pr.allowedCommands = [...new Set([...(pr.allowedCommands ?? []), ...entries])].slice(-80)
                saveSettings(SETTINGS_FILE, st)
                say(team, 'note', 'Master', `Im Projekt ${pr.name} ab jetzt ohne Rückfrage: ${entries.join(', ')}`, task.chatId)
              }
            }
          : {})
      })
      pipeline.pause(lane, 'Wartet auf deine Freigabe im Master.')
    })
    if (!ok) return 'Von Thomas abgelehnt, nicht gerendert.'
  }
  const ausgabe = ausgabeName(komposition, new Date(), (rel) => existsSync(join(dir, rel)))
  const args = renderArgs(komposition, ausgabe, von, bis)
  const start = Date.now()
  let gemeldet = ''
  let studioStufe = ''
  studio.renderStart(task, 'remotion')
  const lauf = starteRemotion({
    cwd: dir,
    args,
    // Projektcode bekommt keine Zugangsdaten, auch nicht die von Claude (wie bei den Projekt-Prüfungen).
    env: checkEnv(agentEnv(process.env)),
    onLine: (line) => {
      const f = remotionFortschritt(line)
      if (!f) return
      // STUDIO: feiner als im Chat (je Prozent).
      const prozent = `${f.phase}-${Math.floor((f.k / f.n) * 100)}`
      if (prozent !== studioStufe) {
        studioStufe = prozent
        const sekS = (Date.now() - start) / 1000
        const restS = f.phase === 'render' && f.k > 0 ? (sekS / f.k) * (f.n - f.k) : 0
        studio.renderFortschritt(task, `${f.phase === 'render' ? 'Rendern' : 'Zusammensetzen'}: Bild ${f.k} von ${f.n}${restS > 30 ? `, noch etwa ${Math.max(1, Math.round(restS / 60))} Min.` : ''}`)
      }
      const stufe = `${f.phase}-${Math.floor((f.k / f.n) * 10)}`
      if (stufe === gemeldet) return
      gemeldet = stufe
      const sek = (Date.now() - start) / 1000
      const rest = f.phase === 'render' && f.k > 0 ? (sek / f.k) * (f.n - f.k) : 0
      say(team, 'note', 'Remotion', `${f.phase === 'render' ? 'Rendern' : 'Zusammensetzen'}: Bild ${f.k} von ${f.n}${rest > 30 ? `, noch etwa ${Math.max(1, Math.round(rest / 60))} Min.` : ''}`, task.chatId)
    }
  })
  if (typeof lauf === 'string') {
    studio.renderEnde(task, false, undefined, lauf)
    return lauf
  }
  remotionLaeufe.set(lane, lauf)
  say(team, 'note', 'Remotion', `Render gestartet: ${komposition} → ${relative(root, join(dir, ausgabe))}`, task.chatId)
  let r: Awaited<RemotionLauf['done']>
  try {
    r = await lauf.done
  } finally {
    if (remotionLaeufe.get(lane) === lauf) remotionLaeufe.delete(lane)
  }
  const datei = join(dir, ausgabe)
  const minuten = Math.max(1, Math.round((Date.now() - start) / 60_000))
  if (r.timedOut || r.code !== 0 || !existsSync(datei)) studio.renderEnde(task, false, undefined, r.timedOut ? 'Abgebrochen nach 3 Stunden' : `Fehlgeschlagen (Code ${r.code})`)
  if (r.timedOut) return `Abgebrochen: Der Render lief länger als 3 Stunden. Verringere Bewegungsunschärfe (samples) oder rendere in Teilen mit von und bis.\nLetzte Ausgabe:\n${r.tail}`
  if (r.code !== 0 || !existsSync(datei)) return `Render fehlgeschlagen (Code ${r.code}) nach ${minuten} Min. Letzte Ausgabe von Remotion:\n${r.tail}`
  const titel = (typeof p.titel === 'string' && p.titel.trim().slice(0, 120)) || komposition
  const card = await board.addFilePath(datei, basename(datei), 'generiert', { title: titel, category: 'Content', tags: ['remotion', 'generiert'], team, only: 'video', note: `Remotion-Render: Komposition ${komposition} im Projekt ${relative(root, dir)}, Datei ${relative(root, datei)}.` })
  if (typeof card === 'string') {
    studio.renderEnde(task, true)
    return `Gerendert (${relative(root, datei)}), aber nicht im Board: ${card}`
  }
  studio.renderEnde(task, true, card.id)
  const vorher = verbesserungFuer(task)
  const vorherRefs = vorher ? board.card(vorher.alt)?.herkunft?.referenzen : undefined
  board.setHerkunft(card.id, { team, projekt: relative(root, dir), ...(vorherRefs ? { referenzen: vorherRefs } : {}), komposition, ...(task.workspace?.worktree && task.workspace.branch ? { branch: task.workspace.branch } : {}), ...(vorher ? { vorgaenger: vorher.alt } : {}) })
  remember(lane, card.id)
  boardChanged()
  return [
    `Gerendert in ${minuten} Min.: Video-Karte ${card.id} (${relative(root, datei)}).`,
    'Nächster Schritt: video_bewerten mit dieser Karte (und der Brief-Karte, falls es einen Brief gibt). clip_import brauchst du dafür nicht.'
  ].join('\n')
}

/** Text eines Briefs (Text- oder Artifact-Karte), oder null. */
function briefText(id: string): { id: string; titel: string; text: string } | null {
  const c = board.cardOrArtifact(id)
  if (!c) return null
  const text = c.kind === 'artifact' && c.artifactId ? (board.artifact(c.artifactId)?.content ?? '') : (c.text ?? '')
  return { id: c.id, titel: c.title, text }
}

/**
 * Werkzeug quellen_belegen: Marketing nennt je Fakt des Briefs Adresse und wörtliches Zitat. BaxOS lädt die Seite,
 * prüft das Zitat und legt eine Übersicht als Karte ab. Der Kritiker liest den Stand bei jeder Bewertung.
 */
async function quellenBelegen(lane: Lane, p: Record<string, unknown>): Promise<string> {
  const team = laneTeam(lane)
  const brief = briefText(typeof p.brief === 'string' ? p.brief.trim() : '')
  if (!brief) return 'brief fehlt oder die Karte gibt es nicht: die Karten-ID des Video-Briefs.'
  const fakten = faktenAusBrief(brief.text)
  const roh = Array.isArray(p.quellen) ? (p.quellen as Record<string, unknown>[]).slice(0, 12) : []
  if (!roh.length) return 'quellen fehlt: je Fakt fakt (F1 …), aussage, url und zitat (wörtlich von der Seite).'
  const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
  const eingaben = roh
    .map((q) => ({ fakt: str(q.fakt, 4).toUpperCase(), aussage: str(q.aussage, 400), url: str(q.url, 600), zitat: str(q.zitat, 600), ...(str(q.herausgeber, 120) ? { herausgeber: str(q.herausgeber, 120) } : {}) }))
    .filter((q) => /^F\d{1,2}$/.test(q.fakt) && q.url)
  if (!eingaben.length) return 'Keine gültigen Einträge: fakt heißt F1, F2 … wie im Brief, url ist die Adresse der Seite.'
  const unbekannt = fakten.length ? eingaben.filter((q) => !fakten.some((f) => f.id === q.fakt)).map((q) => q.fakt) : []
  // Eigener Abruf ohne Sitzung der App (safeFetch in quellen.ts): kein eigenes Netz, Weiterleitungen einzeln geprüft.
  const geprueft = await Promise.all(eingaben.map((q) => pruefeQuelle({}, { ...q, aussage: q.aussage || fakten.find((f) => f.id === q.fakt)?.aussage || '' })))
  const stand = quellen.get(brief.id)
  const alle = quellen.set(brief.id, geprueft)
  const md = quellenMarkdown(brief.titel, fakten, alle)
  const alt = stand.karte ? board.card(stand.karte) : null
  let karte = alt?.id ?? ''
  if (alt?.artifactId && board.addVersion(alt.artifactId, md)) boardChanged()
  else {
    karte = board.saveArtifact(`Quellen: ${brief.titel}`, 'markdown', md, { team, category: 'Marketing' }).card.id
    quellen.set(brief.id, [], karte)
    boardChanged()
  }
  const offen = quellenGrenzen(fakten, alle)
  return [
    ...geprueft.map((q: QuelleEintrag) => `${q.fakt}: ${STATUS_TEXT[q.status]}. ${q.grund}`),
    unbekannt.length ? `Hinweis: ${unbekannt.join(', ')} steht nicht unter FAKTEN im Brief. Der Kritiker prüft nur die Fakten des Briefs.` : '',
    !fakten.length ? 'Hinweis: Der Brief hat keinen Abschnitt FAKTEN mit F1, F2 …. Ergänze ihn mit artifact_update, sonst prüft der Kritiker keine Fakten.' : '',
    offen.length ? `Noch offen: ${offen.length} von ${fakten.length} Fakten. Beleg sie oder lass Content den Satz streichen.` : fakten.length ? 'Alle Fakten des Briefs sind belegt.' : '',
    `Übersicht: Karte ${karte}.`
  ]
    .filter(Boolean)
    .join('\n')
}

/** VERBESSERN: Wünsche von Thomas je Chat (alte Video-Karte, Wünsche, Brief), auf der Platte, damit ein Neustart sie nicht verliert. */
type Verbesserung = { alt: string; wuensche: string; brief?: string; at: string }
const VERBESSERUNGEN_FILE = join(ROOT, 'verbesserungen.json')
let verbesserungenCache: Record<string, Verbesserung> | null = null
function verbesserungen(): Record<string, Verbesserung> {
  verbesserungenCache ??= readJson<Record<string, Verbesserung>>(VERBESSERUNGEN_FILE, {}, { valid: (v): v is Record<string, Verbesserung> => !!v && typeof v === 'object' && !Array.isArray(v) })
  return verbesserungenCache
}
function verbesserungMerken(chatId: string, v: Verbesserung): void {
  // Höchstens 100 Einträge, die ältesten fallen weg.
  const alle = Object.entries({ ...verbesserungen(), [chatId]: v }).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 100)
  verbesserungenCache = Object.fromEntries(alle)
  writeJson(VERBESSERUNGEN_FILE, verbesserungenCache)
}
const verbesserungFuer = (task: Task | null | undefined): Verbesserung | undefined => (task?.chatId ? verbesserungen()[task.chatId] : undefined)

/**
 * „Verbessern lassen“ an einer Video-Karte: neuer Chat beim Team des Videos. Der Kritiker macht aus den Wünschen
 * Änderungen, das Team setzt sie um, rendert neu, und der Kritiker prüft die neue Fassung gegen die Wünsche.
 */
function videoVerbessern(karteId: unknown, wunschRoh: unknown): { chatId: string; team: TeamId } | { fehler: string } {
  const c = typeof karteId === 'string' ? board.card(karteId) : null
  if (!c || !kannVerbessern(c)) return { fehler: 'Verbessern geht nur bei selbst gebauten Videos, nicht bei Vergleichsvideos.' }
  const wuensche = typeof wunschRoh === 'string' ? wunschRoh.trim().slice(0, 2000) : ''
  if (wuensche.length < 3) return { fehler: 'Schreib kurz, was besser werden soll.' }
  const brief = c.herkunft?.brief && board.cardOrArtifact(c.herkunft.brief) ? c.herkunft.brief : undefined
  // REFERENZ: Die Referenz der alten Fassung geht mit, sonst baut das Team die nächste ohne sie.
  const refs = (c.herkunft?.referenzen ?? []).filter((id) => { const r = board.card(id); return !!r && !r.archived })
  const a = verbessernAuftrag(c, wuensche, brief, refs)
  const chat = chats.create(a.team, { title: a.titel })
  verbesserungMerken(chat.id, { alt: c.id, wuensche, ...(brief ? { brief } : {}), at: new Date().toISOString() })
  void send(a.team, a.text, undefined, { cards: a.karten, ...(a.basis ? { basis: a.basis } : {}) }, 'du', chat.id)
  chatsChanged()
  return { chatId: chat.id, team: a.team }
}

/** KRITIKER: Runden (ohne Grenze), Noten je Fassung und letzte Bewertung je Aufgabe. ausfaelle: technische Fehler hintereinander, at: letzte Runde (ms). */
const bewertungen = new Map<string, { runde: number; ausfaelle: number; at?: number; noten: { gesamt: number; karte: string; fehlt: string[] }[]; letzte?: Bewertung; briefId?: string; dauer?: number; wunschGeprueft?: boolean; typ?: Videotyp }>()

/**
 * Werkzeug video_bewerten: Brief aus dem Board, Vergleichsvideos aus der Bibliothek (Karten mit „benchmark“),
 * Lauf des Kritikers im VideoRenderer. Fehlen Seh-Notizen der Vergleichsvideos, startet das Ansehen für die nächste Runde.
 */
async function videoBewerten(lane: Lane, team: TeamId, p: Record<string, unknown>): Promise<string> {
  const task = pipeline.task(lane)
  const key = task?.id ?? `spur-${lane}`
  const stand = bewertungen.get(key) ?? { runde: 0, ausfaelle: 0, noten: [] }
  // RUNDEN: keine Grenze (Thomas, 2026-12-22). Nur wenn der Kritiker mehrmals hintereinander technisch ausfällt, ist Schluss.
  if (stand.ausfaelle >= MAX_AUSFAELLE) return `Der Kritiker ist ${MAX_AUSFAELLE} Mal hintereinander ausgefallen. Liefere die Fassung mit der besten Note und sag Thomas, dass die letzte Fassung nicht bewertet werden konnte${stand.letzte?.safeZone?.ok === false ? ' und die Safe-Zone noch verletzt war' : ''}.`
  const karte = typeof p.karte === 'string' ? p.karte.trim() : ''
  if (!karte) return 'karte fehlt: die ID der Video-Karte (von remotion_rendern oder clip_import).'
  // VERBESSERN: In einem Verbessern-Chat sind die Wünsche von Thomas fest; die alte Karte = Wünsche prüfen.
  const v = verbesserungFuer(task)
  const modus: 'vorher' | 'nachher' | undefined = v ? (karte === v.alt ? 'vorher' : 'nachher') : undefined
  if (modus === 'vorher' && stand.wunschGeprueft) return 'Die Wünsche sind schon geprüft. Setz die Änderungen um, rendere neu und ruf video_bewerten mit der neuen Karte auf.'
  let brief: { titel: string; text: string } | undefined
  let briefId = typeof p.brief === 'string' ? p.brief.trim() : ''
  if (!briefId && v?.brief) briefId = v.brief
  if (briefId) {
    const b = briefText(briefId)
    if (!b) return `Die Brief-Karte ${briefId} gibt es nicht. Gib die Karte des Video-Briefs an (board_search) oder lass brief weg.`
    // Quellen hängen an der Karte, egal ob Karten- oder Artifact-ID übergeben wurde.
    briefId = b.id
    brief = { titel: b.titel, text: b.text.slice(0, 24000) }
  }
  // QUELLEN: Fakten des Briefs brauchen eine bestätigte Quelle, sonst nachbessern.
  const fakten = brief ? faktenAusBrief(brief.text) : []
  const belege = fakten.length ? quellen.get(briefId).eintraege : []
  const quellenTeil = fakten.length ? { text: quellenPrompt(fakten, belege, material), grenzen: quellenGrenzen(fakten, belege) } : undefined
  // KRITIKER-KONTEXT: Ziel des Videos, gewollter Stil (Skill) und Noten der Vorfassung, damit er fair und gleich misst.
  const kontext = kritikerKontext({
    task,
    byId: (x) => pipeline.byId(x),
    ...(brief ? { brief: brief.text } : {}),
    ...(v && modus ? { verbessern: { alt: v.alt, modus } } : {}),
    ...(stand.letzte && (stand.briefId ?? '') === briefId ? { letzte: { bewertung: stand.letzte, runde: stand.runde, ...(stand.dauer !== undefined ? { dauer: stand.dauer } : {}) } } : {}),
    produktionen: () => studio.liste(),
    bewertungText: (id) => { const b = board.card(id)?.herkunft?.bewertung; return b ? briefText(b)?.text : undefined },
    skills
  })
  // VIDEOTYP: bestimmt Maßstab, Messgrenzen, Vergleichsvideos und welche Leitplanken gelten.
  const typ = videotypBestimmen({ ...(kontext.auftrag ? { auftrag: kontext.auftrag } : {}), ...(brief ? { brief: brief.text } : {}) })
  // REFERENZ: Was Thomas diesem Auftrag mitgab, kommt immer zum Kritiker, auch ohne Schlagwort „benchmark“, und steht vorn.
  const altKarte = v ? board.card(v.alt) : null
  const referenz = auftragsReferenzen({
    task,
    byId: (x) => pipeline.byId(x),
    karten: board.cards(),
    ...(v ? { alt: { referenzen: altKarte?.herkunft?.referenzen ?? [], aufgaben: studio.liste().find((x) => x.video?.karte === v.alt || x.bewertung?.karte === v.alt)?.aufgaben.map((a) => a.id) ?? [] } } : {})
  })
  const referenzIds = referenz.videos.filter((id) => id !== karte && id !== v?.alt)
  const auswahl = benchmarkAuswahl(board.cards(), typ)
  const links = auswahl.links
  const ids = [...referenzIds, ...auswahl.videos.filter((id) => !referenzIds.includes(id))].slice(0, MAX_VERGLEICH)
  const vergleich: { id: string; titel: string; notiz: string; bilder: string[]; streifen?: string; dauer?: number; schnitte?: { anzahl: number; mittlererAbstand: number; streuung?: number }; referenz?: boolean }[] = []
  let wartet = 0
  const refWartet: string[] = []
  for (const id of ids) {
    const c = board.card(id)
    const f = watcher.frames(id)
    if (!c || !f) {
      // Noch nicht zerlegt: jetzt ansehen lassen, ist bei der nächsten Bewertung dabei.
      if (c && !watcher.start(id, team)) wartet++
      if (c && referenzIds.includes(id)) refWartet.push(c.title || id)
      continue
    }
    const w = c.watch
    const notiz = (w?.noteId ? vault.read(w.noteId)?.body : '') || w?.summary || ''
    vergleich.push({
      id,
      titel: c.title,
      ...(referenzIds.includes(id) ? { referenz: true } : {}),
      notiz: notiz.slice(0, 1500),
      bilder: dreiBilder(f.frames).map((x) => join(watcher.dir(id), x.file)),
      // Ein Bewegungsstreifen aus der Mitte zeigt Tempo und Bewegung des Reels.
      ...(f.strips.length ? { streifen: join(watcher.dir(id), f.strips[Math.floor(f.strips.length / 2)].file) } : {}),
      ...(f.duration ? { dauer: f.duration } : {}),
      ...(w?.schnitte ? { schnitte: { anzahl: w.schnitte.anzahl, mittlererAbstand: w.schnitte.mittlererAbstand, ...streuungVon(f.schnitte, f.duration) } } : {})
    })
  }
  // REFERENZ: steht im Chat immer vorn, damit Thomas sieht, wenn der Kritiker seine Referenz nicht hatte.
  const refHinweise = [
    refWartet.length ? `Deine Referenz „${refWartet[0]}“ ist noch nicht zerlegt und zählt erst bei der nächsten Bewertung.` : '',
    referenz.fehlt.length ? `Deine Referenz „${referenz.fehlt[0]}“ ist nicht als Video geladen, der Kritiker sieht sie nicht: im Board öffnen und das Video holen.` : '',
  ].filter(Boolean)
  const hinweise = [
    ...refHinweise,
    typ && vergleich.filter((x) => !x.referenz).length < MIN_TYP_VERGLEICH ? `Für den Videotyp ${VIDEOTYPEN[typ].name} hat die Vergleichs-Bibliothek erst ${vergleich.filter((x) => !x.referenz).length} fertige Videos, gut sind ${MIN_TYP_VERGLEICH}: Thomas gibt passenden Videos im Board die Schlagwörter „benchmark“ und „${VIDEOTYPEN[typ].schlagworte[0]}“.` : '',
    !typ && vergleich.length < MIN_VERGLEICH ? `Die Vergleichs-Bibliothek hat erst ${vergleich.length} fertige Videos, gut sind mindestens ${MIN_VERGLEICH}: Thomas legt starke Reels ins Board und gibt ihnen das Schlagwort „benchmark“.` : '',
    wartet ? `${wartet} Vergleichsvideo${wartet === 1 ? ' wird' : 's werden'} gerade angesehen und ${wartet === 1 ? 'ist' : 'sind'} beim nächsten Mal dabei.` : '',
    links.length ? `${links.length} Link-Karte${links.length === 1 ? '' : 'n'} mit „benchmark“ ${links.length === 1 ? 'ist' : 'sind'} noch nicht geladen: im Board öffnen und das Video holen.` : ''
  ].filter(Boolean)
  // Wünsche prüfen (alte Fassung) zählt nicht als Runde.
  const runde = modus === 'vorher' ? stand.runde : stand.runde + 1
  // Änderungen der letzten Runde nur zum selben Brief (die Länge prüft der Renderer).
  const vorher = stand.letzte && stand.dauer !== undefined && (stand.briefId ?? '') === briefId ? { aenderungen: stand.letzte.aenderungen, dauer: stand.dauer } : undefined
  // ERZÄHLER: gesprochener Text für den Kritiker, aus dem Drehbuch der Karte oder den Sprechzeilen dieser Aufgabe.
  const erzaehlerText = sprechtextZu(karte, pipeline.task(lane)?.id)
  // LEITPLANKEN: Regeln und Mindestlatte gehen an den Kritiker.
  const leit = leitplanken.get()
  // PARALLEL: keine Grenze für Kritiker, ab dem fünften gleichzeitigen ein Hinweis im Chat.
  if (videos.kritiker() + 1 >= KRITIKER_WARNUNG) say(team, 'note', 'Master', `Achtung: Jetzt laufen ${videos.kritiker() + 1} Video-Kritiker gleichzeitig. Das geht, dauert aber länger und kostet mehr.`, pipeline.task(lane)?.chatId)
  const r = await videos.bewerten({ karte, ...(brief ? { brief } : {}), vergleich, runde: Math.max(1, runde), ...(vorher ? { vorher } : {}), hinweise, ...(v && modus ? { wuensche: { text: v.wuensche, modus } } : {}), ...(quellenTeil ? { quellen: quellenTeil } : {}), ...(erzaehlerText ? { erzaehler: erzaehlerText } : {}), leitplanken: leitplankenPrompt(leit, 'kritiker', typ), ...(typ ? { typ } : {}), ...kontext })
  // Bis eine Bewertung da ist, gilt der Lauf als Ausfall (eine falsche Karten-ID nicht).
  if (r.dauer !== undefined) bewertungen.set(key, { ...stand, ausfaelle: stand.ausfaelle + 1 })
  if (!r.bewertung) return r.text
  // LEITPLANKEN: Die Mindestlatte entscheidet, ob das Team weiter nachbessert. Keine Sperre der Aufgabe.
  // ABNAHME: was dieser Fassung zur Mindestlatte fehlt. Quellen zählen hier nicht: sie fehlen im Brief, nicht im Video.
  const offeneWuensche = v ? (r.bewertung.wuensche ?? []).filter((x) => x.status === 'offen').map((x) => `Wunsch offen: ${x.wunsch}`) : []
  const noten = modus === 'vorher' ? stand.noten : [...stand.noten, { gesamt: r.bewertung.gesamt, karte, fehlt: [...latteCheck(r.bewertung, leit.latte).fehlt, ...offeneWuensche] }]
  if (modus !== 'vorher') {
    const latte = latteCheck(r.bewertung, leit.latte, quellenTeil ? !quellenTeil.grenzen.length : undefined)
    const n = nachLatte(r.text, r.bewertung, latte.fehlt, r.grenzen ?? [], !!v && (!r.bewertung.wuensche?.length || r.bewertung.wuensche.some((x) => x.status === 'offen')))
    r.bewertung = { ...r.bewertung, urteil: n.urteil }
    const steht = n.urteil === 'fertig' ? '' : stillstandHinweis(noten)
    r.text = steht ? `${n.text}\n${steht}` : n.text
  }
  bewertungen.set(key, { runde, ausfaelle: 0, at: Date.now(), noten, letzte: r.bewertung, briefId, dauer: r.dauer, ...(typ ? { typ } : {}), ...(modus === 'vorher' || stand.wunschGeprueft ? { wunschGeprueft: true } : {}) })
  // STUDIO: Noten, Änderungen und Kontaktbögen.
  if (modus !== 'vorher') studio.bewertung(task, { runde: Math.max(1, runde), gesamt: r.bewertung.gesamt, urteil: r.bewertung.urteil, kriterien: r.bewertung.kriterien, aenderungen: r.bewertung.aenderungen, karte }, r.boegen ?? [])
  // META: Über der Mindestlatte mit Caption und eingeschaltetem „Automatisch planen“ kommt das Video in den Posting-Plan.
  if (modus !== 'vorher') void autoPlanen(karte).catch(() => undefined)
  const kurz = bewertungKurz(r.bewertung, Math.max(1, runde), [...refHinweise, ...(r.referenz ?? []), ...(r.grenzen ?? []).map((g) => (/^Fakt /.test(g) ? g : `Messwert: ${g}`)), ...hinweise.slice(refHinweise.length)].slice(0, 2 + refHinweise.length + (r.referenz?.length ?? 0)), { ...(modus ? { wuensche: modus } : {}), ...(typ ? { typ } : {}) })
  say(team, 'note', 'Kritiker', kurz, task?.chatId)
  // Auch im Chat des Auftraggebers (etwa Marketing): das Ergebnis eines Auftrags ist auf 1500 Zeichen gekürzt.
  if (task?.auftragVon?.chatId) say(task.auftragVon.team, 'note', 'Kritiker', kurz, task.auftragVon.chatId)
  // Die volle Bewertung als eigene Karte (ohne Längengrenze); die Video-Karte nennt sie in einer Zeile.
  const c = board.card(karte)
  let bewertungKarte = ''
  if (c && modus === 'vorher') {
    // Wünsche prüfen: eigene Karte, die alte Fassung behält Notiz und Bewertung.
    bewertungKarte = board.saveArtifact(`Wünsche geprüft: ${c.title}`, 'markdown', r.text, { team, category: 'Motion' }).card.id
    boardChanged()
  } else if (c) {
    bewertungKarte = board.saveArtifact(`Bewertung: ${c.title}`, 'markdown', r.text, { team, category: 'Motion' }).card.id
    const zeile = `Kritiker Runde ${runde}: ${String(r.bewertung.gesamt).replace('.', ',')} von 10, ${r.bewertung.urteil === 'fertig' ? 'fertig' : 'nachbessern'}. Volle Bewertung: Karte ${bewertungKarte}.`
    // Die eigene Notiz der Karte (Quelle, Lizenz) bleibt, frühere Zeilen des Kritikers fallen weg.
    const eigen = (c.note ?? '').split(/\n*Kritiker,? Runde \d/)[0].trimEnd()
    const neu = eigen ? `${eigen.slice(0, Math.max(0, 2000 - zeile.length - 2))}\n\n${zeile}` : zeile
    if (board.update(karte, { note: neu })) boardChanged()
    // VERBESSERN: Team, Brief und Bewertung an der Video-Karte. Das Team bleibt das, das sie gebaut hat
    // (bewertet Marketing nach den Quellen selbst noch einmal, baut trotzdem Content).
    board.setHerkunft(karte, { team: c.herkunft?.team ?? team, ...(briefId ? { brief: briefId } : {}), bewertung: bewertungKarte, ...(referenzIds.length ? { referenzen: referenzIds } : {}), ...(modus === 'nachher' && v ? { vorgaenger: v.alt } : {}) })
  }
  return bewertungKarte ? `${r.text}\nDie volle Bewertung liegt als Karte ${bewertungKarte} im Board, die Video-Karte nennt sie.` : r.text
}

/** ABNAHME: bewertete Bild-Runden je Aufgabe, mit den Änderungen, die der Kritiker zuletzt verlangt hat. */
const bildRunden = new Map<string, { fassungen: Fassung[]; aenderungen: string[]; material: boolean }>()

/** ABNAHME (abnahme.ts): Ist das fertige Bild oder Video gut genug? null = die Aufgabe hat keines geliefert. */
async function abnahme(task: Task, los: () => void): Promise<Abnahme | null> {
  if (!ABNAHME_TEAMS.has(task.team)) return null
  const karten = (task.outputs ?? []).map((o) => board.card(o.cardId)).filter((c): c is Card => !!c)
  const video = abnahmeVideo(karten, task.team)
  const bilder = video ? [] : abnahmeBilder(karten)
  if (!video && !bilder.length) return null
  const lane = laneOf(task)
  const stopp = new Promise<never>((_ok, no) => abnahmeStopps.set(lane, () => no(new Error('Abgebrochen.'))))
  try {
    return await Promise.race([video ? videoAbnahme(task, video, los) : bildAbnahme(task, bilder, los), stopp])
  } finally {
    abnahmeStopps.delete(lane)
  }
}

const abnahmeTitel = (id: string): string => board.card(id)?.title || 'ohne Titel'

async function videoAbnahme(task: Task, video: Card, los: () => void): Promise<Abnahme | null> {
  // Hat das Team die letzte Fassung nicht selbst bewerten lassen, holt BaxOS das nach.
  if (!bewertungen.get(task.id)?.noten.some((n) => n.karte === video.id)) {
    los()
    const text = await videoBewerten(laneOf(task), task.team, { karte: video.id, brief: bewertungen.get(task.id)?.briefId ?? video.herkunft?.brief })
    if (!bewertungen.get(task.id)?.noten.some((n) => n.karte === video.id)) throw new Error(text.split('\n')[0].slice(0, 300))
  }
  const b = bewertungen.get(task.id)!
  return abnahmeUrteil({
    art: 'video',
    fassungen: b.noten.map((n) => ({ gesamt: n.gesamt, karten: [n.karte], fehlt: n.fehlt })),
    ziel: leitplanken.get().latte.gesamt,
    aenderungen: (b.letzte?.aenderungen ?? []).map((a) => `${a.zeit}: ${a.was}`),
    titel: abnahmeTitel
  })
}

/** Bild verkleinert in den Ordner des Kritikers legen. Was Electron nicht lesen kann, geht unverändert hinein. */
function bildFuerKritik(quelle: string, ordner: string, name: string): string {
  const im = nativeImage.createFromPath(quelle)
  const ziel = join(ordner, `${name}${im.isEmpty() ? extname(quelle).toLowerCase() : '.png'}`)
  if (im.isEmpty()) copyFileSync(quelle, ziel)
  else {
    const { width, height } = im.getSize()
    const faktor = Math.min(1, 1600 / Math.max(width, height))
    writeFileSync(ziel, (faktor < 1 ? im.resize({ width: Math.round(width * faktor), height: Math.round(height * faktor), quality: 'best' }) : im).toPNG())
  }
  return ziel
}

async function bildAbnahme(task: Task, bilder: Card[], los: () => void): Promise<Abnahme | null> {
  const ziel = leitplanken.get().latte.gesamt
  const stand = bildRunden.get(task.id) ?? { fassungen: [], aenderungen: [], material: false }
  const gesehen = new Set(stand.fassungen.flatMap((f) => f.karten))
  const neu = bilder.filter((c) => !gesehen.has(c.id) && existsSync(join(board.assets, c.asset!))).slice(-ABNAHME_BILDER)
  if (neu.length) {
    los()
    // Referenzen stehen in der Nachricht von Thomas: bei einem Auftrag an ein anderes Team in der obersten Aufgabe.
    const oben = pipeline.byId(obersterAuftraggeber(task.id, (x) => pipeline.byId(x)) ?? task.id) ?? task
    const refs = [
      ...referenzKartenIds(oben.text).flatMap((id) => {
        const c = board.card(id)
        const datei = c?.kind === 'image' ? c.asset : c?.poster
        return c && datei && !neu.includes(c) ? [{ datei: join(board.assets, datei), titel: c.title }] : []
      }),
      ...parseAttachmentSection(oben.text).filter((f) => fileKind(f.name) === 'bild').map((f) => ({ datei: f.path, titel: f.name }))
    ].filter((x) => existsSync(x.datei) && !/\.svg$/i.test(x.datei)).slice(0, ABNAHME_REFERENZEN)
    const ordner = join(WORK_DIR, 'abnahme', `${task.id}-${stand.fassungen.length + 1}`)
    mkdirSync(ordner, { recursive: true })
    try {
      const auftrag = [...new Set([oben, task].map((t) => textMitAenderungen(t.original ?? ownText(t.text), t.aenderungen)))].join('\n\n')
      const prompt = bildAbnahmePrompt({
        auftrag,
        bilder: neu.map((c, i) => ({ datei: bildFuerKritik(join(board.assets, c.asset!), ordner, `bild-${i + 1}`), titel: c.title })),
        referenzen: refs.map((x, i) => ({ datei: bildFuerKritik(x.datei, ordner, `referenz-${i + 1}`), titel: x.titel })),
        ...(stand.aenderungen.length ? { vorher: stand.aenderungen } : {})
      })
      const u = parseBildAbnahme(await kritikLauf(ordner, BILD_ABNAHME_SYSTEM, prompt))
      if (!u) throw new Error('Die Antwort des Kritikers war nicht lesbar.')
      stand.material = u.zwischenstand
      stand.aenderungen = u.aenderungen
      stand.fassungen.push({ gesamt: u.gesamt, karten: neu.map((c) => c.id), fehlt: u.gesamt >= ziel ? [] : [u.fehlt || `Gesamtnote ${u.gesamt} statt ${ziel}`] })
      bildRunden.set(task.id, stand)
    } finally {
      rmSync(ordner, { recursive: true, force: true })
    }
  }
  if (!stand.fassungen.length || stand.material) return null
  return abnahmeUrteil({ art: 'bild', fassungen: stand.fassungen, ziel, aenderungen: stand.aenderungen, titel: abnahmeTitel })
}

/** Arbeit an ein anderes Team: neuer Chat und sofort los (neuerAuftrag.ts), für auftrag_an_team und Übergaben. */
const auftragStart: AuftragStart = {
  create: (team, title) => chats.create(team, { title }),
  send: (team, text, options, chatId) => void send(team, text, undefined, options, 'auftrag', chatId)
}

/** Werkzeug auftrag_an_team: Auftrag anlegen und im anderen Team sofort starten. */
function auftragAnTeam(lane: Lane, p: Record<string, unknown>): string {
  const parent = pipeline.task(lane)
  // ABLAGE: Aufgaben in der Ablage ihres Teams dürfen warten (Projekt aus den Einstellungen, auch für ältere Aufgaben).
  const ok = auftragPruefen(parent, p, TEAMS, { ablage: (id) => !!loadSettings(SETTINGS_FILE).projects.find((x) => x.id === id)?.ablage })
  if (typeof ok === 'string') return ok
  const task = parent!
  const karten = [...new Set(ok.karten.map((id) => board.cardOrArtifact(id)?.id).filter((id): id is string => !!id))]
  // VORAUSSETZUNGEN: Ein Auftrag an Content mit Erzähler geht erst nach der Prüfung raus, ihr Ergebnis reist mit.
  const kartenText = karten.map((id) => { const c = board.cardOrArtifact(id); return c ? `${c.title}\n${c.note}\n${c.text ?? ''}` : '' }).join('\n')
  const auftragsText = `${ok.aufgabe}\n${ok.zusammenhang ?? ''}\n${kartenText}`
  const pruefung = pruefungen.get(task.id)
  const halt = auftragFreiFuerErzaehler({ ziel: ok.ziel.id, text: auftragsText, ...(pruefung ? { pruefung } : {}) })
  // ENTSCHLACKT: Ohne Prüfung geht der Auftrag trotzdem raus, der Hinweis reist mit.
  const haltHinweis = halt ? halt.replace(/^Nicht übergeben: /, 'Hinweis von BaxOS: ').replace(/ Dann den Auftrag noch einmal geben\./, '') : ''
  const zusammenhang = [ok.zusammenhang, ok.ziel.id === 'content' && pruefung && ERZAEHLER.test(auftragsText) ? pruefungText(pruefung) : '', haltHinweis].filter(Boolean).join('\n\n') || undefined
  const vonChat = (task.chatId && chats.get(task.chatId)?.title) || teamDef(task.team).name
  const nr = `A${(task.auftraege?.length ?? 0) + 1}`
  const chat = neuerAuftrag(auftragStart, ok.ziel.id, ok.aufgabe, (c) => {
    const item: TeamAuftrag = { nr, team: ok.ziel.id, chatId: c.id, aufgabe: ok.aufgabe, ...(zusammenhang ? { zusammenhang } : {}), ...(karten.length ? { karten } : {}), state: 'laeuft', seit: new Date().toISOString() }
    pipeline.setOrders(task.id, [...(task.auftraege ?? []), item])
    say(task.team, 'note', 'Master', `Auftrag ${nr} an das ${ok.ziel.name}-Team: ${ok.aufgabe}`, task.chatId)
    if (task.chatId) pipeline.useChat(task.id, c.id)
    return {
      text: auftragText({ von: teamDef(task.team), an: ok.ziel, vonChat, nr, aufgabe: ok.aufgabe, zusammenhang: zusammenhang ?? '' }),
      options: { cards: karten, auftragVon: { taskId: task.id, nr, team: task.team, ...(task.chatId ? { chatId: task.chatId } : {}) } }
    }
  })
  chatsChanged()
  return `Auftrag ${nr} läuft beim ${ok.ziel.name}-Team (Chat „${chat.title}“). Arbeite weiter an allem, was nicht davon abhängt. Beende dann deinen Lauf mit einem kurzen Zwischenstand: was fertig ist und was vom Auftrag abhängt. BaxOS setzt dich mit dem Ergebnis in dieser Sitzung fort, danach machst du den Auftrag fertig.${ok.hinweis ? `\n${ok.hinweis}` : ''}`
}

/** Stand eines Auftrags nachziehen, wenn sich die Aufgabe im anderen Team ändert; ist alles da, geht es weiter. */
function syncAuftrag(child: Task): void {
  const von = child.auftragVon
  const parent = von ? pipeline?.byId(von.taskId) : null
  const prev = parent?.auftraege?.find((i) => i.nr === von?.nr)
  if (!von || !parent?.auftraege || !prev) return
  // Startete das Kind, obwohl niemand mehr wartet (Auftraggeber endete währenddessen): gleich wieder anhalten.
  if (prev.state !== 'laeuft' && !prev.taskId) {
    const parentId = parent.id
    queueMicrotask(() => kindBeenden(parentId, { ...prev, taskId: child.id }, 'Auf diesen Auftrag wartet niemand mehr.'))
    return
  }
  // Wartet das Kind selbst auf das 3D-Team, zählt das wie Arbeit: es hat eigene Fristen und macht danach selbst weiter.
  if (prev.state === 'laeuft' && (kindArbeitet(child) || wartetAufAuftrag(child))) auftragAktiv.set(`${parent.id}:${prev.nr}`, Date.now())
  let next = auftragMitKind(prev, child)
  // Hält das Kind an einer Entscheidung von Thomas (Fehler, Prüfung nicht bestanden): einmal im Chat des Auftraggebers sagen.
  const base = next ?? prev
  const halt = base.state === 'laeuft' ? kindHaelt(child) : null
  if ((halt ?? undefined) !== base.hinweis) {
    const { hinweis: _alt, ...rest } = base
    next = halt ? { ...rest, hinweis: halt } : rest
    if (halt) {
      const was = { fehler: 'Fehler. Im Master: erneut versuchen oder verwerfen', eskaliert: 'Prüfung nicht bestanden. Im Master: nochmal, übernehmen oder verwerfen', freigabe: 'wartet auf deine Freigabe im Master', angehalten: 'angehalten. Dort fortsetzen oder verwerfen' }[halt]
      const dort = chats.get(prev.chatId)?.title ?? 'Auftrag'
      say(parent.team, 'note', 'Master', `Auftrag ${prev.nr} hängt beim ${teamDef(prev.team).name}-Team (Chat „${dort}“): ${was}. Ohne Entscheidung macht diese Aufgabe nach ${Math.round(WARTEN_MAX_MS / 60_000)} Minuten ohne das Ergebnis weiter.`, parent.chatId)
      // Kette: Arbeitet der Auftraggeber selbst für ein anderes Team, sieht auch dessen Chat den Halt (sonst nur „Wartet“).
      const oben = parent.auftragVon
      if (oben?.chatId) say(oben.team, 'note', 'Master', `Auftrag ${oben.nr} hängt eine Stufe weiter: das ${teamDef(parent.team).name}-Team wartet auf das ${teamDef(prev.team).name}-Team (Chat „${dort}“), ${was}.`, oben.chatId)
    }
  }
  if (!next) return
  const c = next
  pipeline.setOrders(parent.id, parent.auftraege.map((i) => (i.nr === von.nr ? c : i)))
  // Nur beim Wechsel weg von „läuft“ melden (nicht erneut, wenn ein spät gestartetes Kind nachgetragen wird).
  if (prev.state === 'laeuft' && c.state !== 'laeuft') {
    const karten = c.ergebnisKarten?.length ? ` Karten: ${c.ergebnisKarten.join(', ')}.` : ''
    say(parent.team, 'note', 'Master', `Auftrag ${c.nr} vom ${teamDef(c.team).name}-Team: ${{ fertig: 'fertig', abgelehnt: 'nicht erledigt', rueckfrage: 'Rückfrage', zeit: 'keine Antwort', laeuft: '' }[c.state]}.${karten}`, parent.chatId)
    if (child.chatId && c.state === 'fertig') say(child.team, 'note', 'Master', `Ergebnis geht an das ${teamDef(parent.team).name}-Team zurück.`, child.chatId)
  }
  continueIfReady(parent.id)
}

/** Aufgaben, deren Fortsetzung schon eingereiht ist (der Minuten-Abgleich reiht sonst bei belegter Spur jede Minute nach). */
const continuePending = new Set<string>()

/** Wartet die Aufgabe nicht mehr auf laufende Aufträge, setzt sie in ihrer Spur fort. */
function continueIfReady(taskId: string): void {
  const t = pipeline.byId(taskId)
  if (!t?.auftragWarten || naechsterSchritt(t.auftraege) === 'warten' || continuePending.has(t.id)) return
  continuePending.add(t.id)
  enqueueLaneJob(t, () => {
    continuePending.delete(t.id)
    return pipeline.continueOrders(t.id)
  })
}

/** Jede Minute und nach dem Start: Kinder abgleichen, zu lange Wartende ohne Ergebnis fortsetzen. */
function checkWaiting(): void {
  if (!pipeline) return
  const queued = queue.all()
  for (const t of pipeline.waitingForOrders()) {
    for (const i of t.auftraege ?? []) {
      if (i.state !== 'laeuft') continue
      const child = i.taskId ? pipeline.byId(i.taskId) : null
      if (child) syncAuftrag(child)
      // Eingereiht zählt wie Arbeit: der Auftrag startet, sobald das andere Team frei ist (Obergrenze gilt trotzdem).
      else if (queued.some((q) => q.options?.auftragVon?.taskId === t.id && q.options.auftragVon.nr === i.nr)) auftragAktiv.set(`${t.id}:${i.nr}`, Date.now())
    }
    const now = pipeline.byId(t.id)
    const before = now?.auftraege ?? []
    // Kette: Gab das Kind selbst einen Auftrag (3D-Clip), gilt die längere Obergrenze.
    // RUNDEN: Die Obergrenze zählt ab der letzten Kritikerrunde, sonst verliert Marketing ein Video, das noch besser wird.
    const rundenZeit = (i: TeamAuftrag): number => Math.max(0, ((i.taskId ? bewertungen.get(i.taskId)?.at : undefined) ?? 0) - Date.parse(i.seit))
    const grenze = (i: TeamAuftrag): number => (i.taskId && pipeline.byId(i.taskId)?.auftraege?.length ? WARTEN_KETTE_MS : WARTEN_GESAMT_MS) + rundenZeit(i)
    const late = now ? abgelaufen(before, Date.now(), (id) => (id ? (pipeline.byId(id)?.status ?? 'unbekannt') : 'noch nicht gestartet'), (i) => auftragAktiv.get(`${t.id}:${i.nr}`), grenze) : null
    if (late) {
      pipeline.setOrders(t.id, late)
      say(t.team, 'note', 'Master', 'Ein Auftrag an ein anderes Team kam nicht rechtzeitig zurück. Die Aufgabe macht ohne ihn weiter.', t.chatId)
      // Auf das Ergebnis wartet niemand mehr: das andere Team hört auf (kein Render für niemanden).
      for (const i of late) if (i.state === 'zeit' && before.find((b) => b.nr === i.nr)?.state === 'laeuft') kindBeenden(t.id, i, 'Das auftraggebende Team wartet nicht mehr auf das Ergebnis.')
    }
    continueIfReady(t.id)
  }
}

// REMOTE: Cloud-Ergebnisse (remote.ts) laufen als Fortsetzung in der Spur ihrer Aufgabe (enqueueLaneJob).
let remoteHub: RemoteHub | null = null
/** PARALLEL: Einrichtung des BaxOS-Klons, immer nur einmal zur Zeit. */
const baxosSetup = new Serial()

/** Klon eines Teams mit festem Repo (BaxOS, Roblox) sicherstellen. '' oder ein Satz, was fehlt. */
const teamKlon = (ziel: { team: TeamId; repo: string; name: string }): Promise<string> =>
  baxosSetup.run(`klon:${ziel.team}`, () =>
    ensureBaxosProject(
      {
        projects: () => loadSettings(SETTINGS_FILE).projects,
        save: (list) => saveSettings(SETTINGS_FILE, { ...loadSettings(SETTINGS_FILE), projects: list }),
        exists: (path) => existsSync(path),
        clone: (repo) => projects.connectRepo(repo, githubToken()),
        hasToken: !!githubToken()
      },
      ziel
    )
  )

/** ROBLOX-ANSICHT: „In Studio öffnen“ im Roblox-Team. Nur main aus dem festen Repo, die Bauskripte laufen auf diesem Rechner. */
const robloxAnsicht = new RobloxAnsicht({
  dir: join(ROOT, 'roblox'),
  platform: process.platform,
  arch: process.arch,
  fetch: (u, init) => net.fetch(u, init),
  projekt: async () => {
    const fehlt = await teamKlon({ team: ROBLOX_TEAM, repo: ROBLOX_REPO, name: 'Roblox' })
    if (fehlt) return fehlt
    const p = activeProject(ROBLOX_TEAM)
    await repoNachtragen(p)
    if (!p || !repoErlaubt(ROBLOX_TEAM, p.repo)) return `Das Roblox-Team arbeitet nicht in ${ROBLOX_REPO}. Verbinde das Repo unter Verbindungen.`
    const abw = await repoAbweichung(p)
    return abw || { path: p.path, name: ROBLOX_REPO.split('/')[1], branch: p.defaultBranch }
  },
  holen: async (path, branch) => {
    await projects.fetchTarget(path, branch, githubToken())
    return projects.stand(path, branch)
  },
  archiv: (path, sha, ziel) => projects.archiv(path, sha, ziel),
  exec: execCheck,
  env: () => checkEnv(agentEnv(process.env)),
  oeffnen: (datei) => shell.openPath(datei),
  geaendert: (z) => win?.webContents.send('roblox:ansichtGeaendert', z)
})

/** Profile der Teams für die Verteilung: Schwerpunkt, Skills, Titel der jüngsten Chats. */
function teamProfiles(): TeamProfile[] {
  const all = chats.all()
  return TEAMS.map((t) => ({
    team: t.id,
    focus: t.focus,
    skills: skills.list(t.id).map((x) => ({ name: x.name, description: x.description })),
    titles: all
      .filter((c) => c.team === t.id && c.title !== 'Neuer Chat')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 10)
      .map((c) => c.title)
  }))
}

/** Ein Aufruf des kleinen Modells für Hintergrundarbeiten, nacheinander im System-Prozess. */
function systemAsk(role: 'categorizer', system: string, prompt: string): Promise<string> {
  const run = systemQueue.then(() => runStep('system', { role, model: loadSettings(SETTINGS_FILE).models.analyzer, system, prompt, tools: false, stream: false }))
  systemQueue = run.then(
    () => undefined,
    () => undefined
  )
  return run.then((r) => r.text)
}

// ── ZWISCHENFRAGE: Fragen an den Master, während eine Aufgabe läuft ─────────────

/** Fragen laufen nacheinander im eigenen Prozess „frage“, nie hinter Lern- oder Ordnungsjobs. */
let frageQueue: Promise<void> = Promise.resolve()

/**
 * VORGABEN: Änderung an die laufende Aufgabe. Lässt sie sich unterbrechen, hält sie kurz an und geht in derselben
 * Sitzung mit der Änderung weiter (aenderungWeiter). Sonst (Cloud, wartet auf ein anderes Team, schon fertig) geht
 * die Änderung als nächste Nachricht in diesen Chat. Rückgabe: Satz für die Antwort des Masters.
 */
function aenderungAnTeam(chatId: string, taskId: string, text: string): string {
  const t = pipeline.byId(taskId)
  // Wie beim Anhalten: nur die Aufgabe, die gerade in der Spur dieses Chats arbeitet, nie eine andere.
  const lane = t ? laneOfChat(t.team, chatId) : undefined
  if (t && lane && pipeline.task(lane)?.id === t.id && pipeline.aendern(t.id, text)) {
    // Läuft gerade ein Agent, bricht er ab; sonst greift die Änderung vor dem nächsten Schritt.
    laufAbbrechen(lane)
    tokenFrageSchliessen(lane)
    return 'Ich mache gleich damit weiter.'
  }
  // Wartet die Aufgabe auf andere Teams, geht die Änderung mit, sobald sie zurück sind (nicht als zweite Aufgabe daneben).
  if (t && pipeline.aendernNachAuftraegen(t.id, text)) return 'Ist gemerkt. Ich warte noch auf ein anderes Team und mache danach mit deiner Änderung weiter.'
  // In der Cloud lässt sich die Aufgabe nicht unterbrechen; eine zweite Aufgabe daneben würde doppelt arbeiten.
  if (t?.status === 'cloud') return 'Die Aufgabe läuft gerade in der Cloud und lässt sich dort nicht ändern. Schick die Änderung als Auftrag, sobald das Ergebnis da ist.'
  const team = chats.get(chatId)?.team
  if (!team) return 'Ich konnte die Änderung keinem Team zuordnen.'
  // „move“: die Nachricht steht schon im Chat (als Nachricht an den Master), sie wird nicht doppelt gezeigt.
  void send(team, text, undefined, {}, 'move', chatId)
  return t && !['freigegeben', 'verworfen', 'fehler', 'eskaliert'].includes(t.status) ? 'Die Aufgabe lässt sich gerade nicht unterbrechen. Die Änderung steht als nächste Nachricht in diesem Chat und startet danach.' : 'Die Aufgabe war schon fertig. Die Änderung läuft als neue Nachricht in diesem Chat.'
}

/**
 * Nachricht an den Master zur jüngsten Aufgabe eines Chats. Sie steht sofort im Chat. Der Master entscheidet mit
 * einem Aufruf des kleinen Modells: eine Frage beantwortet er (die Aufgabe läuft ungestört weiter), eine Änderung
 * gibt er an das Team (aenderungAnTeam). Mit art 'aenderung' geht sie ohne Modell direkt ans Team.
 * Rückgabe: Fehlersatz oder ''.
 */
function zwischenfrage(chatId: string, text: string, art?: 'aenderung'): string {
  const frage = text.trim().slice(0, FRAGE_MAX)
  if (!frage) return ''
  const task = pipeline.byChat(chatId)
  if (!task) return 'In diesem Chat läuft noch keine Aufgabe. Schick die Nachricht als Auftrag.'
  if (art === 'aenderung') {
    sayTo(chatId, 'user', '', frage, { frage: true, aenderung: true })
    sayTo(chatId, 'assistant', 'Master', aenderungAnTeam(chatId, task.id, frage), { frage: true })
    return ''
  }
  const gestellt = sayTo(chatId, 'user', '', frage, { frage: true })
  const antworten = async (): Promise<void> => {
    // Lagebild zum Zeitpunkt der Antwort, ohne die eigene Frage (die steht im Prompt).
    const t = pipeline.byId(task.id) ?? task
    const bild = lagebild(t, aktivitaet.get(t.id), chats.messages(chatId).filter((m) => m.id !== gestellt.id))
    let timer: ReturnType<typeof setTimeout> | undefined
    const frist = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        workers.get('frage')?.postMessage({ type: 'cancel' } satisfies WorkerRequest)
        reject(new Error('Die Antwort hat zu lange gedauert.'))
      }, ANTWORT_MS)
    })
    try {
      const r = await Promise.race([runStep('frage', { role: 'orchestrator', model: loadSettings(SETTINGS_FILE).models.analyzer, system: FRAGE_SYSTEM, prompt: fragePrompt(frage, bild), tools: false, stream: false }), frist])
      const u = masterUrteil(r.text, frage)
      // VORGABEN: Der Master gibt Änderungen an das Team, statt sie nur zu kommentieren.
      if (u.art === 'aenderung' && u.aenderung) {
        // Die Fassung des Masters geht mit dem Wortlaut von Thomas ans Team: Prüfung und Kritik messen am Original.
        const weiter = aenderungAnTeam(chatId, t.id, aenderungMitWortlaut(u.aenderung, frage))
        sayTo(chatId, 'assistant', 'Master', `${u.antwort ? `${u.antwort}\n\n` : ''}Übernommen: „${u.aenderung}“\n${weiter}\n\n${statusZeile(pipeline.byId(t.id) ?? t)}`, { frage: true })
        return
      }
      sayTo(chatId, 'assistant', 'Master', `${u.antwort || 'Dazu kann ich aus dem Stand der Aufgabe nichts sagen.'}\n\n${statusZeile(pipeline.byId(t.id) ?? t)}`, { frage: true })
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      sayTo(chatId, 'assistant', 'Master', `Ich konnte gerade nicht antworten (${why.slice(0, 160)}). Die Aufgabe läuft davon unberührt weiter.\n\n${statusZeile(pipeline.byId(t.id) ?? t)}`, { frage: true })
    } finally {
      clearTimeout(timer)
    }
  }
  const run = frageQueue.then(antworten)
  frageQueue = run.catch(() => undefined)
  return ''
}

/** Erste Zeile im verteilten Chat: wer verteilt hat und warum. */
function routedLine(chatId: string, team: TeamId, r: { by: 'regel' | 'modell' | 'du'; reason: string }): void {
  const m = sayTo(chatId, 'note', 'Master', `${teamDef(team).name}, ${r.reason}`)
  chats.update(chatId, { routed: { ...r, messageId: m.id } })
}

/** „Neuer Chat“: mit Team oder über den Master, der das Team wählt. */
function newChat(text: string, target: ChatTarget): NewChatResult {
  const t = text.trim().slice(0, 20000)
  if (target !== 'master') {
    const c = chats.create(target, t ? { title: t } : {})
    if (t) void send(target, t, undefined, {}, 'du', c.id)
    return { chatId: c.id, team: target }
  }
  if (!t) return { chatId: '', error: 'Schreib, was zu tun ist. Der Master wählt dann das Team.' }
  const profiles = teamProfiles()
  const quick = ruleRoute(t, profiles)
  if (quick) {
    const c = chats.create(quick.team, { title: t })
    routedLine(c.id, quick.team, quick)
    void send(quick.team, t, undefined, {}, 'du', c.id)
    return { chatId: c.id, team: quick.team }
  }
  // Unklar ohne Modell: genau ein Aufruf, bis dahin wartet der Auftrag im Chat.
  const c = chats.create(undefined, { title: t, pending: t, routing: true })
  void route(t, profiles, (system, prompt) => systemAsk('categorizer', system, prompt)).then((r) => (r ? assignChat(c.id, r.team, r) : askTeam(c.id)))
  return { chatId: c.id, routing: true }
}

/** Der Master weiß es nicht: der Chat fragt mit Team-Chips, im Master steht eine Rückfrage. */
function askTeam(chatId: string): void {
  const c = chats.update(chatId, { routing: undefined })
  if (!c) return
  sayTo(chatId, 'note', 'Master', 'Welches Team soll das machen?')
  attention.add({ team: 'assistenz', chatId, kind: 'rueckfrage', title: 'Welches Team soll das machen?', detail: `„${(c.pending ?? '').slice(0, 300)}“`, actions: TEAMS.map((x) => ({ id: `team:${x.id}`, label: x.name })) })
}

/** Team für einen Chat ohne Team festlegen und den wartenden Auftrag starten. */
function assignChat(chatId: string, team: TeamId, r: Pick<Route, 'reason'> & { by: Route['by'] | 'du' }): string {
  const c = chats.get(chatId)
  if (!c) return 'Den Chat gibt es nicht mehr.'
  if (c.team) return moveChat(chatId, team)
  chats.update(chatId, { team, routing: undefined, pending: undefined })
  attention.resolveWhere((i) => i.chatId === chatId && i.kind === 'rueckfrage', `team:${team}`)
  routedLine(chatId, team, r)
  if (c.pending) void send(team, c.pending, undefined, {}, 'du', chatId)
  return ''
}

/**
 * „Anderes Team“: vor Beginn der Ausführung wandern Chat und Aufgabe ins andere Team (eine laufende Planung
 * wird abgebrochen). Danach bricht es die Aufgabe ab und startet sie im anderen Team neu. Der Verlauf bleibt.
 */
function moveChat(chatId: string, team: TeamId): string {
  const c = chats.get(chatId)
  if (!c) return 'Den Chat gibt es nicht mehr.'
  if (!c.team) return assignChat(chatId, team, { by: 'du', reason: 'von dir gewählt' })
  if (c.team === team) return ''
  const from = c.team
  const task = pipeline.byChat(chatId)
  const running = !!task && pipeline.task(laneOf(task))?.id === task.id && busy.has(laneOf(task))
  const plan = planMove(task, queue.all().filter((q) => q.chatId === chatId), running)
  for (const id of plan.unqueue) queue.take(id)
  if (plan.abort) {
    pipeline.abort(plan.abort)
    laufAbbrechen(task ? laneOf(task) : from)
    tokenFrageSchliessen(task ? laneOf(task) : from)
  }
  if (plan.discard) pipeline.discard(plan.discard, plan.started ? 'Abgebrochen, startet im anderen Team neu.' : 'Ins andere Team verschoben.')
  chats.update(chatId, { team, routed: undefined })
  routedLine(chatId, team, { by: 'du', reason: plan.started ? 'von dir gewählt, neu gestartet' : 'von dir gewählt' })
  for (const x of plan.texts) void send(team, x.text, undefined, x.options, 'move', chatId)
  return ''
}

/** Menüleiste: jeder Bereich hat einen Menüpunkt und ein Tastenkürzel, Einstellungen liegen im App-Menü. */
function buildMenu(): void {
  const go = (label: string, command: string, accelerator?: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => win?.webContents.send('menu:command', command) })
  const mac = process.platform === 'darwin'
  const settings = go('Einstellungen …', 'connections', 'CmdOrCtrl+,')
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ label: 'BaxOS', submenu: [{ role: 'about' }, { type: 'separator' }, settings, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] } as MenuItemConstructorOptions] : []),
    { label: 'Datei', submenu: [go('Neuer Chat', 'new-chat', 'CmdOrCtrl+N'), { type: 'separator' }, ...(mac ? [] : [settings, { type: 'separator' } as MenuItemConstructorOptions]), mac ? { role: 'close' } : { role: 'quit' }] },
    { label: 'Bearbeiten', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: 'Darstellung',
      submenu: [go('Befehlspalette', 'palette', 'CmdOrCtrl+K'), go('Seitenleiste ein- oder ausblenden', 'sidebar', 'CmdOrCtrl+B'), { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { label: 'Ansicht neu laden', accelerator: 'CmdOrCtrl+Shift+R', click: () => win?.webContents.reload() }, { role: 'togglefullscreen' }]
    },
    {
      label: 'Gehe zu',
      submenu: [
        go('Übersicht', 'overview', 'CmdOrCtrl+Shift+H'),
        go('Master', 'master', 'CmdOrCtrl+0'),
        // Ziffern 1 bis 5 für die ersten Teams (6 bis 9 sind belegt), weitere Teams mit Umschalt und Anfangsbuchstabe.
        ...TEAMS.map((t, i) => go(`${t.name}-Team`, t.id, i < 5 ? `CmdOrCtrl+${i + 1}` : t.id === 'baxos' ? 'CmdOrCtrl+Shift+B' : undefined)),
        { type: 'separator' },
        go('Claude-App', 'claude', 'CmdOrCtrl+6'),
        go('Referenz-Board', 'board', 'CmdOrCtrl+7'),
        go('Bilder', 'images', 'CmdOrCtrl+8'),
        go('Motion', 'motion', 'CmdOrCtrl+9'),
        go('Gedächtnis', 'memory', 'CmdOrCtrl+Shift+G'),
        go('Termine', 'termine', 'CmdOrCtrl+Shift+T'),
        go('Skills und Lernen', 'skills', 'CmdOrCtrl+Shift+L'),
        go('Verbindungen', 'connections:verbindungen')
      ]
    },
    { label: 'Fenster', submenu: [{ role: 'minimize' }, { role: 'zoom' }] }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#1c1d20',
    icon: fensterIcon(app.getAppPath(), process.platform),
    // Keine eigene Titelleiste: die Tab-Leiste der App ersetzt sie, die Fensterknöpfe zeichnet das System darüber.
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { color: '#0e0e12', symbolColor: '#d8d8de', height: 44 } }),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true
    }
  })
  // Das Icon gilt auch nach einem Update aus der App (das die .exe und die .app nicht ändert).
  const leiste = taskleiste(app.getAppPath(), process.platform, app.isPackaged, process.execPath)
  if (leiste) {
    app.setAppUserModelId(APP_ID)
    win.setAppDetails(leiste)
  }
  if (process.platform === 'darwin') app.dock?.setIcon(logoPfad(app.getAppPath()))
  // Der eingebettete Claude-Tab darf nur claude.ai laden und bekommt keine BaxOS-Rechte.
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    delete prefs.preload
    prefs.nodeIntegration = false
    prefs.contextIsolation = true
    // Einzige Ausnahme: die Aufnahme für den spielbaren Import. Abgeschottet (sandbox), ohne Node, ohne IPC;
    // sie läuft nur in Artifact-Rahmen (claudeusercontent.com) und merkt sich dort Nachrichten und Blobs.
    if (existsSync(CLAUDE_RECORDER)) {
      prefs.preload = CLAUDE_RECORDER
      prefs.sandbox = true
      prefs.nodeIntegrationInSubFrames = true
    }
    if (!params.src.startsWith('https://claude.ai/')) event.preventDefault()
  })
  // Spielbare Artifacts bleiben bei sich: kein Laden fremder Seiten im Rahmen, auch nicht per location.href.
  win.webContents.on('will-frame-navigate', (event) => {
    const chain: string[] = []
    for (let f: Electron.WebFrameMain | null = event.frame; f; f = f.parent) chain.push(f.url)
    if (!playNavigationAllowed(chain, event.url)) event.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  fensterRettung(win, { protokoll: absturzProtokoll, fragen: (w, o) => dialog.showMessageBox(w, o) })
  // Das Fenster ist geladen: ein gerade eingesetztes Update gilt (sonst nimmt der nächste Start es zurück).
  win.webContents.once('did-finish-load', () => updater?.confirm())
  win.on('closed', () => (win = null))
}

const isTeam = (v: unknown): v is TeamId => TEAMS.some((t) => t.id === v)
/** Aufgabe aus einem Chat (taskId) oder die aktuelle des Teams. */
const taskFor = (team: TeamId, taskId: unknown): Task | null => {
  const t = typeof taskId === 'string' ? pipeline.byId(taskId) : null
  return t && t.team === team ? t : pipeline.task(team)
}

// Suchpfad der Anmelde-Shell übernehmen, bevor irgendein Programm gestartet wird (Start aus dem Finder).
const loginPath = importLoginPath()

/*
 * Nur ein BaxOS zur Zeit. Ein zweites liest dieselben Dateien, hält die laufenden Aufgaben des ersten für
 * „durch Neustart beendet“ und überschreibt dessen Stand. Der zweite Start holt stattdessen das Fenster nach vorn.
 */
const einzige = app.requestSingleInstanceLock()
if (!einzige) app.exit(0)
app.on('second-instance', () => {
  if (!win) return app.isReady() ? createWindow() : undefined
  if (win.isMinimized()) win.restore()
  win.focus()
})
// Grafik- und Hilfsprozesse: Chromium startet sie selbst neu, der Grund steht im Protokoll.
app.on('child-process-gone', (_e, d) => {
  if (d.type === 'GPU' && d.reason !== 'clean-exit') absturzProtokoll('grafik-abgestuerzt', { grund: d.reason, code: d.exitCode })
})

void Promise.all([app.whenReady(), loginPath]).then(() => {
  if (!einzige) return
  for (const d of [ROOT, CHAT_DIR, WORK_DIR]) mkdirSync(d, { recursive: true })
  chats = new ChatStore(CHAT_DIR, join(ROOT, 'chats.json'), chatsChanged, (c) => {
    try {
      handover?.ensure(c)
    } catch {
      // Die Stand-Datei entsteht beim nächsten Zugriff.
    }
  })
  ensureVault(
    VAULT_DIR,
    TEAMS.map((t) => t.id)
  )
  loadSettings(SETTINGS_FILE)
  vault = new Vault(VAULT_DIR)
  vault.reload()
  ledger = new Ledger(join(ROOT, 'usage.jsonl'))
  board = new Board(ROOT)
  quellen = new QuellenStore(ROOT)
  // VIDEO: Drehbuch → MP4 (videoTool.ts). Vorlagen in resources/video, Erzähler über ElevenLabs.
  videos = new VideoRenderer({
    root: ROOT,
    configFile: join(ROOT, 'video.json'),
    resDir: join(app.getAppPath(), 'resources', 'video'),
    home: homedir(),
    card: (id) => board.cards().find((c) => c.id === id),
    assetPath: (a) => join(board.assets, a),
    key: () => secretOr('ELEVENLABS_API_KEY'),
    fetch: (u, init) => net.fetch(u, init),
    open: openFrameSource,
    // Nur noch für alte Drehbücher mit openverse:<id>.
    audio: async (id) => {
      const r = await fetchTrack((u, init) => net.fetch(u, init), id, join(ROOT, 'video', 'openverse'))
      return { file: r.file, credit: credit(r.track) }
    },
    // KLANG: Musik und Geräusche von ElevenLabs auf dem Klang-Baustein der Marke (Standard zuerst).
    klang: { store: klaenge, marke: (team) => markenklang(blocksFor(board.blocks(), team).find((b) => b.kind === 'klang')), fetch: (u, init) => net.fetch(u, init) },
    stimmen: stimmenVerlauf,
    probeDir: join(board.assets, 'probe'),
    jpeg: (bgra, w, h) => nativeImage.createFromBitmap(Buffer.from(bgra.buffer, bgra.byteOffset, bgra.byteLength), { width: w, height: h }).toJPEG(82),
    // ART DIRECTOR: frischer Blick im eigenen Worker (Opus), nur Read auf den Bildordner, mit Zeitgrenze.
    kritik: kritikLauf,
    // Fortschritt auch an die Oberfläche (Video-Editor zeigt ihn beim eigenen Render).
    progress: (_team, text) => {
      win?.webContents.send('video:progress', text)
      if (studioEigen) studio.renderFortschritt(studioEigen, text)
    },
    // STUDIO: Szenen, Untertitel und Takt des Renders als Timeline.
    plan: (_team, plan) => {
      if (studioEigen) studio.zeitplan(studioEigen, plan.zeit, plan.szenen.map((sz) => ({ typ: sz.typ, titel: szeneTitel(sz as unknown as Record<string, unknown>), ...('karte' in sz && typeof sz.karte === 'string' ? { karte: sz.karte } : {}) })), plan.takt?.schlaege)
    },
    addVideo: async (file, name, o) => {
      const r = await board.addFilePath(file, name, 'generiert', { title: o.title, note: o.note, category: 'Content', tags: ['video', 'generiert'], team: o.team, poster: o.poster })
      if (typeof r !== 'string') {
        remember(o.team, r.id)
        boardChanged()
      }
      return r
    }
  })
  skripte = new VideoScripts(ROOT)
  blenderJobs = new BlenderJobs({
    root: join(ROOT, 'blender'),
    // Poly Haven (CC0): eigener User-Agent mit Namen der Software (Bedingung der API), Dateien im Zwischenspeicher.
    polyhaven: new PolyHaven({ dir: join(ROOT, 'polyhaven'), fetch: (url, init) => net.fetch(url, init), userAgent: `BaxOS/${app.getVersion()} (+https://github.com/Baxter17/BaxOS)` }),
    polyhavenDir: join(ROOT, 'polyhaven'),
    // Blendkit: Häuser, Bäume, Möbel, Materialien. Ohne Schlüssel nur kostenlose, mit Full-Plan-Schlüssel alle.
    blendkit: (blendkit = new Blendkit({ dir: join(ROOT, 'blendkit'), fetch: (url, init) => net.fetch(url, init), userAgent: `BaxOS/${app.getVersion()} (+https://github.com/Baxter17/BaxOS)`, key: () => secretOr('BLENDKIT_API_KEY') })),
    blendkitDir: join(ROOT, 'blendkit'),
    resDir: join(app.getAppPath(), 'resources', 'blender'),
    stilFrei: (name) => stilFrei(board.blocks(), name),
    find: () => findBlender(),
    card: (id) => board.cards().find((c) => c.id === id),
    assetPath: (a) => join(board.assets, a),
    probeDir: join(board.assets, 'probe'),
    ffmpeg: () => videos.ffmpeg(),
    jpeg: (png) => {
      const im = nativeImage.createFromPath(png)
      return im.isEmpty() ? null : im.resize({ width: 720 }).toJPEG(85)
    },
    addClip: async (file, name, o) => {
      const r = await board.addFilePath(file, name, 'generiert', { title: o.title, note: o.note, category: 'Motion', tags: ['3d', 'blender', 'clip', 'generiert'], team: o.team, poster: o.poster, only: 'video' })
      if (typeof r !== 'string') {
        rememberTask(o.taskId, r.id)
        // VERBESSERN: Team und Szene an der Clip-Karte; in einem Verbessern-Chat auch die Fassung davor.
        const vorher = verbesserungFuer(o.taskId ? pipeline.byId(o.taskId) : null)
        board.setHerkunft(r.id, { team: o.team, ...(o.szene ? { szene: o.szene } : {}), ...(vorher ? { vorgaenger: vorher.alt } : {}) })
        boardChanged()
      }
      return r
    },
    sceneCard: async (o) => {
      // Eine eigene Karte je Szene: die neue Fassung ersetzt Datei, Vorschaubild und Notiz der Karte.
      const r = await board.putSceneModel(o.karte, o.file, { title: o.titel, note: o.note, team: o.team, poster: o.poster })
      if (typeof r === 'string') throw new Error(r)
      boardChanged()
      return r.id
    },
    addModel: async (file, name, o) => {
      const r = await board.addFilePath(file, name, 'generiert', { title: o.title, note: o.note, category: 'Motion', tags: ['3d', 'blender', 'generiert'], team: o.team, only: 'model' })
      if (typeof r !== 'string') {
        rememberTask(o.taskId, r.id)
        boardChanged()
      }
      return r
    }
  })
  skills = new Skills(VAULT_DIR)
  secrets = new Secrets(join(ROOT, 'secrets.json'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (t) => safeStorage.encryptString(t),
    decrypt: (b) => safeStorage.decryptString(b)
  })
  images = new Images(
    join(ROOT, 'images.json'),
    board,
    () => {
      const cfg = loadSettings(SETTINGS_FILE).images
      if (cfg.provider === 'openai') {
        const key = secrets.get('OPENAI_API_KEY')
        return key ? { id: 'openai', model: cfg.openaiModel, run: openaiProvider(key, cfg.openaiModel, (url, init) => net.fetch(String(url), init as RequestInit)) } : 'Für OpenAI fehlt der API-Schlüssel. Trage ihn unter Verbindungen ein.'
      }
      if (cfg.provider === 'gemini') {
        const key = secrets.get('GEMINI_API_KEY')
        return key ? { id: 'gemini', run: geminiProvider(key, cfg.geminiModel, (url, init) => net.fetch(String(url), init as RequestInit)) } : 'Für Gemini fehlt der API-Schlüssel. Trage ihn unter Verbindungen ein.'
      }
      if (cfg.provider !== 'chatgpt') return `${IMAGE_PROVIDERS[cfg.provider]} erzeugt keine Bilder direkt, sondern über das Design-Team.`
      return { id: 'chatgpt', run: codexProvider() }
    },
    () => loadSettings(SETTINGS_FILE).images.dailyLimit,
    () => win?.webContents.send('images:changed')
  )
  library = new Library(join(ROOT, 'library.json'))
  google = new GoogleCalendar({ fetch: (u, init) => net.fetch(u, init), clientId: () => secretOr('GOOGLE_CLIENT_ID'), clientSecret: () => secretOr('GOOGLE_CLIENT_SECRET'), refreshToken: () => secrets.get('GOOGLE_REFRESH_TOKEN'), tz: TZ })
  icsCache = new IcsCache((url) => fetchIcs(url), {
    read: () => {
      try {
        return JSON.parse(readFileSync(CAL_CACHE, 'utf8')) as { key: string; at: number; text: string }
      } catch {
        return null
      }
    },
    write: (v) => writeFileSync(CAL_CACHE, JSON.stringify(v), 'utf8')
  })
  // Mitgelieferter Skill für „Fehler untersuchen“, nur wenn das Coding-Team ihn noch nicht hat.
  if (!skills.list('coding').some((x) => x.slug === 'fehler-untersuchen')) skills.create('coding', 'Fehler untersuchen', 'Fehler im Projekt systematisch finden, mit Test nachstellen und beheben', DEBUG_SKILL)
  // VIDEO: mitgelieferter Skill „Video erstellen“ fürs Content-Team (resources/content/video-erstellen), auf Wunsch von
  // Thomas. Kurze Anleitung, das Technische liegt auf Nachschlageseiten daneben.
  seedSkillFolders(join(app.getAppPath(), 'resources', 'content'), {
    has: (slug) => skills.list('content').some((x) => x.slug === slug),
    create: (x) => void skills.create('content', x.name, x.description, x.body),
    folder: (slug) => skills.folder('content', slug)
  })
  // Unveränderte frühere Fassungen auf den neuen Stand heben. Vom Team oder Thomas Geändertes bleibt.
  upgradeSeedFolder(join(app.getAppPath(), 'resources', 'content', 'video-erstellen'), {
    body: () => skills.body('content', 'video-erstellen'),
    install: (x) => void skills.install('content', x.name, x.description, x.body, 'Neue Fassung aus BaxOS: kurz gefasst, Technik auf Nachschlageseiten.'),
    folder: skills.folder('content', 'video-erstellen')
  }, VIDEO_SKILL_OLD)
  // Instagram-Skills (ig-reel, ig-caption …) fürs Content-Team, auf Wunsch von Thomas. Original: MIT, Jake Schincariol.
  seedSkillFolders(join(app.getAppPath(), 'resources', 'instagram'), {
    has: (slug) => skills.list('content').some((x) => x.slug === slug),
    create: (x) => void skills.create('content', x.name, x.description, x.body),
    folder: (slug) => skills.folder('content', slug)
  })
  // VIDEO-BRIEF: Skill „Video-Brief“ fürs Marketing-Team (Drehbuch für Content und Kritiker) samt Vorlage und Markenregeln.
  seedSkillFolders(join(app.getAppPath(), 'resources', 'marketing'), {
    has: (slug) => skills.list('marketing').some((x) => x.slug === slug),
    create: (x) => void skills.create('marketing', x.name, x.description, x.body),
    folder: (slug) => skills.folder('marketing', slug)
  })
  // Unveränderte frühere Fassung (ab 0.47.0) auf den neuen Stand heben. Vom Team oder Thomas Geändertes bleibt.
  upgradeSeedFolder(join(app.getAppPath(), 'resources', 'marketing', 'video-brief'), {
    body: () => skills.body('marketing', 'video-brief'),
    install: (x) => void skills.install('marketing', x.name, x.description, x.body, 'Neue Fassung aus BaxOS: kürzer gefasst, ohne Doppeltes.'),
    folder: skills.folder('marketing', 'video-brief')
  }, VIDEO_BRIEF_ALT)
  upgradeSeedFolder(join(app.getAppPath(), 'resources', 'marketing', 'tutorial-brief'), {
    body: () => skills.body('marketing', 'tutorial-brief'),
    install: (x) => void skills.install('marketing', x.name, x.description, x.body, 'Neue Fassung aus BaxOS: kürzer gefasst.'),
    folder: skills.folder('marketing', 'tutorial-brief')
  }, TUTORIAL_BRIEF_ALT)
  // FIGMA-ELEMENTE: mitgelieferter Skill fürs Content- und Design-Team (resources/figma/SKILL.md), vorhandene bleiben unberührt.
  for (const t of FIGMA_TEAMS)
    seedBaxosSkills(
      join(app.getAppPath(), 'resources', 'figma'),
      (slug) => skills.list(t).some((x) => x.slug === slug),
      (x) => void skills.create(t, x.name, x.description, x.body)
    )
  // 3D: mitgelieferter Skill „3D-Szene bauen“ fürs 3D-Team (resources/blender/SKILL.md).
  seedBaxosSkills(
    join(app.getAppPath(), 'resources', 'blender'),
    (slug) => skills.list('3d').some((x) => x.slug === slug),
    (x) => void skills.create('3d', x.name, x.description, x.body)
  )
  // Unveränderte ältere Fassung auf den neuen Stand heben. Vom Team geänderte bleiben.
  for (const x of readSeedSkills(join(app.getAppPath(), 'resources', 'blender'))) {
    const cur = skills.list('3d').find((k) => k.slug === x.slug)
    if (cur && DREI_D_SKILL_OLD.includes(createHash('sha256').update(skills.body('3d', x.slug).replace(/\r\n/g, '\n').trim()).digest('hex'))) skills.improve('3d', x.slug, x.body, 'Neue Fassung aus BaxOS.')
  }
  // Stil-Rezepte des 3D-Teams (Kino, Comic, Voxel) als Entwürfe mit Bild der Testszene: Thomas gibt sie im Board frei.
  try {
    if (stileVorschlagen(join(app.getAppPath(), 'resources', 'blender', 'stile'), join(ROOT, 'stil-rezepte.json'), board).length) boardChanged()
  } catch (err) {
    console.error('Stil-Rezepte ließen sich nicht ablegen:', err)
  }
  // Mitgeliefertes Wissen des BaxOS-Teams (resources/baxos-team), vorhandene Skills bleiben unberührt.
  seedBaxosSkills(
    join(app.getAppPath(), 'resources', 'baxos-team'),
    (slug) => skills.list(BAXOS_TEAM).some((x) => x.slug === slug),
    (x) => void skills.create(BAXOS_TEAM, x.name, x.description, x.body)
  )
  playStore = new PlayStore(ROOT)
  // bax-canvas://frame/ bleibt der Rahmen normaler Elemente (unverändert), bax-canvas://play/<id> liefert spielbare Pakete.
  protocol.handle(FRAME_SCHEME, (request) => (new URL(request.url).hostname === 'play' ? playResponse(request.url, playStore) : frameResponse(request.url)))
  // Aufnahme für den Claude-Tab: merkt in Artifact-Rahmen, womit die Laufzeit das Artifact lädt (siehe playable.ts).
  try {
    writeFileSync(CLAUDE_RECORDER, recorderPreload(), 'utf8')
  } catch {
    // Ohne Aufnahme geht der spielbare Import trotzdem, nur Artifacts aus der Laufzeit landen eher als Standbild.
  }
  const appOrigin = ownOrigin(process.env.ELECTRON_RENDERER_URL)
  protocol.handle('bax-asset', (request) => {
    // KLANG: erzeugte Musik zum Anhören im Video-Editor unter bax-asset://a/klang/<id>.mp3.
    const klangFile = klangAssetFile(klaenge.dir, new URL(request.url).pathname)
    if (klangFile) return assetResponse(klangFile, request.headers.get('range'))
    if (new URL(request.url).pathname.startsWith('/klang/')) return new Response('Nicht gefunden', { status: 404 })
    // STUDIO: Kontaktbögen unter bax-asset://a/studio/<produktion>/<datei>.
    const studioFile = studio.datei(new URL(request.url).pathname)
    if (studioFile) return assetResponse(studioFile, request.headers.get('range'))
    if (new URL(request.url).pathname.startsWith('/studio/')) return new Response('Nicht gefunden', { status: 404 })
    // ZUSCHAUEN: Schlüsselbilder unter bax-asset://a/watch/<karte>/<datei>.
    const watchFile = watchAssetFile(board.assets, new URL(request.url).pathname)
    if (watchFile) return assetResponse(watchFile, request.headers.get('range'))
    // 3D: Vorschau- und Probebilder aus Blender unter bax-asset://a/probe/blender/<datei>.
    const probe = /^\/probe\/blender\/([^/]+)$/.exec(new URL(request.url).pathname)
    if (probe) return PROBE_DATEI.test(probe[1]) ? assetResponse(join(board.assets, 'probe', 'blender', probe[1]), request.headers.get('range')) : new Response('Nicht gefunden', { status: 404 })
    const name = basename(new URL(request.url).pathname)
    if (!ASSET_NAME.test(name)) return new Response('Nicht gefunden', { status: 404 })
    return assetResponse(join(board.assets, name), request.headers.get('range'), assetCors(request.headers.get('origin'), appOrigin))
  })

  attention = new Attention(join(ROOT, 'attention.json'), (open, added) => {
    app.setBadgeCount(open)
    win?.webContents.send('attention:changed')
    chatsChanged()
    // Der Master meldet sich nur, wenn du gerade nicht in BaxOS bist.
    if (added && !win?.isFocused() && Notification.isSupported()) {
      const n = new Notification({ title: `BaxOS · ${added.title}`, body: added.detail.slice(0, 180) })
      n.on('click', () => {
        win?.show()
        win?.focus()
      })
      n.show()
    }
  })
  app.setBadgeCount(attention.openCount())
  // Nach dem Update: offene „Ergebnis prüfen“ bekommen „Freigeben und zusammenführen“.
  attention.aktionenErneuern((i) => i.kind === 'ergebnis' && i.actions.some((a) => a.id === 'approve-pr') && !i.actions.some((a) => a.id === 'approve-merge'), (i) => ergebnisAktionen(i.team))
  canvasHub = createCanvasHub({
    root: ROOT,
    freigegeben: (taskId) => anfragen.erteilen(taskId),
    umsetzen: (ids, from) => void entwurfUmsetzen(ids, from),
    board,
    attention,
    task: (team) => pipeline.task(team),
    taskById: (id) => pipeline.byId(id),
    pause: (team, reason) => pipeline.pause(team, reason),
    unpauseIfIdle: (team) => {
      if (![...permissions.values()].some((x) => x.team === team) && ![...approvals.values()].some((x) => x.team === team) && !canvasHub.hasPending(team)) pipeline.unpause(team)
    },
    say: (team, role, who, text, chatId) => void say(team, role, who, text, chatId),
    emit: (channel, ...args) => win?.webContents.send(channel, ...args),
    projectFor: (team) => {
      const p = activeProject(team)
      return p ? { id: p.id, name: p.name, path: p.path, flutter: existsSync(join(p.path, 'pubspec.yaml')) } : null
    },
    projects: () => loadSettings(SETTINGS_FILE).projects.map((p) => ({ id: p.id, name: p.name, path: p.path })),
    pickFile: async () => {
      // Auf dem Mac lassen sich Datei und Ordner im selben Fenster wählen (Ordner eines Claude-Design-Systems).
      const r = await dialog.showOpenDialog({
        title: 'Token-Datei oder Design-System wählen',
        properties: process.platform === 'darwin' ? ['openFile', 'openDirectory'] : ['openFile'],
        filters: [{ name: 'Tokens und Design-Systeme', extensions: ['dart', 'css', 'scss', 'json', 'zip'] }]
      })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    copy: (text) => void clipboard.writeText(text),
    copyImage: async (rect) => {
      if (!win) return 'Kein Fenster.'
      const img = await win.webContents.capturePage(rect)
      if (img.isEmpty()) return 'Das Bild ließ sich nicht aufnehmen.'
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })])
      return ''
    },
    generatedProvider: (cardId) => {
      const job = images.jobs().find((j) => j.cards.some((c) => c.id === cardId))
      return job ? IMAGE_PROVIDERS[job.provider] : undefined
    }
  })
  canvasHub.register(ipcMain)
  // Kaputte Dateien werden gesichert und hier einmal gemeldet, auch die, die beim Start schon gefunden wurden.
  onCorrupt((c) => {
    const chatTeam = TEAMS.find((t) => c.file === chatFile(t.id))
    const what = chatTeam ? `den Chatverlauf des ${chatTeam.name}-Teams` : fileLabel(c.file)
    attention.add({ team: chatTeam?.id ?? 'assistenz', kind: 'fehler', title: 'Eine Datei war beschädigt', detail: `Die Datei für ${what} ließ sich nicht lesen. BaxOS hat sie gesichert und leer weitergemacht, nichts wurde überschrieben. Die Sicherung liegt neben der Datei: ${basename(c.backup)}`, actions: [{ id: 'ok', label: 'Verstanden', primary: true }] })
  })
  setTimeout(compactMemory, 2 * 60_000)
  setInterval(compactMemory, 30 * 60_000)
  store = new TaskStore(join(ROOT, 'tasks.json'))
  // LIEFERN: welcher Chat auf welchem Branch arbeitet, über den Neustart hinweg.
  chatArbeit = new ChatArbeitStore(join(ROOT, 'chat-branches.json'))
  // ANHALTEN: letzter Stand je Sitzung des Ausführers. Fortgesetzte Sitzungen melden die Summe seit Beginn, auch nach
  // einem Neustart; ohne gespeicherten Stand zählte „Fortsetzen“ die Kosten bis zum Anhalten doppelt.
  const sitzungen = join(ROOT, 'sitzungen.json')
  sessionTotals = new SessionTotals(readJson<SessionUsage>(sitzungen, {}, { valid: (v): v is SessionUsage => isObject(v) }), (all) => writeJson(sitzungen, all), 200)
  queue = new TaskQueue(store.queue(), (items) => {
    store.setQueue(items)
    for (const t of TEAMS) pipeline?.setQueued(t.id, queue.of(t.id))
    chatsChanged()
  })
  // Umzug aus 0.12: der bisherige Team-Chat wird der erste Chat des Teams, alte Aufgaben und Eingereihtes gehören zu ihm.
  chats.migrate(
    TEAMS.map((t) => t.id),
    new Set([...store.tasks().map((t) => t.team), ...queue.all().map((q) => q.team)])
  )
  const chatIds = new Set(chats.all().map((c) => c.id))
  for (const t of migrateTasks(store.tasks(), chatIds)) store.put(t)
  queue.assignChats(chatIds)

  handover = new Handover({
    vaultDir: VAULT_DIR,
    chats: () => chats.all(),
    say: (chatId, who, text) => void sayTo(chatId, 'note', who, text),
    start: auftragStart,
    teams: () => TEAMS.map((t) => ({ team: t.id, name: t.name, focus: t.focus, skills: skills.list(t.id).map((x) => ({ name: x.name, description: x.description })) })),
    teamName: (team) => (isTeam(team) ? teamDef(team).name : team),
    used: (taskId, chatId) => pipeline.useChat(taskId, chatId),
    messages: (chatId) => chats.messages(chatId),
    changed: () => {
      chatsChanged()
      win?.webContents.send('handover:changed')
    }
  })
  // Jeder Chat hat seine Stand- und Todo-Datei, auch die aus früheren Versionen.
  for (const c of chats.all()) {
    try {
      handover.ensure(c)
    } catch {
      // beim nächsten Zugriff
    }
  }
  // MERKSÄTZE: Regeln aus alten Chats einmalig für das ganze Team übernehmen.
  try {
    merksaetzeAusChats()
  } catch {
    /* Ohne Übernahme geht es weiter; die Regeln bleiben in ihren Chats. */
  }
  try {
    merksaetzeAusRueckschau()
  } catch {
    /* Ohne die Lehren der Rückschau geht es weiter. */
  }

  pipeline = new Pipeline({
    run: runStep,
    models: () => loadSettings(SETTINGS_FILE).models,
    budgetFactor: () => BUDGET_FACTOR[budgetLevel(loadSettings(SETTINGS_FILE).budget)],
    reviewOn: () => loadSettings(SETTINGS_FILE).review === true,
    orchestratorSystem: (team) => orchestratorSystem(teamDef(team)),
    executorSystem: (team) => {
      const st = loadSettings(SETTINGS_FILE)
      const c = connectorsFor(st, team, env())
      const p = activeProject(team, st)
      const project = p ? { name: p.name, repo: p.repo, path: p.path, flutter: existsSync(join(p.path, 'pubspec.yaml')), ...(p.ablage ? { ablage: true } : {}) } : undefined
      const cal = { read: google.connected() || !!secretOr('GCAL_ICS_URL'), write: google.connected() }
      return executorSystem(teamDef(team), VAULT_DIR, c.labels, skills.indexText(team), { project, accounts: accountsFor(st, team), today: team === 'assistenz' ? todayText() : undefined, calendar: team === 'assistenz' ? cal : undefined })
    },
    // Vor der ersten Ausführung: Arbeits-Branch im Projekt des Teams anlegen.
    // Vor der ersten Ausführung: eigene Arbeitskopie (Standard) oder Arbeits-Branch im Projektordner.
    prepare: async (task) => {
      // ENTWURF: Design entwirft nur. Keine Arbeitskopie, kein Branch, nichts zum Ausliefern; das Projekt liest es nur.
      if (nurEntwurf(task.team) && !task.implement) return undefined
      const p = (task.implement && loadSettings(SETTINGS_FILE).projects.find((x) => x.id === task.implement?.projectId)) || projectFor(loadSettings(SETTINGS_FILE).projects, task.team)
      if (!p) return undefined
      if (!existsSync(p.path)) throw new Error(`Der Projektordner ${p.path} fehlt. Verbinde das Projekt unter Verbindungen neu oder trenne es.`)
      // ABLAGE: Das Team arbeitet direkt in seiner Ablage auf main, ohne Branch je Chat und ohne Arbeitskopie.
      if (p.ablage) {
        const st = await projects.status(p.path).catch(() => null)
        return { projectId: p.id, project: p.name, branch: st?.branch || p.defaultBranch, path: p.path }
      }
      // LIEFERN: Branch je Chat (Standard): Folgenachrichten arbeiten auf demselben Branch weiter, im Projektordner, wenn
      // er frei und sauber ist, sonst in der Arbeitskopie des Chats. Cloud-Aufgaben und Verbesserungen von Videos behalten
      // ihre eigene Arbeitskopie je Aufgabe.
      // ABLAGE: Branch je Chat nur für Code-Teams; andere Teams (Content, Design …) lassen deinen Ordner in Ruhe und
      // bekommen unten eine Arbeitskopie je Aufgabe.
      if ((p.mode ?? 'chat') === 'chat' && chatModusFuer(task.team) && task.chatId && !task.remote && !task.basis) {
        const repo = await repoNachtragen(p)
        const fremd = !!(await repoAbweichung(p))
        return chatArbeitsort(
          {
            git: projects,
            store: chatArbeit,
            token: githubToken,
            worktrees: WORKTREES_DIR,
            chatExists: (id) => !!chats.get(id),
            chatTitle: (id) => {
              const t = chats.get(id)?.title
              return t && t !== DEFAULT_TITLE ? t : undefined
            }
          },
          { project: { ...p, repo: fremd ? undefined : repo }, chatId: task.chatId, text: task.text, ...(task.implement?.target ? { target: task.implement.target } : {}) }
        )
      }
      // REMOTE: Cloud-Aufgaben immer mit eigener Arbeitskopie, auch im Modus „Im Projektordner“.
      // PARALLEL: Arbeitet schon eine andere Aufgabe direkt im Projektordner, bekommt diese eine eigene Arbeitskopie.
      const kopie = (p.mode ?? 'chat') !== 'direkt' || !!task.implement || !!task.remote
      const ordnerBesetzt = !kopie && !folders.claim(folderKey(p.path), task.id, taskRuns)
      if (kopie || ordnerBesetzt) {
        // Neue Arbeitskopie vom aktuellen Stand auf GitHub, nicht vom (womöglich alten) Projektordner.
        // VERBESSERN: vom Branch des Videos aus, damit Komposition, Musik und Clips da sind (ensureWorktree prüft, ob es ihn gibt).
        const fresh = task.basis ? { base: task.basis, note: '' } : p.repo && !(await projects.listWorktrees(p.path)).some((x) => x.branch.endsWith(task.id.replace(/[^A-Za-z0-9]/g, '').slice(-8))) ? await projects.freshBase(p.path, p.defaultBranch, githubToken()) : { note: '' }
        const w = await projects.ensureWorktree(p.path, task.id, WORKTREES_DIR, fresh.base)
        const note = [ordnerBesetzt ? 'Im Projektordner arbeitet gerade eine andere Aufgabe. Diese läuft in einer eigenen Arbeitskopie.' : '', fresh.note, w.note].filter(Boolean).join(' ')
        return { projectId: p.id, project: p.name, branch: w.branch, path: w.path, worktree: true, note: note || undefined }
      }
      // Neue Aufgabe vom Stand auf GitHub: Zusammengeführtes (auch von Hand auf GitHub) ist dann schon da.
      // Kurze Frist; ein Hinweis, dass es nicht ging, kommt je Projekt nur einmal.
      const repo = await repoNachtragen(p)
      const syncRoh = repo && !task.basis && !(await repoAbweichung(p)) ? await projects.syncDefault(p.path, p.defaultBranch, githubToken(), { zeitMs: 30_000 }).catch(() => '') : ''
      const sync = syncRoh && !syncHinweise.has(p.id) ? syncRoh : ''
      if (syncRoh) syncHinweise.add(p.id)
      else syncHinweise.delete(p.id)
      const b = await projects.startBranch(p.path, task.id, p.defaultBranch)
      // LIEFERN: Mit offenen Änderungen im Ordner nie auf dem Standard-Branch oder einem fremden Branch arbeiten.
      if (b.note) {
        const fresh = p.repo ? await projects.freshBase(p.path, p.defaultBranch, githubToken()) : { note: '' }
        const w = await projects.ensureWorktree(p.path, task.id, WORKTREES_DIR, fresh.base)
        return { projectId: p.id, project: p.name, branch: w.branch, path: w.path, worktree: true, note: [`${b.note.split('. ')[0]}. BaxOS fasst sie nicht an, diese Aufgabe läuft in einer eigenen Arbeitskopie.`, fresh.note].filter(Boolean).join(' ') }
      }
      const note = [sync, b.note].filter(Boolean).join(' ')
      return { projectId: p.id, project: p.name, branch: b.branch, path: p.path, note: note || undefined }
    },
    // LIEFERN: vor jeder Ausführung: Branch je Chat steht noch auf seinem Branch (sonst sauber zurück oder Halt).
    vorAusfuehrung: (task) => aufChatBranch(projects, task.workspace),
    ausliefern: (task) => darfAusliefern(task.team, projectOf(task)),
    today: () => todayText(),
    tokenSchwelle: () => tokenSchwelle(loadSettings(SETTINGS_FILE).tokenSchwelle),
    tokenNurVerbrauch: () => loadSettings(SETTINGS_FILE).freigabe !== 'anfrage',
    tokenFreigabe: askToken,
    review: async (task) => {
      const p = projectOf(task)
      const dir = workPath(task, p)
      if (!p || !dir) return ''
      const c = await projects.changes(dir, p.defaultBranch, 20_000)
      const list = c.files.map((f) => `${f.path} ${f.untracked ? '(neu, nicht committet)' : f.binary ? '(binär)' : `+${f.added} -${f.removed}`}`).join('\n')
      return [`Geänderte Dateien im Projekt ${p.name} (Branch ${c.branch}):\n${list || '(keine)'}`, c.uncommitted ? `Nicht committete Änderungen: ${c.uncommitted}` : '', c.diff ? `Diff (gekürzt):\n${c.diff}${c.truncated ? '\n[gekürzt]' : ''}` : ''].filter(Boolean).join('\n\n')
    },
    memoryIndex: (team, text) => vault.indexText(team, 4000, text ?? ''),
    // Nur bei Teams ohne Projekt: dort heißt „Kalender“ im Text eher Termin als Kalender-Komponente.
    missing: (team, text) => {
      if (activeProject(team)) return []
      const have = availableConnections(team)
      return neededConnections(text).filter((n) => !have.includes(n))
    },
    noteIds: () => vault.ids(),
    uiBrief: (task) => canvasHub.uiBrief(task),
    say,
    // SAFE-ZONE: Fand der Kritiker Text außerhalb der Safe-Zone, geht das Video nicht als fertig durch.
    // ENTSCHLACKT: Bei Content und Marketing sperrt nur die Safe-Zone. Erzähler und Stimmenmix sind dort Hinweise.
    gate: async (task) => (CONTENT_TEAMS.has(task.team) ? safeZoneGrenze(bewertungen.get(task.id)?.letzte) : [...(await implementer.gate(task)), ...safeZoneGrenze(bewertungen.get(task.id)?.letzte), ...videoHinweise(task)]),
    nurSperren: (task) => CONTENT_TEAMS.has(task.team),
    abnahme,
    hinweise: async (task) => (CONTENT_TEAMS.has(task.team) ? videoHinweise(task) : []),
    handOff: (task) => implementer.handOff(task) || robloxLiefern(task),
    hasChanges: async (task) => {
      const p = projectOf(task)
      const dir = p ? workPath(task, p) : null
      if (!p || !dir || !existsSync(dir)) return true
      // LIEFERN: Branch je Chat: zählt nur, was diese Aufgabe verändert hat (frühere Aufgaben des Chats haben ihr eigenes „Ergebnis prüfen“).
      const start = task.workspace?.chat ? task.workspace.start : undefined
      if (start) return !(await projects.status(dir)).clean || (await projects.rev(dir, 'HEAD')) !== start
      return projects.hasChanges(dir, p.defaultBranch)
    },
    // Nicht committete Dateien in der Arbeitskopie, nur solange dort der Branch der Aufgabe ausgecheckt ist.
    uncommitted: async (task) => {
      const dir = workPath(task, projectOf(task))
      if (!dir || !existsSync(dir)) return 0
      const st = await projects.status(dir)
      return st.branch === task.workspace?.branch ? st.dirty : 0
    },
    // AUFTRAG: nach jedem Ausführungslauf warten, mit Ergebnissen fortsetzen oder weiter zur Prüfung.
    delegation: (task) => {
      const step = naechsterSchritt(task.auftraege)
      if (step !== 'melden') return step
      const items = task.auftraege!
      const prompt = fortsetzungPrompt(items, (t) => teamDef(t).name, MAX_AUFTRAEGE - items.length)
      // Als gemeldet gilt nur, was in diesem Prompt stand, und erst nach erfolgreichem Lauf (Pipeline ruft gemeldet).
      const nrs = new Set(items.filter((i) => i.state !== 'laeuft' && !i.gemeldet).map((i) => i.nr))
      return {
        prompt,
        gemeldet: () => {
          const now = pipeline.byId(task.id)?.auftraege ?? []
          pipeline.setOrders(task.id, now.map((i) => (nrs.has(i.nr) ? { ...i, gemeldet: true } : i)))
        }
      }
    },
    onTask: (task) => {
      arbeitsZeilen.stand(task)
      implementer?.onTask(task)
      // STUDIO: Stand der Aufgabe in ihrer Produktion (läuft, wartet, fertig).
      studio.aufgabe(task)
      // AUFTRAG: Stand eines Auftrags an die auftraggebende Aufgabe weitergeben.
      if (task.auftragVon) syncAuftrag(task)
      // AUFTRAG: Auftraggeber verworfen oder fertig: laufende Aufträge anhalten. Nach diesem Durchlauf, damit hier
      // kein älterer Stand nach dem neueren gespeichert wird.
      if ((task.status === 'verworfen' || task.status === 'freigegeben') && task.auftraege?.some((i) => i.state === 'laeuft')) {
        const grund = task.status === 'verworfen' ? 'Die auftraggebende Aufgabe wurde beendet.' : 'Die auftraggebende Aufgabe ist schon fertig.'
        queueMicrotask(() => auftraegeBeenden(task.id, grund))
      }
      // AUFTRAG: Endet eine Aufgabe, die keine Spur belegte (wartend verworfen, im Master entschieden), startet ihr
      // Chat Eingereihtes selbst; sonst übernimmt das release der Spur.
      if ((task.status === 'verworfen' || task.status === 'freigegeben' || task.status === 'fehler') && task.chatId && !laneOfChat(task.team, task.chatId) && queue.all().some((q) => q.chatId === task.chatId)) {
        const team = task.team
        queueMicrotask(() => startQueued(team))
      }
      // Mit dem Ende der Aufgabe verfallen ihre Freigaben.
      if (task.status === 'freigegeben' || task.status === 'verworfen' || task.status === 'fehler') {
        grants.end(task.team, task.id)
        anfragen.beenden(task.id)
        urteile.beenden(task.id)
      }
      // ANHALTEN: Läuft die Aufgabe weiter oder ist sie verworfen, ist ihr Eintrag „Angehalten“ erledigt (auch über „Anderes Team“).
      if (task.status !== 'angehalten') attention.resolveWhere((i) => i.taskId === task.id && (i.kind === 'angehalten' || (i.kind === 'neustart' && task.status === 'verworfen')), task.status === 'verworfen' ? 'discard' : 'resume')
      canvasHub.onTask(task)
      store.put(task)
      if (task.status === 'verworfen') outputs.delete(task.id)
      emit({ team: task.team, chatId: task.chatId, type: 'task', task })
      // Änderungen ohne Lauf (Freigabe, Push, Warteschlange): das Fenster soll das Team nicht für beschäftigt halten.
      if (!teamBusy(task.team)) emit({ team: task.team, type: 'idle' })
    },
    attention: (item) => void attention.add(item),
    saveSessionNote: (team, task, note) => {
      const known = new Set(vault.ids())
      const links = note.links.filter((l) => known.has(l))
      const day = task.createdAt.slice(0, 10)
      const body = [
        `---\ntype: session\nteam: ${team}\ntags: [sitzung]\nupdated: ${day}\n---`,
        `# ${note.titel}`,
        `Aufgabe: ${task.text.replace(/\s+/g, ' ').slice(0, 300)}`,
        note.zusammenfassung,
        note.fakten.length ? `## Fakten\n${note.fakten.map((f) => `- ${f}`).join('\n')}` : '',
        links.length ? `Verknüpft: ${links.map((l) => `[[${l}]]`).join(' ')}` : ''
      ]
        .filter(Boolean)
        .join('\n\n')
      return vault.write(`teams/${team}`, `sitzung-${day}-${note.titel}`, body + '\n')
    },
    learnContext: (team) => ({
      skills: skills.list(team).map((s) => `- ${s.name}: ${s.description}`).join('\n'),
      otherTeams: TEAMS.filter((t) => t.id !== team).map((t) => `${t.id}: ${t.focus}`).join('\n'),
      merksaetze: merksaetzeListe(merksaetze.fuer(team))
    }),
    merksaetze: (team) => merksaetzeBlock(merksaetze.fuer(team), true),
    runden: (task) => bewertungen.get(task.id)?.runde ?? 0,
    learn: (team, task, j, noteId) => learn(team, task, j, noteId),
    artifacts: (task) => taskOutputs(task),
    skillsOf: (team) => skills.list(team).map((x) => ({ slug: x.slug, name: x.name })),
    // Ausgang jeder Aufgabe: Erfolgsquote der benutzten Skills und des Workflows.
    outcome: recordOutcome,
    // Stand-Datei und Todos je Chat.
    chatContext: (task) => handover?.planContext(task) ?? '',
    // PROJEKTWISSEN: Standard-Skills des Teams und des Projekts stehen in jedem neuen Ausführer-Lauf.
    // LEITPLANKEN: Regeln, Hook-Ideen und Mindestlatte für Videos bei Marketing und Content.
    executorContext: (task, fortgesetzt) => [handover?.executorContext(task, fortgesetzt) ?? '', projektwissen?.standardFuer(task) ?? '', merksaetzeBlock(merksaetze.fuer(task.team)), leitBlock(task.team)].filter(Boolean).join('\n\n'),
    kontextFuer,
    consolidatorContext: (task) => handover?.consolidatorContext(task) ?? '',
    chatRegeln: (task) => handover?.chatRegeln(task) ?? '',
    // VORGABEN: nach dem kurzen Anhalten für eine Änderung sofort weiter, in der Spur der Aufgabe.
    aenderungWeiter: (task) => {
      const why = fortsetzen(task.id)
      if (why) say(task.team, 'note', 'Master', `${why} Mit „Fortsetzen“ geht es mit deiner Änderung weiter.`, task.chatId)
    },
    planned: (task, plan) => handover?.planned(task, plan),
    chatDone: (task, j, noteId) => handover?.afterTask(task, j, noteId),
    // ── REMOTE: Cloud-Coding (remote.ts) ──
    remoteReady: () => !!remoteHub?.ready(),
    remoteExecutor: (task) => {
      const p = projectOf(task)
      if (!p || !remoteHub) return { system: '', dir: '' }
      const dir = serverRepo(remoteHub.home(), task.id)
      const skillNames = skills.list(task.team).map((x) => `  - ${x.name}: ${x.description}`).join('\n')
      return { dir, system: remoteExecutorSystem(teamDef(task.team), dir, { name: p.name, repo: p.repo, flutter: existsSync(join(p.path, 'pubspec.yaml')) }, skillNames) }
    },
    runRemote: (task, req) => (remoteHub ? remoteHub.start(task, req) : Promise.reject(new Error('Der Cloud-Server ist nicht eingerichtet.')))
  })
  // Neustart: gespeicherte Aufgaben abgleichen. Was nicht mehr bedienbar ist, steht klar im Master.
  const fixed = reconcile(store.tasks(), attention.list(), undefined, (t) => darfAusliefern(t.team, projectOf(t)))
  for (const id of fixed.close) attention.close(id, 'neustart')
  pipeline.restore(fixed.tasks)
  for (const t of fixed.tasks) store.put(t)
  for (const item of fixed.add) attention.add(item)
  for (const t of TEAMS) pipeline.setQueued(t.id, queue.of(t.id))
  implementer = new Implementer({
    projects: () => loadSettings(SETTINGS_FILE).projects,
    updateProjects: (fn) => {
      const st = loadSettings(SETTINGS_FILE)
      fn(st.projects)
      saveSettings(SETTINGS_FILE, st)
    },
    git: projects,
    task: (id) => pipeline.byId(id),
    tasks: () => store.tasks(),
    setImplement: (id, im) => pipeline.setImplement(id, im),
    shipped: (id, patch) => pipeline.ship(id, patch),
    say: (t, role, who, text) => void say(t.team, role, who, text, t.chatId),
    attention: (item) => void attention.add(item),
    token: githubToken,
    fetch: (u, init) => net.fetch(u, init),
    canvas: {
      elements: async (ids) => ids.map((id) => canvasHub.canvas.get(id)).filter((e): e is NonNullable<typeof e> => !!e).map((e) => ({ id: e.id, name: e.name, state: e.state })),
      markImplemented: async (ids) => {
        canvasHub.canvas.finishImplementing(ids)
        win?.webContents.send('canvas:changed')
      }
    },
    openEditor: (path) => openFolderIfFound(path),
    openUrl: (url) => void (/^https:\/\/github\.com\//.test(url) && shell.openExternal(url)),
    runChecks: (dir, cmds) => runChecks(dir, cmds, { exec: execCheck, env: agentEnv(process.env), platform: process.platform, exists: existsSync }),
    scan: scanProject,
    exists: existsSync,
    createChat: (title) => chats.create('coding', { title }).id,
    start: (chatId, text, preset) => send('coding', text, preset, {}, 'du', chatId),
    busy: (chatId) => !!laneOfChat('coding', chatId),
    // LIEFERN: gleicher Ablauf wie „Freigeben“; vorübergehende Arbeitskopien unter ~/BaxOS/worktrees.
    tempRoot: WORKTREES_DIR,
    mergeArt: (repo) => {
      const token = githubToken()
      return token ? mergeArt(repo, token, (u, init) => net.fetch(u, init)) : Promise.resolve('merge' as const)
    },
    geliefert: (task) => {
      const ws = task.workspace
      if (ws) for (const a of chatArbeit.all()) if (a.projectId === ws.projectId && a.branch === ws.branch) chatArbeit.remove(a.chatId)
    }
  })
  registerImplement(implementer, () => {}, entwurfGestartet)
  implementer.resume()
  // LIEFERN: Angefangenes Ausliefern geht nach dem Neustart weiter (jeder Schritt ist ohne Doppelwirkung wiederholbar).
  for (const t of store.tasks()) if (t.status === 'freigegeben' && t.liefern && !t.liefern.finished && t.liefern.phase !== 'offen' && !t.shipped?.merged) setTimeout(() => void ausliefern(t.id, t.liefern?.bis ?? 'merge', { weiter: true }), 2000)
  // Skills importieren (ZIP, SKILL.md, GitHub-Repo) unter „Skills und Lernen“.
  registerSkillImport({
    win: () => win,
    skills,
    isTeam,
    githubToken,
    changed: () => {
      vault.reload()
      libraryChanged()
    }
  })
  // PROJEKTWISSEN: Projekt-Skills, Hooks-Einwilligung, Standard-Skills, Prüfen in Verbindungen.
  projektwissen = registerProjektwissen({
    load: () => loadSettings(SETTINGS_FILE),
    save: (s) => saveSettings(SETTINGS_FILE, s),
    probeFile: join(ROOT, 'projektwissen.json'),
    skills,
    isTeam,
    activeProject: (team) => activeProject(team),
    changed: () => {
      libraryChanged()
      win?.webContents.send('projektwissen:changed')
    }
  })
  // ABLAGE: Content bekommt beim Start seine eigene Ablage (einmalig, danach ohne Wirkung).
  setTimeout(() => {
    for (const team of ABLAGE_TEAMS) void ablageUmzug(team).catch((err) => console.error('BaxOS: Ablage', err))
  }, 3000)
  // ── REMOTE: Cloud-Server (Verbindungen → Cloud-Server, Abgleich alle 30 s, sofort beim Start) ──
  remoteHub = new RemoteHub({
    root: ROOT,
    runnerDir: import.meta.dirname,
    sdkVersion: () => readJson<{ version?: string }>(join(app.getAppPath(), 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'), {}).version ?? '',
    secret: (name) => secrets.get(name),
    setSecret: (name, value) => secrets.set(name, value),
    tasks: () => store.tasks(),
    task: (id) => pipeline.byId(id),
    projectOf: (task) => projectOf(task),
    workPath: (task) => workPath(task, projectOf(task)),
    env: () => agentEnv(process.env),
    enqueue: enqueueLaneJob,
    resume: (id, r) => pipeline.resumeRemote(id, r),
    failed: (id, message, state, partial) => pipeline.remoteFailed(id, message, state, partial),
    setRemote: (id, patch) => pipeline.setRemote(id, patch),
    discard: (id, note) => pipeline.discard(id, note),
    say: (t, role, who, text) => void say(t.team, role, who, text, t.chatId),
    attention: (item) => void attention.add(item),
    book: (team, usage) => {
      const at = new Date().toISOString()
      for (const u of usage) ledger.add({ at, team, role: 'executor', ...u })
    },
    autoApprove: () => loadSettings(SETTINGS_FILE).autoApprove === true,
    probeModel: () => loadSettings(SETTINGS_FILE).models.executorDefault,
    claude: () => claudeBinary(),
    changed: () => win?.webContents.send('remote:changed')
  })
  registerRemote(ipcMain, remoteHub)
  // ── Ende REMOTE ──

  let timer: NodeJS.Timeout | null = null
  watch(VAULT_DIR, { ignoreInitial: true }).on('all', () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      vault.reload()
      win?.webContents.send('vault:changed')
      // Von Hand geänderte Stand- oder Todo-Dateien: Marken und Leiste neu laden.
      chatsChanged()
      win?.webContents.send('handover:changed')
    }, 300)
  })

  ipcMain.handle('chat:history', (_e, team: unknown) => {
    const c = isTeam(team) ? chats.lastUsed(team) : null
    return c ? chats.messages(c.id) : []
  })
  ipcMain.handle('chat:send', (_e, team: unknown, text: unknown, options: unknown, chatId: unknown) => {
    if (!isTeam(team) || typeof text !== 'string' || !text.trim()) return ''
    const opts = parseSendOptions(options)
    // Datei-Anhänge liegen beim Chat, die Aufgabe bekommt nur Pfade. Eine Board-Karte entsteht nicht.
    const incoming = parseAttachments((options as { files?: unknown } | null | undefined)?.files)
    if (incoming.error) return incoming.error
    const id = isChatId(chatId) ? chatId : undefined
    if (!incoming.files.length) {
      void send(team, text.trim(), undefined, opts, 'du', id)
      return ''
    }
    if (opts.where === 'cloud') return 'Datei-Anhänge gehen nur lokal. Stell auf „Lokal“ um.'
    const chat = chats.resolve(team, id).id
    return saveAttachments(attachmentRoot(), chat, incoming.files).then(
      (files) => {
        void send(team, text.trim(), undefined, { ...opts, files }, 'du', chat)
        return ''
      },
      () => 'Die Anhänge ließen sich nicht ablegen. Prüf, ob genug Platz frei ist.'
    )
  })
  // „Zum Board hinzufügen“: nur Dateien aus dem Ordner der Anhänge, das Board prüft Art und Größe.
  ipcMain.handle('chat:attachmentToBoard', async (_e, path: unknown) => {
    const file = insideAttachments(attachmentRoot(), path)
    if (!file) return 'Die Datei liegt nicht mehr bei den Anhängen.'
    const r = await board.addFilePath(file, basename(file), 'drop')
    if (typeof r === 'string') return r
    boardChanged()
    return ''
  })
  ipcMain.handle('chat:cancel', (_e, team: unknown, chatId: unknown) => {
    if (!isTeam(team)) return
    // Aus einem Chat: nur, wenn gerade dessen Aufgabe läuft.
    // PARALLEL: die Spur, in der die Aufgabe dieses Chats läuft; ohne Chat die erste Spur des Teams.
    const targets = isChatId(chatId) ? busy.of(team).filter((l) => chatOfLane(l) === chatId) : busy.of(team)
    for (const lane of targets) {
      // ANHALTEN: Abbrechen geht vor, auch wenn die Aufgabe gerade anhält.
      const t = pipeline.task(lane)
      if (t) pipeline.cancelHalt(t.id)
      laufAbbrechen(lane)
      tokenFrageSchliessen(lane)
    }
    // AUFTRAG: Wartet der Chat auf andere Teams, ist Stopp das Ende der Aufgabe (die Aufträge enden mit ihr).
    const waiting = isChatId(chatId) && !targets.length ? pipeline.byChat(chatId) : null
    if (waiting && chatWaits(chatId as string)) {
      pipeline.discard(waiting.id, 'Abgebrochen. Die Aufträge an andere Teams werden ebenfalls beendet.')
      // Was im Chat eingereiht wartete, startet jetzt.
      startQueued(team)
    }
    // ANHALTEN: „Verwerfen“ an der angehaltenen Aufgabe im Chat.
    if (waiting && fortsetzbar(waiting)) verwerfenAngehalten(waiting)
  })
  // ANHALTEN: laufende Aufgabe des Chats anhalten und später fortsetzen.
  ipcMain.handle('chat:halt', (_e, team: unknown, chatId: unknown) => {
    if (!isTeam(team) || !isChatId(chatId) || chats.get(chatId)?.team !== team) return 'Unbekannter Chat.'
    return anhalten(team, chatId)
  })
  ipcMain.handle('chat:resume', (_e, team: unknown, chatId: unknown) => {
    if (!isTeam(team) || !isChatId(chatId) || chats.get(chatId)?.team !== team) return 'Unbekannter Chat.'
    const t = pipeline.byChat(chatId)
    return t ? fortsetzen(t.id) : 'In diesem Chat gibt es nichts fortzusetzen.'
  })
  // ZWISCHENFRAGE: Frage an den Master, die laufende Aufgabe bleibt unberührt.
  ipcMain.handle('chat:ask', (_e, team: unknown, text: unknown, chatId: unknown, art: unknown) => {
    if (!isTeam(team) || typeof text !== 'string' || !isChatId(chatId) || chats.get(chatId)?.team !== team) return 'Unbekannter Chat.'
    return zwischenfrage(chatId, text, art === 'aenderung' ? 'aenderung' : undefined)
  })
  ipcMain.handle('chats:list', () => {
    const running = new Map<TeamId, (string | undefined)[]>()
    for (const l of busy) running.set(laneTeam(l), [...(running.get(laneTeam(l)) ?? []), chatOfLane(l)])
    const needs = new Set(attention.list().filter((i) => !i.resolved && i.chatId && i.kind !== 'fehler' && i.kind !== 'neustart').map((i) => i.chatId!))
    return chatViews(chats.all(), { running, taskOf: (id) => pipeline.byChat(id), needs, queue: queue.all() }).map((c) => {
      const n = handover?.newCount(c.id) ?? 0
      return n ? { ...c, todos: n } : c
    })
  })
  // Stand-Datei und Todos eines Chats für die rechte Leiste und die Ansicht der ganzen Datei.
  ipcMain.handle('handover:view', (_e, id: unknown) => (isChatId(id) ? (handover?.view(id) ?? null) : null))
  ipcMain.handle('handover:save', (_e, id: unknown, key: unknown, body: unknown) => (isChatId(id) && isStandKey(key) && typeof body === 'string' ? (handover?.saveSection(id, key, body) ?? '') : 'Ungültige Angaben.'))
  ipcMain.handle('handover:openFile', (_e, id: unknown) => {
    const v = isChatId(id) ? handover?.view(id) : null
    if (v) void shell.openPath(join(VAULT_DIR, ...v.path.split('/')))
  })
  ipcMain.handle('handover:openChat', (_e, id: unknown) => {
    if (isChatId(id) && chats.get(id)) win?.webContents.send('menu:command', `chat:${id}`)
  })
  ipcMain.handle('handover:titles', (_e, ids: unknown) =>
    (Array.isArray(ids) ? ids : [])
      .filter(isChatId)
      .slice(0, 20)
      .map((id) => chats.get(id))
      .filter((c): c is NonNullable<typeof c> => !!c)
      .map((c) => ({ id: c.id, title: c.title, team: c.team }))
  )
  ipcMain.handle('chats:history', (_e, id: unknown) => (isChatId(id) ? chats.messages(id) : []))
  ipcMain.handle('chats:task', (_e, id: unknown) => (isChatId(id) ? pipeline.byChat(id) : null))
  ipcMain.handle('chats:new', (_e, text: unknown, target: unknown): NewChatResult => {
    if (target !== 'master' && !isTeam(target)) return { chatId: '', error: 'Unbekanntes Team.' }
    return newChat(typeof text === 'string' ? text : '', target)
  })
  ipcMain.handle('chats:rename', (_e, id: unknown, title: unknown) => {
    if (isChatId(id) && typeof title === 'string') chats.rename(id, title)
  })
  ipcMain.handle('chats:archive', (_e, id: unknown, archived: unknown) => {
    if (isChatId(id)) chats.archive(id, archived === true)
  })
  ipcMain.handle('chats:view', (_e, id: unknown) => chats.view(isChatId(id) ? id : null))
  ipcMain.handle('chats:move', (_e, id: unknown, team: unknown) => (isChatId(id) && isTeam(team) ? moveChat(id, team) : 'Unbekanntes Team.'))
  ipcMain.handle('chat:busy', () => [...new Set([...busy].map(laneTeam))])
  ipcMain.handle('chat:unqueue', (_e, team: unknown, id: unknown) => {
    const entry = isTeam(team) && typeof id === 'string' ? queue.all().find((q) => q.team === team && q.id === id) : undefined
    if (entry && queue.remove(entry.team, entry.id)) {
      say(entry.team, 'note', 'Master', 'Aus der Warteschlange genommen.', entry.chatId)
      // AUFTRAG: ein herausgenommener Auftrag kommt nicht zurück: der Auftraggeber macht ohne weiter.
      if (entry.options?.auftragVon) auftragOhneErgebnis(entry.options.auftragVon, 'Thomas hat ihn aus der Warteschlange genommen.')
    }
  })
  ipcMain.handle('task:get', (_e, team: unknown) => (isTeam(team) ? pipeline.task(team) : null))
  ipcMain.handle('usage:today', () => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return ledger.summary(d)
  })
  ipcMain.handle('vault:notes', (_e, q: unknown) => vault.search(typeof q === 'string' ? q : ''))
  ipcMain.handle('vault:note', (_e, id: unknown) => (typeof id === 'string' ? vault.read(id) : null))
  ipcMain.handle('vault:graph', () => vault.graph())
  ipcMain.handle('vault:open', () => shell.openPath(VAULT_DIR))
  ipcMain.handle('attention:list', () => attention.list())
  ipcMain.handle('attention:resolve', async (_e, id: unknown, action: unknown) => {
    if (typeof id !== 'string' || typeof action !== 'string') return
    const item = attention.resolve(id, action)
    if (!item) return
    if (action.startsWith('umsetzung:')) return implementer.resolve(item, action)
    // ENTWURF: „Umsetzung starten“ öffnet das Fenster der Umsetzung im Fenster (Master.tsx), hier ist nichts zu tun.
    if (action.startsWith('umsetzen:')) return
    // LIEFERN: Folgeaufträge und neuer Versuch nach einem Halt beim Ausliefern.
    if (action.startsWith('liefern:')) return lieferAktion(item, action)
    if (canvasHub.resolveFromMaster(item, action)) return
    if (action === 'open-connections') {
      win?.webContents.send('menu:command', 'connections:github')
      return
    }
    // Rückfrage „Welches Team soll das machen?“: die Wahl startet den wartenden Auftrag.
    if (action.startsWith('team:') && item.chatId) {
      const team = action.slice(5)
      if (isTeam(team)) assignChat(item.chatId, team, { by: 'du', reason: 'von dir gewählt' })
      return
    }
    if (item.kind === 'freigabe') {
      const answer = approvals.get(item.id)
      approvals.delete(item.id)
      // „Immer erlauben“ und „Für diese Aufgabe erlauben“ bei Freigaben des Main-Prozesses (remotion_rendern).
      // Andere Freigaben haben diese Rückrufe nicht: dort bleibt jede andere Aktion als „approve“ ein Nein.
      if (action === 'allow-project') answer?.always?.()
      if (action === 'allow-task') answer?.forTask?.()
      if (action === 'allow-request' && answer?.anfrage && pipeline.task(answer.team)?.id === item.taskId) anfragen.erteilen(item.taskId)
      answer?.answer(action === 'approve' || (action === 'allow-request' && !!answer.anfrage) || (action === 'allow-project' && !!answer?.always) || (action === 'allow-task' && !!answer?.forTask))
      const p = permissions.get(item.id)
      permissions.delete(item.id)
      if (p) {
        // Die Freigabe der Anfrage gilt nur, solange dieselbe Aufgabe läuft.
        if (action === 'allow-request' && pipeline.task(p.team)?.id === p.taskId) anfragen.erteilen(p.taskId)
        // Gilt nur, solange dieselbe Aufgabe läuft (TaskGrants vergisst sie mit dem Ende).
        if (action === 'allow-task' && p.fuerAufgabe) grants.grant(p.fuerAufgabe.team, p.taskId, p.fuerAufgabe.key)
        const allow = action === 'allow' || (action === 'allow-request' && item.actions.some((a) => a.id === 'allow-request')) || (action === 'allow-task' && !!p.fuerAufgabe)
        workers.get(p.team)?.postMessage({ type: 'permission-reply', permId: p.permId, allow } satisfies WorkerRequest)
      }
      // Gibt es keine weitere offene Freigabe des Teams, läuft die Aufgabe sichtbar weiter.
      const plane: Lane = p?.team ?? answer?.team ?? item.team
      if (![...permissions.values()].some((x) => x.team === plane) && ![...approvals.values()].some((x) => x.team === plane) && !canvasHub.hasPending(plane)) pipeline.unpause(plane)
      return
    }
    if (!item.taskId) return
    const task = pipeline.byId(item.taskId)
    if (!task) return
    // Ergebnis prüfen: Thomas gibt frei, wahlweise mit Push und Pull Request.
    if (item.kind === 'ergebnis' || (item.kind === 'neustart' && action === 'push')) {
      if (action === 'discard') {
        pipeline.discard(task.id, 'Ergebnis verworfen.')
        return void chatLoslassen(task)
      }
      if (item.kind === 'ergebnis') pipeline.confirm(task.id)
      if (action === 'approve') return
      // LIEFERN: ein Klick, der Rest läuft im Hintergrund mit Zeilen im Chat. Halt: eigener Eintrag mit dem nächsten Schritt.
      const bis = action === 'approve-merge' ? 'merge' : action === 'approve-pr' ? 'pr' : 'push'
      void ausliefern(task.id, bis).then((r) => {
        if (!r.grund || r.halt) {
          if (!r.grund && bis === 'pr') void pullRequestFor(pipeline.byId(task.id))
          return
        }
        say(task.team, 'error', '', r.grund, task.chatId)
        attention.add({ team: task.team, taskId: task.id, chatId: item.chatId, kind: item.kind, title: item.title, detail: `${item.detail.split('\n\nLetzter Versuch ging nicht:')[0]}\n\nLetzter Versuch ging nicht: ${r.grund}`, actions: item.actions })
      })
      return
    }
    // ANHALTEN: „Fortsetzen“ oder „Verwerfen“ einer angehaltenen Aufgabe, „Fortsetzen“ nach einem Neustart.
    if (item.kind === 'angehalten' || (item.kind === 'neustart' && action === 'resume')) {
      if (action === 'discard') return verwerfenAngehalten(task)
      if (action !== 'resume') return
      const err = fortsetzen(task.id)
      if (err) {
        say(task.team, 'error', '', err, task.chatId)
        const { id: _id, at: _at, resolved: _r, ...rest } = item
        attention.add(rest)
      }
      return
    }
    if (item.kind === 'neustart') {
      if (action === 'discard') {
        pipeline.discard(task.id, 'Durch Neustart beendete Aufgabe verworfen.')
        return void chatLoslassen(task)
      }
      if (action === 'restart') {
        pipeline.discard(task.id, 'Durch Neustart beendet. Die Aufgabe startet neu.')
        if (task.implement && (await implementer.restart(task))) return
        // Gleicher Text. Die Zeile mit den Skills setzt send wieder aus den /namen zusammen.
        void send(task.team, task.text.split('\n\nVerbindliche Skills für diese Aufgabe:')[0], undefined, {}, 'du', task.chatId)
      }
      return
    }
    if (item.kind === 'eskalation' || item.kind === 'budget' || item.kind === 'fehler') {
      if (action === 'discard') return void pipeline.resolve(item.taskId, action).then(() => chatLoslassen(pipeline.byId(item.taskId!) ?? task))
      // PARALLEL: die Aufgabe läuft in ihrer Spur weiter; ist die belegt, in einer anderen freien Spur des Teams.
      const t0 = pipeline.byId(item.taskId)
      const own = t0 ? laneOf(t0) : item.team
      // Ein Chat, eine laufende Aufgabe: arbeitet sein Chat schon an etwas Neuem, bleibt der Eintrag offen.
      const chatRuns = item.chatId ? laneOfChat(item.team, item.chatId) || (chatWaits(item.chatId) && pipeline.byChat(item.chatId)?.id !== item.taskId ? 'wartet' : undefined) || (chatHalted(item.chatId) && pipeline.byChat(item.chatId)?.id !== item.taskId ? 'angehalten' : undefined) : undefined
      // Arbeitet die Aufgabe direkt im Projektordner, darf dort nicht gleichzeitig eine andere arbeiten.
      const ordner = t0?.workspace?.path && !t0.workspace.worktree && !t0.workspace.chat ? t0.workspace.path : undefined
      const folderRuns = ordner && !chatRuns ? !folders.claim(folderKey(ordner), t0!.id, taskRuns) : false
      if (chatRuns || folderRuns) {
        const { id: _id, at: _at, resolved: _r, ...rest } = item
        attention.add(rest)
        say(item.team, 'note', 'Master', chatRuns === 'angehalten' ? 'In diesem Chat ist eine andere Aufgabe angehalten. Setz sie fort oder verwirf sie. Der Eintrag bleibt im Master offen.' : chatRuns ? 'In diesem Chat läuft gerade eine andere Aufgabe. Der Eintrag bleibt im Master offen.' : 'Im Projektordner arbeitet gerade eine andere Aufgabe. Der Eintrag bleibt im Master offen.', item.chatId)
        return
      }
      const lane = !busy.has(own) ? own : freeLane(item.team, (l) => busy.has(l), heldLanes())
      if (lane !== own) pipeline.setLane(item.taskId, lane)
      busy.add(lane, t0?.chatId)
      void pipeline.resolve(item.taskId, action).finally(() => release(lane))
    }
  })
  ipcMain.handle('board:cards', (_e, q: unknown, cat: unknown) => board.cards(typeof q === 'string' ? q : '', typeof cat === 'string' ? cat : ''))
  const added = (card: Card | null, fresh: boolean): Card | null => {
    if (card) {
      boardChanged()
      if (fresh && card.review && card.kind !== 'image') categorize(card)
    }
    return card
  }
  ipcMain.handle('board:addText', (_e, title: unknown, text: unknown, source: unknown, team: unknown) => {
    if (typeof text !== 'string' || !text.trim()) return null
    return added(board.addText(typeof title === 'string' ? title : '', text, source === 'chat' ? 'chat' : 'paste', { team: isTeam(team) ? team : undefined }), true)
  })
  ipcMain.handle('settings:figmaSet', () => !!secretOr('FIGMA_TOKEN'))
  ipcMain.handle('settings:blendkitSet', () => schluesselOk(secretOr('BLENDKIT_API_KEY')))
  // Figma-Bibliotheken (Kit-Dateien), aus denen Agenten Bauteile 1:1 holen.
  ipcMain.handle('figma:bibliotheken', () => figmaLibs().map((l) => ({ ...l, anzahl: liesIndex(FIGMA_DIR, l.key)?.elemente.length ?? null })))
  ipcMain.handle('figma:bibliothekAdd', async (_e, link: unknown): Promise<{ ok: boolean; text: string }> => {
    const url = typeof link === 'string' ? link.trim() : ''
    if (isFigmaCommunity(url)) return { ok: false, text: COMMUNITY_HINWEIS }
    const fig = parseFigmaUrl(url)
    if (!fig) return { ok: false, text: 'Das ist kein Figma-Link auf eine Datei. Kopiere den Link aus Figma (figma.com/design/…).' }
    const token = secretOr('FIGMA_TOKEN')
    if (!token) return { ok: false, text: 'Trag zuerst oben das Figma-Token ein.' }
    const vorher = figmaLibs()
    if (vorher.some((l) => l.key === fig.key)) return { ok: false, text: 'Diese Datei ist schon verbunden.' }
    if (vorher.length >= 12) return { ok: false, text: 'Höchstens 12 Bibliotheken. Entferne zuerst eine.' }
    const idx = await ladeIndex(fig.key, token, { dir: FIGMA_DIR, apiFetch: (u, init) => net.fetch(String(u), init as RequestInit), neu: true })
    if (typeof idx === 'string') return { ok: false, text: idx }
    // Erst nach dem Lesen laden: in der Zwischenzeit gespeicherte Einstellungen bleiben erhalten.
    const st = loadSettings(SETTINGS_FILE)
    st.figmaBibliotheken = figmaBibliothekenOf([...(st.figmaBibliotheken ?? []), { key: fig.key, name: idx.datei }])
    saveSettings(SETTINGS_FILE, st)
    return { ok: true, text: `„${idx.datei}“: ${idx.elemente.length} Bauteile gefunden${idx.unvollstaendig ? ' (nicht alle Ebenen gelesen)' : ''}.` }
  })
  ipcMain.handle('figma:bibliothekRemove', (_e, key: unknown) => {
    const st = loadSettings(SETTINGS_FILE)
    const rest = (st.figmaBibliotheken ?? []).filter((l) => l.key !== key)
    if (rest.length) st.figmaBibliotheken = rest
    else delete st.figmaBibliotheken
    saveSettings(SETTINGS_FILE, st)
    return true
  })
  ipcMain.handle('video:status', () => videos.status())
  // VERBESSERN: Video-Karte mit Wünschen zurück an Kritiker und Team.
  ipcMain.handle('video:verbessern', (_e, karte: unknown, wuensche: unknown) => videoVerbessern(karte, wuensche))
  // LEITPLANKEN: Regeln, Hook-Ideen, Mindestlatte und Posting-Zeiten (leitplanken.ts).
  registerLeitplanken(ipcMain, leitplanken, () => win)
  // STUDIO: Live-Sicht auf die Video-Produktion (studio.ts).
  ipcMain.handle('studio:liste', () => studio.liste())
  ipcMain.handle('studio:einstellungen', () => studio.einstellungen())
  ipcMain.handle('studio:setEinstellungen', (_e, patch: unknown) => studio.setEinstellungen(patch))
  ipcMain.handle('studio:clipFreigabe', (_e, id: unknown, karte: unknown, ok: unknown, grund: unknown) => studio.clipFreigabe(id, karte, ok, grund))
  ipcMain.handle('studio:entfernen', (_e, id: unknown) => studio.entfernen(id))
  ipcMain.handle('studio:gepostet', (_e, id: unknown, an: unknown, link: unknown) => studio.gepostetSetzen(id, an, link))
  // HOCHLADEN VON HAND: Text in die Zwischenablage, Videodatei im Finder/Explorer zeigen, Upload-Seite im Browser öffnen.
  ipcMain.handle('studio:hochladen', async (_e, id: unknown, ziel: unknown) => {
    const p = typeof id === 'string' ? studio.get(id) : undefined
    if (!p?.video) return { fehler: 'Es gibt noch keine fertige Fassung.' }
    if (ziel !== 'tiktok' && ziel !== 'meta' && ziel !== 'youtube') return { fehler: 'Unbekanntes Ziel.' }
    const c = board.card(p.video.karte)
    const datei = c?.asset ? join(board.assets, c.asset) : ''
    if (!datei || !existsSync(datei)) return { fehler: 'Die Videodatei liegt nicht mehr in den Medien.' }
    const text = hochladenText(p, ziel as HochladenZiel)
    if (text) clipboard.writeText(text)
    shell.showItemInFolder(datei)
    await shell.openExternal(HOCHLADEN[ziel as HochladenZiel].url)
    studio.notiz(p.id, `Zum Hochladen geöffnet: ${HOCHLADEN[ziel as HochladenZiel].name}${text ? ', Text kopiert' : ''}.`)
    return { kopiert: !!text, seite: HOCHLADEN[ziel as HochladenZiel].name }
  })
  ipcMain.handle('studio:captionErzeugen', (_e, id: unknown) => (typeof id === 'string' ? captionErzeugen(id) : { fehler: 'Ungültig.' }))
  ipcMain.handle('studio:caption', (_e, id: unknown, text: unknown) => {
    const r = studio.captionSetzen(id, text)
    const k = typeof id === 'string' ? studio.get(id)?.video?.karte : undefined
    if (k) void autoPlanen(k).catch(() => undefined)
    return r
  })
  // STUDIO: Neues Video direkt aus dem Studio: Auftrag an Marketing in einem eigenen Chat.
  ipcMain.handle('studio:youtube', (_e, id: unknown, patch: unknown) => studio.youtubeSetzen(id, patch))
  ipcMain.handle('studio:neu', (_e, text: unknown, format: unknown) => {
    const t = typeof text === 'string' ? text.trim().slice(0, 4000) : ''
    if (t.length < 5) return { fehler: 'Beschreib kurz, worum es im Video gehen soll.' }
    const tutorial = format === 'tutorial'
    const titel = `${tutorial ? 'Tutorial' : 'Video'}: ${t.split('\n')[0].slice(0, 60)}`
    const chat = chats.create('marketing', { title: titel })
    const auftrag = tutorial
      ? `Neues Tutorial für YouTube aus dem Studio. Schreib den Tutorial-Brief (Skill „Tutorial-Brief“) und gib ihn an Content. Speichere Titel, Beschreibung mit Kapitelmarken und Tags mit studio_youtube.\n\n${t}`
      : `Neues Video aus dem Studio. Schreib den Video-Brief und gib ihn an Content. Schreib auch die Caption zum Posten (studio_caption).\n\n${t}`
    void send('marketing', auftrag, undefined, {}, 'du', chat.id)
    chatsChanged()
    return { chatId: chat.id, team: 'marketing' }
  })
  ipcMain.handle('studio:anhalten', (_e, id: unknown) => {
    const p = typeof id === 'string' ? studio.get(id) : undefined
    if (!p) return 'Diese Produktion gibt es nicht.'
    const aktiv = p.aufgaben.filter((a) => a.aktiv && a.chatId)
    if (!aktiv.length) return 'Gerade arbeitet kein Team an diesem Video.'
    for (const a of aktiv) anhalten(a.team, a.chatId!)
    studio.notiz(p.id, `Du hast ${aktiv.length === 1 ? 'die Arbeit' : `${aktiv.length} Aufgaben`} angehalten.`)
    return 'Angehalten.'
  })
  ipcMain.handle('studio:senden', (_e, id: unknown, text: unknown) => {
    const p = typeof id === 'string' ? studio.get(id) : undefined
    const t = typeof text === 'string' ? text.trim().slice(0, 4000) : ''
    if (!p || !t) return { fehler: 'Keine Änderungen zum Schicken.' }
    // Fertiges Video: über „Verbessern“ (Kritiker prüft jede Änderung). Sonst in die laufende Aufgabe, bevorzugt beim Content-Team.
    if (p.video) {
      const r = videoVerbessern(p.video.karte, t)
      if (!('fehler' in r)) studio.notiz(p.id, `Du hast ${t.split('\n').length} Änderung${t.includes('\n') ? 'en' : ''} als „Verbessern“ geschickt.`)
      return r
    }
    const ziel = p.aufgaben.find((a) => a.aktiv && a.team === 'content' && a.chatId) ?? p.aufgaben.find((a) => a.aktiv && a.chatId) ?? p.aufgaben.find((a) => a.id === p.id && a.chatId)
    if (!ziel?.chatId) return { fehler: 'Gerade arbeitet kein Team an diesem Video, und es gibt noch keine fertige Fassung.' }
    say(ziel.team, 'note', 'Studio', `Änderungen von Thomas aus dem Studio:\n${t}`, ziel.chatId)
    const antwort = aenderungAnTeam(ziel.chatId, ziel.id, `Änderungen aus dem Studio (Timeline):\n${t}`)
    studio.notiz(p.id, `Du hast Änderungen an ${teamDef(ziel.team).name} geschickt. ${antwort}`)
    return { chatId: ziel.chatId, team: ziel.team }
  })
  ipcMain.handle('video:set', (_e, patch: unknown) => {
    if (!isObject(patch)) return 'Ungültig.'
    const r = saveVideoConfig(join(ROOT, 'video.json'), { ...(typeof patch.voice === 'string' ? { voice: patch.voice } : {}), ...(typeof patch.ffmpeg === 'string' ? { ffmpeg: patch.ffmpeg } : {}) })
    return typeof r === 'string' ? r : videos.status()
  })
  // VIDEO-EDITOR: Skripte, Screens aus dem Canvas, Render, Stil-Vorlagen.
  const skripteChanged = (): void => win?.webContents.send('video:skripteChanged')
  ipcMain.handle('video:skripte', () => skripte.list())
  ipcMain.handle('video:skriptSave', (_e, input: unknown) => {
    if (!isObject(input)) return 'Ungültig.'
    const r = skripte.save({ id: typeof input.id === 'string' && input.id ? input.id : undefined, titel: input.titel, text: input.text, notiz: input.notiz }, 'du')
    if (typeof r !== 'string') skripteChanged()
    return r
  })
  ipcMain.handle('video:skriptRemove', (_e, id: unknown) => {
    const ok = typeof id === 'string' && skripte.remove(id)
    if (ok) skripteChanged()
    return ok
  })
  ipcMain.handle('video:canvasElements', () => {
    const pages = new Map(canvasHub.canvas.pages().map((p) => [p.id, p.name]))
    return canvasHub.canvas
      .list()
      .map((e) => {
        const v = e.versions[e.versions.length - 1]
        return v ? { id: e.id, name: e.name || 'Element', seite: pages.get(e.pageId) ?? '', w: v.w, h: v.h } : null
      })
      .filter(Boolean)
  })
  const thumbs = new Map<string, string>()
  ipcMain.handle('video:canvasThumb', async (_e, id: unknown) => {
    const el = typeof id === 'string' ? canvasHub.canvas.get(id) : null
    if (!el || !el.versions.length) return null
    const key = `${el.id}@${el.versions[el.versions.length - 1].n}`
    if (thumbs.has(key)) return thumbs.get(key)
    try {
      const im = nativeImage.createFromBuffer(await shootCanvas(el, null))
      const w = Math.min(480, im.getSize().width)
      const url = `data:image/jpeg;base64,${im.resize({ width: w, quality: 'good' }).toJPEG(82).toString('base64')}`
      if (thumbs.size > 200) thumbs.clear()
      thumbs.set(key, url)
      return url
    } catch {
      return null
    }
  })
  // Gleiche Fassung und gleicher Ausschnitt = gleiche Karte, damit das Board nicht vollläuft.
  const screenCache = join(ROOT, 'video', 'editor-screens.json')
  ipcMain.handle('video:screen', async (_e, input: unknown) => {
    if (!isObject(input) || typeof input.element !== 'string') return 'Ungültig.'
    const el = canvasHub.canvas.get(input.element)
    if (!el || !el.versions.length) return 'Das Canvas-Element gibt es nicht mehr.'
    const a = isObject(input.ausschnitt) ? input.ausschnitt : null
    const crop = a ? { x: Number(a.x), y: Number(a.y), w: Number(a.w), h: Number(a.h) } : null
    if (crop && ![crop.x, crop.y, crop.w, crop.h].every((n) => Number.isFinite(n) && n >= 0) ) return 'Ungültiger Ausschnitt.'
    if (crop && (crop.w < 20 || crop.h < 20)) return 'Der Ausschnitt ist zu klein.'
    const key = `${el.id}@${el.versions[el.versions.length - 1].n}${crop ? `:${[crop.x, crop.y, crop.w, crop.h].map(Math.round).join(',')}` : ''}`
    const cache = readJson<Record<string, unknown>>(screenCache, {}, { valid: isObject }) as Record<string, string>
    const known = cache[key] ? board.cards().find((c) => c.id === cache[key] && !c.archived && c.kind === 'image' && c.asset) : undefined
    if (known?.asset) return { id: known.id, asset: known.asset, name: el.name }
    const png = await shootCanvas(el, crop)
    const r = board.addFile(`${el.name || 'screen'}${crop ? '-ausschnitt' : ''}.png`, png, 'generiert', { title: `${el.name || 'Screen aus dem Canvas'}${crop ? ' (Ausschnitt)' : ''}`, origin: 'canvas', only: 'image', category: 'Content', tags: ['canvas', 'screen', 'video-editor'] })
    if (typeof r === 'string') return r
    cache[key] = r.id
    mkdirSync(join(ROOT, 'video'), { recursive: true })
    writeJson(screenCache, cache)
    boardChanged()
    return { id: r.id, asset: r.asset ?? '', name: el.name }
  })
  ipcMain.handle('video:render', async (_e, raw: unknown) => {
    const parsed = parseDrehbuch(raw)
    if (!parsed.ok) return `Drehbuch nicht angenommen:\n- ${parsed.fehler.join('\n- ')}`
    return videos.tool('content', { drehbuch: parsed.drehbuch }).catch((e: unknown) => `Render fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`)
  })
  // KLANG: zwei Musik-Varianten zum Anhören und Wählen im Editor.
  ipcMain.handle('video:klangVarianten', async (_e, raw: unknown) => {
    const o = isObject(raw) ? raw : {}
    const dauer = typeof o.dauer === 'number' && Number.isFinite(o.dauer) ? o.dauer : 30
    return videos.klangVarianten(typeof o.beschreibung === 'string' ? o.beschreibung : '', dauer).catch((e: unknown) => `Nicht erzeugt: ${e instanceof Error ? e.message : String(e)}`)
  })
  // Klang-Baustein der Marke (für das Content-Team) als Vorschlag für die Beschreibung.
  ipcMain.handle('video:klangMarke', () => {
    const b = blocksFor(board.blocks(), 'content').find((x) => x.kind === 'klang')
    return b ? { name: b.name, text: b.usage || b.purpose || b.details.slice(0, 200) } : null
  })
  const vorlagenFile = join(ROOT, 'video', 'vorlagen.json')
  const vorlagen = (): VideoVorlage[] => readJson<VideoVorlage[]>(vorlagenFile, [], { valid: (v): v is VideoVorlage[] => Array.isArray(v) }).filter((x) => isObject(x) && typeof x.name === 'string' && isObject(x.stil))
  ipcMain.handle('video:vorlagen', () => vorlagen())
  ipcMain.handle('video:vorlageSave', (_e, v: unknown) => {
    if (!isObject(v) || typeof v.name !== 'string' || !v.name.trim() || !isObject(v.stil)) return vorlagen()
    const name = v.name.trim().slice(0, 60)
    // Nur bekannte Stil-Felder mit dem Typ des Standards übernehmen.
    const stil = Object.fromEntries(Object.entries(STANDARD_STIL).map(([k, d]) => [k, typeof (v.stil as Record<string, unknown>)[k] === typeof d ? (v.stil as Record<string, unknown>)[k] : d])) as VideoVorlage['stil']
    const next = [{ name, stil }, ...vorlagen().filter((x) => x.name !== name)].slice(0, 30)
    mkdirSync(join(ROOT, 'video'), { recursive: true })
    writeJson(vorlagenFile, next)
    return next
  })
  ipcMain.handle('video:vorlageRemove', (_e, name: unknown) => {
    const next = vorlagen().filter((x) => x.name !== name)
    mkdirSync(join(ROOT, 'video'), { recursive: true })
    writeJson(vorlagenFile, next)
    return next
  })
  ipcMain.handle('board:addUrl', async (_e, url: unknown) => {
    if (typeof url !== 'string') return null
    // Figma: Frames kommen als Bilder ins Board, mit Link zurück in die Datei. Ohne Token bleibt es ein Link mit Hinweis.
    const fig = parseFigmaUrl(url.trim())
    if (fig) {
      const token = secretOr('FIGMA_TOKEN')
      const imgs = token ? await exportFigma(fig, token, { apiFetch: (u, init) => net.fetch(String(u), init as RequestInit), fetchFn: (u, init) => net.fetch(u, init) }) : 'Für Figma fehlt das Token. Trag es unter Verbindungen ein, dann holt BaxOS die Bilder.'
      if (typeof imgs === 'string') {
        const card = board.addUrl(url, 'url', { title: 'Figma' })
        if (card) board.update(card.id, { note: imgs })
        boardChanged()
        return card
      }
      let first: Card | null = null
      for (const im of imgs) {
        const r = board.addFile(`${im.name}.png`, im.data, 'url', { title: im.name, url: url.trim(), origin: 'figma', only: 'image' })
        if (typeof r !== 'string' && !first) first = r
      }
      boardChanged()
      return first
    }
    const before = board.cards().length
    const card = board.addUrl(url, 'url')
    const fresh = board.cards().length > before
    // Titel und Vorschaubild der Seite im Hintergrund, über den sicheren Abruf. Liefert die Seite nichts, bleibt die Karte ein Link.
    if (card && fresh) {
      const title = card.title
      void fetchLinkPreview(card.url!).then((pv) => {
        if (board.applyPreview(card.id, pv, title)) boardChanged()
      })
    }
    return added(card, fresh)
  })
  ipcMain.handle('board:addFile', (_e, name: unknown, data: unknown, source: unknown, extra: unknown) => {
    if (typeof name !== 'string' || !(data instanceof ArrayBuffer)) return 'Die Datei ließ sich nicht lesen.'
    if (data.byteLength > MEDIA_MAX.video) return `„${name}“ ist zu groß.`
    const x = extra as { poster?: unknown; ratio?: unknown } | null
    const r = board.addFile(name, Buffer.from(data), source === 'paste' ? 'paste' : source === 'claude' ? 'claude' : 'drop', {
      poster: x?.poster instanceof ArrayBuffer && x.poster.byteLength <= MEDIA_MAX.image ? Buffer.from(x.poster) : undefined,
      ratio: typeof x?.ratio === 'number' ? x.ratio : undefined
    })
    if (typeof r === 'string') return r
    boardChanged()
    return r
  })
  // Große Dateien (Videos bis 2 GB): der Pfad kommt aus dem Vorabskript (webUtils), gelesen wird gestreamt, nie ganz.
  ipcMain.handle('board:addFilePath', async (_e, path: unknown, name: unknown, source: unknown, extra: unknown) => {
    if (typeof path !== 'string' || !path || typeof name !== 'string') return 'Die Datei ließ sich nicht lesen.'
    const x = extra as { poster?: unknown; ratio?: unknown } | null
    const r = await board.addFilePath(path, name, source === 'paste' ? 'paste' : 'drop', {
      poster: x?.poster instanceof ArrayBuffer && x.poster.byteLength <= MEDIA_MAX.image ? Buffer.from(x.poster) : undefined,
      ratio: typeof x?.ratio === 'number' ? x.ratio : undefined
    })
    if (typeof r === 'string') return r
    boardChanged()
    return r
  })
  ipcMain.handle('board:setPoster', (_e, id: unknown, data: unknown) => {
    if (typeof id !== 'string' || !(data instanceof ArrayBuffer) || data.byteLength > MEDIA_MAX.image) return 'Das Vorschaubild muss ein Bild bis 50 MB sein.'
    const r = board.setPoster(id, Buffer.from(data))
    if (typeof r !== 'string') boardChanged()
    return r
  })
  ipcMain.handle('board:triage', (_e, ids: unknown, action: unknown, category: unknown) => {
    if (!Array.isArray(ids) || (action !== 'keep' && action !== 'discard')) return
    if (board.triage(ids.filter((x): x is string => typeof x === 'string').slice(0, 500), action, isCategory(category) ? category : undefined)) boardChanged()
  })
  ipcMain.handle('blocks:list', () => board.blocks())
  ipcMain.handle('blocks:save', (_e, b: unknown) => {
    if (!b || typeof b !== 'object') return 'Der Baustein ist leer.'
    const r = board.saveBlock(b as Parameters<Board['saveBlock']>[0])
    if (typeof r !== 'string') boardChanged()
    return r
  })
  ipcMain.handle('blocks:remove', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    board.removeBlock(id)
    boardChanged()
  })
  // 3D-Dateien: Blender oder Standardprogramm, oder im Ordner zeigen. Der Pfad kommt nur aus der Karte.
  ipcMain.handle('board:modelBytes', (_e, id: unknown) => {
    const c = typeof id === 'string' ? board.card(id) : null
    if (!c || c.kind !== 'model' || !c.asset || !ASSET_NAME.test(c.asset)) return null
    try {
      const bytes = readFileSync(join(board.assets, c.asset))
      return bytes.length > 300 * 1024 * 1024 ? null : { ext: c.asset.split('.').pop() ?? '', bytes }
    } catch {
      return null
    }
  })
  ipcMain.handle('board:modelOpener', () => (findBlender() ? 'blender' : 'standard'))
  // 3D: Szenen aus Blender für den Reiter 3D, Originalszene öffnen oder im Ordner zeigen.
  ipcMain.handle('blender:scenes', () => blenderJobs?.scenes() ?? [])
  ipcMain.handle('blender:open', async (_e, id: unknown, how: unknown) => {
    // Eine Kopie der aktuellen Fassung: Änderungen von Thomas überschreibt die nächste Fassung des Teams nie.
    let blend: string | null = null
    try {
      blend = blenderJobs?.blendFuerThomas(id) ?? null
    } catch {
      blend = null
    }
    if (!blend) return 'Die Szene wurde nicht gefunden.'
    if (how === 'folder') {
      shell.showItemInFolder(blend)
      return ''
    }
    const blender = findBlender()
    if (!blender) return 'Blender ist nicht installiert (blender.org, Standard-Ordner).'
    return new Promise<string>((resolve) => {
      // Losgelöst und ohne Ausgabe an BaxOS; ohne Autostart von Skripten aus der Datei; der Pfad ist ein eigenes Argument.
      const child = spawn(blender, ['--disable-autoexec', blend], { detached: true, stdio: 'ignore', windowsHide: false })
      child.once('error', (err) => resolve(`Blender ließ sich nicht starten: ${err.message.slice(0, 160)}`))
      child.once('spawn', () => {
        child.unref()
        resolve('')
      })
    })
  })
  ipcMain.handle('board:openModel', async (_e, id: unknown, how: unknown) => {
    const card = typeof id === 'string' ? board.card(id) : null
    if (!card || card.kind !== 'model' || !card.asset || !ASSET_NAME.test(card.asset)) return 'Die 3D-Datei wurde nicht gefunden.'
    const file = join(board.assets, card.asset)
    if (!insideAssets(board.assets, file) || !existsSync(file)) return 'Die 3D-Datei wurde nicht gefunden.'
    if (how === 'folder') {
      shell.showItemInFolder(file)
      return ''
    }
    const blender = findBlender()
    if (!blender) return shell.openPath(file)
    return new Promise<string>((resolve) => {
      const child = spawn(blender, blenderArgs(file), { detached: true, stdio: 'ignore', windowsHide: false })
      child.once('error', (err) => resolve(`Blender ließ sich nicht starten: ${err.message.slice(0, 160)}`))
      child.once('spawn', () => {
        child.unref()
        resolve('')
      })
    })
  })
  ipcMain.handle('board:addImage', (_e, name: unknown, data: unknown, source: unknown) => {
    if (typeof name !== 'string' || !(data instanceof ArrayBuffer) || data.byteLength > MEDIA_MAX.image) return null
    return added(board.addImage(name, Buffer.from(data), source === 'claude' ? 'claude' : source === 'paste' ? 'paste' : 'drop'), false)
  })
  ipcMain.handle('board:update', (_e, id: unknown, patch: unknown) => {
    if (typeof id === 'string' && patch && typeof patch === 'object' && board.update(id, patch as Parameters<Board['update']>[1])) boardChanged()
  })
  ipcMain.handle('board:remove', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    board.remove(id)
    boardChanged()
  })
  ipcMain.handle('artifact:get', (_e, id: unknown, version: unknown) => (typeof id === 'string' ? board.artifact(id, typeof version === 'number' ? version : undefined) : null))
  const mitgeliefert = mitgelieferteSkills(app.getAppPath())
  ipcMain.handle('skills:list', () => {
    // PROJEKTWISSEN: Standard-Skills je Team markieren.
    const std = loadSettings(SETTINGS_FILE).standardSkills ?? {}
    return skills.list().map((s) => ({ ...s, removable: !mitgeliefert.has(`${s.team}/${s.slug}`), ...(std[s.team]?.includes(s.slug) ? { standard: true } : {}) }))
  })
  ipcMain.handle('skills:remove', async (_e, team: unknown, slug: unknown) => {
    if (!isTeam(team) || typeof slug !== 'string') return 'Diesen Skill gibt es im Team nicht mehr.'
    const fehler = await entferneSkill({ skills, mitgeliefert, papierkorb: (p) => shell.trashItem(p) }, team, slug)
    if (fehler) return fehler
    library.zurueckziehen(team, slug)
    vault.reload()
    libraryChanged()
    return ''
  })
  ipcMain.handle('skills:body', (_e, team: unknown, slug: unknown, version: unknown) => (isTeam(team) && typeof slug === 'string' ? skills.body(team, slugify(slug), typeof version === 'string' ? version : undefined) : ''))
  ipcMain.handle('skills:rollback', (_e, team: unknown, slug: unknown, version: unknown) => {
    const s = isTeam(team) && typeof slug === 'string' && typeof version === 'string' ? skills.rollback(team, slugify(slug), version) : null
    if (!s) return
    askAfterSkillChange(cross(), s)
    libraryChanged()
  })
  ipcMain.handle('workflows:list', () => library.workflows())
  ipcMain.handle('workflows:save', (_e, team: unknown, name: unknown, taskId: unknown) => {
    if (!isTeam(team) || typeof name !== 'string') return null
    // Die Aufgabe des offenen Chats, nicht die jüngste des Teams.
    const task = taskFor(team, taskId)
    if (!task?.plan || task.plan.rueckfrage || task.status !== 'freigegeben') return null
    const w = library.saveWorkflow(team, name, task.plan)
    libraryChanged()
    generalizeWorkflow(w.id, w.auftrag, w.kriterien)
    return w
  })
  ipcMain.handle('workflows:run', (_e, id: unknown, team: unknown, input: unknown) => {
    if (typeof id !== 'string' || !isTeam(team)) return 'Workflow nicht gefunden.'
    if (laneOfChat(team, chats.resolve(team).id)) return 'Im zuletzt benutzten Chat des Teams läuft gerade eine Aufgabe. Starte den Workflow aus einem neuen Chat.'
    const values = typeof input === 'string' ? input : isObject(input) ? Object.fromEntries(Object.entries(input).filter((e): e is [string, string] => typeof e[1] === 'string').map(([k, v]) => [k.slice(0, 40), v.slice(0, 4000)])) : ''
    const p = library.planFor(id, values)
    if (!p) return 'Workflow nicht gefunden.'
    libraryChanged()
    const shown = (typeof values === 'string' ? values : Object.values(values).join(', ')).trim().slice(0, 200)
    void send(team, `Workflow „${p.workflow.name}“${shown ? `: ${shown}` : ''}`, { plan: p.plan, workflowId: p.workflow.id, name: p.workflow.name })
    return ''
  })
  ipcMain.handle('workflows:remove', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    library.removeWorkflow(id)
    libraryChanged()
  })
  ipcMain.handle('suggestions:list', () => library.suggestions())
  // Aus der rechten Leiste im Chat: zu „Skills und Lernen“ springen oder eine Karte im Board öffnen.
  // Läuft über die Befehle der Menüleiste, das Board öffnet die Karte, sobald es angezeigt wird.
  ipcMain.handle('ui:open', (_e, target: unknown) => {
    const t = isObject(target) ? target : null
    if (t?.kind === 'skills') win?.webContents.send('menu:command', 'skills')
    else if (t?.kind === 'scene' && blenderJobs?.blendOf(t.id)) {
      // 3D: Board öffnen, Reiter 3D, diese Szene gewählt.
      win?.webContents.send('menu:command', 'board')
      const id = t.id as string
      setTimeout(() => win?.webContents.send('board:scene', id), 150)
    }
    else if (t?.kind === 'card' && typeof t.id === 'string' && board.card(t.id)) {
      // MEDIEN: Ergebnisse der Teams öffnen in „Medien“, Referenzen im Referenz-Board.
      win?.webContents.send('menu:command', istMedium(board.card(t.id)!) ? 'medien' : 'board')
      const id = t.id
      setTimeout(() => win?.webContents.send('board:changed', id), 150)
    }
  })
  ipcMain.handle('suggestions:decide', (_e, id: unknown, accept: unknown) => {
    if (typeof id !== 'string') return
    const x = library.decide(id, accept === true)
    if (x && x.status === 'angenommen') {
      if (x.kind === 'skill') {
        const [from, slug] = x.ref.split('/')
        if (isTeam(from)) skills.copyTo(from, slug, x.toTeam)
      } else if (x.kind === 'skill-neu' && x.payload) {
        const own = x.fromTeam === x.toTeam
        const s = skills.create(x.toTeam, x.payload.name || x.title.replace(/^Neuer Skill aus (dem Video )?„|“$/g, ''), x.payload.description, x.payload.body, own ? {} : { derivedFrom: x.ref })
        if (s && own) askAfterSkillChange(cross(), s)
      } else if (x.kind === 'skill-update' && x.payload?.slug) {
        const own = x.fromTeam === x.toTeam
        const s = skills.improve(x.toTeam, x.payload.slug, x.payload.body, own ? x.why || 'Vorschlag übernommen' : `neue Fassung von ${x.ref} übernommen`) ?? skills.create(x.toTeam, x.payload.name || x.payload.slug, x.payload.description, x.payload.body, own ? {} : { derivedFrom: x.ref })
        // Eigene Änderungen gehen als Frage an passende Teams und als neue Fassung an Kopien. Übernommene Fassungen nicht weiter.
        if (s && own) askAfterSkillChange(cross(), s)
      } else if (x.kind === 'merksatz' && x.payload) {
        merksaetze.merken(x.toTeam, { stichwort: x.payload.description, regel: x.payload.body, ...(x.payload.slug ? { ersetzt: x.payload.slug } : {}) }, x.why)
      } else if (x.kind === 'notiz') {
        const n = vault.read(x.ref)
        if (n) vault.write(`teams/${x.toTeam}`, `hinweis-${n.id}`, `---\ntype: learning\nteam: ${x.toTeam}\ntags: [hinweis]\n---\n# Hinweis: ${n.title}\n\nVom ${x.fromTeam}-Team, relevant für dieses Team: ${x.why}\n\nSiehe [[${n.id}]].\n`)
      }
      vault.reload()
    }
    libraryChanged()
  })
  const target = (v: unknown): TeamId | 'shared' | null => (v === 'shared' ? 'shared' : isTeam(v) ? v : null)
  // MERKSÄTZE: Liste unter „Skills und Lernen“, ändern und löschen.
  ipcMain.handle('merksaetze:list', () => merksaetze.alle())
  ipcMain.handle('merksaetze:update', (_e, id: unknown, patch: unknown) => {
    if (typeof id !== 'string' || !patch || typeof patch !== 'object') return null
    const p = patch as Record<string, unknown>
    return merksaetze.aendern(id, { ...(typeof p.stichwort === 'string' ? { stichwort: p.stichwort } : {}), ...(typeof p.regel === 'string' ? { regel: p.regel } : {}) })
  })
  ipcMain.handle('merksaetze:remove', (_e, id: unknown) => (typeof id === 'string' ? merksaetze.entfernen(id) : false))
  ipcMain.handle('learn:text', (_e, team: unknown, title: unknown, text: unknown) => {
    const t = target(team)
    if (!t || typeof text !== 'string') return 'Bitte Ziel und Text angeben.'
    return learnFromText(t, typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : 'Lernmaterial', text, 'eingefügter Text')
  })
  ipcMain.handle('learn:file', async (_e, team: unknown) => {
    const t = target(team)
    if (!t || !win) return 'Bitte ein Ziel wählen.'
    const pick = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Transkript, Video oder Audio', extensions: ['txt', 'srt', 'vtt', 'md', 'mp4', 'mov', 'mkv', 'webm', 'mp3', 'm4a', 'wav'] }] })
    const file = pick.filePaths[0]
    if (pick.canceled || !file) return ''
    const name = basename(file).replace(/\.[^.]+$/, '').slice(0, 80)
    if (/\.(txt|srt|vtt|md)$/i.test(file)) return learnFromText(t, name, readFileSync(file, 'utf8'), basename(file))
    learnStatus(`„${name}“: Transkript wird erstellt, das kann einige Minuten dauern …`)
    try {
      return learnFromText(t, name, await transcribe(file), basename(file))
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Transkript fehlgeschlagen.'
      learnStatus(`„${name}“: ${msg}`)
      return msg
    }
  })
  ipcMain.handle('motion:list', () => library.motion())
  ipcMain.handle('motion:save', (_e, b: unknown) => {
    const m = b as { id?: unknown; name?: unknown; nodes?: unknown; edges?: unknown } | null
    if (m && typeof m.id === 'string' && typeof m.name === 'string' && Array.isArray(m.nodes) && Array.isArray(m.edges)) library.saveMotion(m as Parameters<Library['saveMotion']>[0])
  })
  ipcMain.handle('motion:remove', (_e, id: unknown) => {
    if (typeof id === 'string') library.removeMotion(id)
  })
  ipcMain.handle('motion:run', (_e, id: unknown, team: unknown) => {
    const b = library.motion().find((x) => x.id === id)
    if (!b || !isTeam(team)) return 'Board nicht gefunden.'
    const c = connectorsFor(loadSettings(SETTINGS_FILE), team, env())
    if (!c.labels.includes('Bild- und Videogenerierung')) return `Für das ${teamDef(team).name}-Team ist keine Bild- und Videogenerierung verbunden. Richte sie unter Verbindungen ein.`
    if (laneOfChat(team, chats.resolve(team).id)) return 'Im zuletzt benutzten Chat des Teams läuft gerade eine Aufgabe. Starte das Board aus einem neuen Chat.'
    const brief = motionBrief(b, (cid) => board.card(cid)?.title ?? null, (bid) => board.block(bid))
    if ('error' in brief) return brief.error
    void send(team, brief.text)
    return ''
  })
  ipcMain.handle('connectors:list', () => connectorInfos(loadSettings(SETTINGS_FILE), (n) => secrets.has(n) || !!process.env[n]))
  ipcMain.handle('connectors:update', (_e, id: unknown, patch: unknown) => {
    const st = loadSettings(SETTINGS_FILE)
    const c = typeof id === 'string' ? st.connectors[id] : undefined
    const p = patch as { enabled?: unknown; teams?: unknown } | null
    if (!c || !p) return
    if (typeof p.enabled === 'boolean') c.enabled = p.enabled
    // Feste Verbindungen (Roblox Studio) bleiben bei ihrem Team.
    if (c.fest) return saveSettings(SETTINGS_FILE, st)
    if (p.teams === 'alle') c.teams = 'alle'
    else if (Array.isArray(p.teams)) c.teams = p.teams.filter(isTeam)
    saveSettings(SETTINGS_FILE, st)
  })
  ipcMain.handle('connectors:add', (_e, input: unknown) => {
    const p = (input && typeof input === 'object' ? input : {}) as { label?: unknown; url?: unknown; header?: unknown; token?: unknown }
    const token = typeof p.token === 'string' ? p.token.trim() : ''
    if (token && !secrets.available()) return 'Auf diesem Rechner ist keine sichere Ablage verfügbar. Der Schlüssel kann nicht gespeichert werden.'
    const st = loadSettings(SETTINGS_FILE)
    const r = addCustomConnector(st, { label: p.label, url: p.url, header: p.header, token: token ? true : false })
    if ('error' in r) return r.error
    // Erst den Schlüssel ablegen, dann die Verbindung speichern: Scheitert die Ablage, bleibt nichts Halbes zurück.
    if (r.secret) {
      const err = secrets.set(r.secret, token)
      if (err) return err
    }
    saveSettings(SETTINGS_FILE, st)
    return ''
  })
  ipcMain.handle('connectors:remove', (_e, id: unknown) => {
    const st = loadSettings(SETTINGS_FILE)
    const names = removeCustomConnector(st, id)
    if (!names) return
    saveSettings(SETTINGS_FILE, st)
    for (const n of names) if (/^EIGEN_\w+_TOKEN$/.test(n)) secrets.set(n, '')
  })
  ipcMain.handle('secrets:set', (_e, name: unknown, value: unknown) => {
    if (typeof name !== 'string' || typeof value !== 'string' || !allowedSecrets(loadSettings(SETTINGS_FILE)).has(name)) return 'Unbekannte Zugangsdaten.'
    return secrets.set(name, value)
  })
  ipcMain.handle('marks:list', () => library.chatMarks())
  ipcMain.handle('marks:set', (_e, url: unknown, title: unknown, color: unknown) => (typeof url === 'string' ? library.markChat(url, typeof title === 'string' ? title : '', color) : null))
  ipcMain.handle('marks:remove', (_e, id: unknown) => {
    if (typeof id === 'string') library.unmarkChat(id)
  })
  // Referenz aus dem Claude-Tab: markierter Text als Textkarte, sonst der Chat als Link-Karte.
  // Artifacts aus dem eingebetteten Claude-Tab: erkennen, als Referenz ins Board und ins Canvas, per „Neu laden“ als neue Fassung.
  const artifactLinks = new ArtifactLinks(ROOT)
  const artifactFrames = (wcId: unknown): Electron.WebFrameMain[] => {
    const wc = typeof wcId === 'number' ? webContents.fromId(wcId) : null
    if (!wc || wc.isDestroyed() || !/^https:\/\/claude\.ai\//.test(wc.getURL())) return []
    return wc.mainFrame.framesInSubtree.filter((f) => isArtifactFrameUrl(f.url))
  }
  // Lage eines Rahmens im Fenster: durch alle verschachtelten Rahmen nach oben, die Abstände zählen zusammen.
  const rectIn = async (parent: Electron.WebFrameMain, child: Electron.WebFrameMain): Promise<{ x: number; y: number; w: number; h: number } | null> => {
    const raw = String(await parent.executeJavaScript(`JSON.stringify([...document.querySelectorAll('iframe')].map((f) => { const r = f.getBoundingClientRect(); return { src: f.src, x: r.x, y: r.y, w: r.width, h: r.height } }))`))
    const list = JSON.parse(raw) as { src: string; x: number; y: number; w: number; h: number }[]
    const base = child.url.split(/[?#]/)[0]
    const hit = list.find((r) => r.src === child.url) ?? list.find((r) => r.src.split(/[?#]/)[0] === base) ?? (list.length === 1 ? list[0] : undefined)
    return hit ?? null
  }
  /** Bild dessen, was du im Claude-Tab siehst: erst nur der Artifact-Rahmen, sonst der ganze sichtbare Tab. */
  const captureFrame = async (wcId: unknown, frame: Electron.WebFrameMain): Promise<{ png: Buffer; whole: boolean } | null> => {
    const wc = typeof wcId === 'number' ? webContents.fromId(wcId) : null
    if (!wc || wc.isDestroyed()) return null
    try {
      const vp = JSON.parse(String(await wc.mainFrame.executeJavaScript('JSON.stringify({ vw: innerWidth, vh: innerHeight })'))) as { vw: number; vh: number }
      let x = 0
      let y = 0
      let w = 0
      let h = 0
      let ok = true
      let cur: Electron.WebFrameMain = frame
      while (cur.parent) {
        const r = await rectIn(cur.parent, cur).catch(() => null)
        if (!r) {
          ok = false
          break
        }
        if (cur === frame) {
          w = r.w
          h = r.h
        }
        x += r.x
        y += r.y
        cur = cur.parent
      }
      if (ok && w >= 40 && h >= 40) {
        const cx = Math.max(0, Math.round(x))
        const cy = Math.max(0, Math.round(y))
        const cw = Math.min(Math.round(x + w), vp.vw) - cx
        const ch = Math.min(Math.round(y + h), vp.vh) - cy
        if (cw >= 40 && ch >= 40) {
          const img = await wc.capturePage({ x: cx, y: cy, width: cw, height: ch })
          if (!img.isEmpty()) return { png: img.toPNG(), whole: false }
        }
      }
      const all = await wc.capturePage()
      return all.isEmpty() ? null : { png: all.toPNG(), whole: true }
    } catch {
      return null
    }
  }
  /** Ein Rahmen des Claude-Tabs für die spielbare Erfassung. */
  const frameLike = (f: Electron.WebFrameMain): FrameLike => ({ url: f.url, run: (js) => f.executeJavaScript(js, true), children: () => f.frames.map(frameLike) })
  /** Dateien des Artifacts außerhalb des Rahmens holen: über die Sitzung des Claude-Tabs, nur http(s), mit Frist und Obergrenze. */
  const claudeFetch =
    (wcId: unknown) =>
    async (url: string): Promise<{ type: string; body: Buffer } | null> => {
      const wc = typeof wcId === 'number' ? webContents.fromId(wcId) : null
      if (!wc || wc.isDestroyed() || !fetchAllowed(url)) return null
      const ctl = new AbortController()
      const t = setTimeout(() => ctl.abort(), 20000)
      try {
        const r = await wc.session.fetch(url, { signal: ctl.signal })
        if (!r.ok || Number(r.headers.get('content-length') ?? 0) > PLAY_MAX_FILE) return null
        return { type: r.headers.get('content-type') ?? '', body: Buffer.from(await r.arrayBuffer()) }
      } catch {
        return null
      } finally {
        clearTimeout(t)
      }
    }
  ipcMain.handle('claude:artifacts', async (_e, wcId: unknown, urlRaw: unknown) => {
    const url = typeof urlRaw === 'string' ? urlRaw : ''
    const scope = scopeOf(url, chatIdFromUrl(url))
    if (!scope) return []
    const snaps: { title: string }[] = []
    for (const f of artifactFrames(wcId)) {
      try {
        const s = parseSnapshot(await f.executeJavaScript(SNAPSHOT_JS))
        if (s) snaps.push({ title: s.title })
      } catch {
        /* Rahmen noch im Aufbau */
      }
    }
    const keys = frameKeys(scope, snaps.map((x) => x.title))
    return snaps.map((x, i) => ({ key: keys[i], title: x.title || 'Artifact', saved: !!artifactLinks.get(keys[i]) }))
  })
  ipcMain.handle('claude:artifactSave', async (_e, wcId: unknown, urlRaw: unknown, key: unknown) => {
    const url = typeof urlRaw === 'string' ? urlRaw : ''
    const scope = scopeOf(url, chatIdFromUrl(url))
    if (!scope || typeof key !== 'string') return 'Öffne einen Chat oder ein Design mit dem Artifact.'
    const frames = artifactFrames(wcId)
    const snaps: { snap: NonNullable<ReturnType<typeof parseSnapshot>>; frame: Electron.WebFrameMain }[] = []
    for (const f of frames) {
      try {
        const snap = parseSnapshot(await f.executeJavaScript(SNAPSHOT_JS))
        if (snap) snaps.push({ snap, frame: f })
      } catch {
        /* Rahmen noch im Aufbau */
      }
    }
    const keys = frameKeys(scope, snaps.map((x) => x.snap.title))
    const at = keys.indexOf(key)
    if (at < 0) return 'Das Artifact ist nicht mehr offen. Öffne es noch einmal und versuch es erneut.'
    const s = snaps[at].snap
    const title = s.title || 'Artifact'
    // Echtes HTML statt Bild: Bei Claude Design liegt jedes Artboard in einem eigenen Unterrahmen. Jeden lesen wir einzeln aus.
    const boards: NonNullable<ReturnType<typeof parseSnapshot>>[] = []
    const boardFrames: Electron.WebFrameMain[] = []
    const seen = new Set<string>()
    for (const f of snaps[at].frame.framesInSubtree) {
      if (f === snaps[at].frame || f.frames.length > 0) continue
      try {
        const b = parseSnapshot(await f.executeJavaScript(SNAPSHOT_JS))
        if (b && b.html.replace(/\s+/g, '').length >= 80 && !seen.has(b.html)) {
          seen.add(b.html)
          boards.push(b)
          boardFrames.push(f)
        }
      } catch {
        /* Rahmen leer oder nicht lesbar */
      }
      if (boards.length >= 200) break
    }
    if (!boards.length) {
      boards.push(s)
      boardFrames.push(snaps[at].frame)
    }
    const many = boards.length > 1
    // Spielbar erfassen (mit allen Skripten), je Artboard. Was nicht geht, bleibt Standbild wie bisher.
    const fetchCache = new Map()
    const plays: PlayResult[] = []
    for (let i = 0; i < boards.length; i++) {
      plays.push(await capturePlayable(frameLike(boardFrames[i]), claudeFetch(wcId), { cache: fetchCache }).catch((): PlayResult => ({ ok: false, reason: 'sich das Artifact nicht vollständig lesen ließ' })))
    }
    const playRefs = plays.map((r) => (r.ok ? { id: playStore.put(r.html), bytes: r.bytes, kind: many ? ('design' as const) : r.kind, ...(r.screens.length ? { screens: r.screens } : {}) } : null))
    const okPlays = plays.flatMap((r) => (r.ok ? [r] : []))
    const cardPlay = !many
      ? playRefs[0]?.id
      : okPlays.length && okPlays.reduce((n, r) => n + r.bytes, 0) <= PLAY_MAX_BYTES
        ? playStore.put(playOverview(title, okPlays.map((r) => ({ html: r.html, w: r.w, h: r.h }))))
        : undefined
    const shot = await captureFrame(wcId, snaps[at].frame)
    // Identität eines Artboards: sein Text. Claude Design lädt nur Artboards im Bild, deshalb dürfen die Teilmengen wechseln.
    const seenKey = new Map<string, number>()
    const idOf = (b: (typeof boards)[number]): string => {
      const text = b.html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) || `leer-${b.w}x${b.h}`
      const base = createHash('sha1').update(text).digest('hex').slice(0, 12)
      const n = (seenKey.get(base) ?? 0) + 1
      seenKey.set(base, n)
      return n > 1 ? `${base}#${n}` : base
    }
    const esc = (x: string): string => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    const page = many
      ? `<!doctype html>\n<html><head><meta charset="utf-8"><title>${title.replace(/[<>&]/g, '')}</title><style>body{margin:0;padding:24px;background:#18181b;display:flex;flex-wrap:wrap;gap:24px}iframe{border:0;background:#fff}</style></head><body>${boards.map((b) => `<iframe sandbox="" style="width:${Math.max(240, Math.min(b.w || 800, 1920))}px;height:${Math.max(160, Math.min(b.h || 600, 2400))}px" srcdoc="${esc(standalonePage(b))}"></iframe>`).join('')}</body></html>`
      : standalonePage(boards[0])
    const known = artifactLinks.get(key)
    const from = url.slice(0, 300)
    let artifactId = known?.artifactId
    if (!(artifactId && board.addVersion(artifactId, page, cardPlay))) {
      // Von Thomas aus Claude geholt: eine Referenz, kein Medium.
      const saved = board.saveArtifact(title, 'html', page, { source: 'claude', play: cardPlay })
      board.update(saved.card.id, { note: `Aus Claude: ${from}`, tags: ['claude'] })
      artifactId = saved.artifact.id
    }
    if (shot) {
      const cardOf = board.cards().find((c) => c.artifactId === artifactId)
      if (cardOf) board.setPoster(cardOf.id, shot.png)
    }
    // Canvas: ein Element je Artboard, mit dem echten HTML. Beim Neuladen bekommt jedes Element eine neue Fassung, die alten bleiben im Verlauf.
    const cv = canvasHub.canvas
    const ids: string[] = []
    let failed = ''
    // Neue Artboards in Reihen mit Umbruch, damit das Canvas nicht kilometerweit nach rechts wächst.
    const pid = cv.defaultPage().id
    let cx = cv.list(pid).reduce((m, x) => Math.max(m, x.x + x.w), -64) + 64
    const x0 = cx
    let cy = 0
    let rowH = 0
    let keyMap: Record<string, string> = { ...(known?.boardKeys ?? {}) }
    // Ein einzelnes Artifact (kein Design mit vielen Artboards) bleibt ein Element: „Neu laden“ ersetzt dessen Fassung,
    // auch wenn sich der Text geändert hat. Viele Artboards werden weiter über ihren Text zugeordnet.
    const singleId = !many ? [...new Set(Object.values(keyMap).concat(known?.elementId ? [known.elementId] : []))] : []
    const singleOld = singleId.length === 1 && cv.get(singleId[0]) ? singleId[0] : undefined
    let fresh = 0
    let updated = 0
    boards.forEach((b, i) => {
      const bid = idOf(b)
      const size = { w: Math.max(240, Math.min(b.w || 800, 1920)), h: Math.max(160, Math.min(b.h || 600, 2400)) }
      const oldId = singleOld ?? keyMap[bid] ?? (known?.boardKeys ? undefined : (known?.elementIds?.[i] ?? (i === 0 ? known?.elementId : undefined)))
      const existing = oldId ? cv.get(oldId) : null
      let r: ReturnType<typeof cv.add>
      const play = playRefs[i]
      if (existing) {
        r = cv.update(existing.id, { html: b.html, css: b.css, ...size, label: play ? 'Von Claude neu geladen, spielbar' : 'Von Claude neu geladen', play: play ?? null }, 'du')
        updated++
      } else {
        if (cx > x0 && cx - x0 + size.w > 5000) {
          cx = x0
          cy += rowH + 64
          rowH = 0
        }
        const at = { x: cx, y: cy }
        cx += size.w + 64
        rowH = Math.max(rowH, size.h + 40)
        const name = many ? `${title} · ${Object.keys(keyMap).length + 1}` : title
        r = cv.add(pid, { name, html: b.html, css: b.css, ...size, ...at, note: `Aus Claude: ${from}`, ...(play ? { play } : {}) }, 'du')
        fresh++
      }
      if (typeof r === 'string') failed = r
      else {
        ids.push(r.id)
        if (singleOld) keyMap = {}
        keyMap[bid] = r.id
      }
    })
    artifactLinks.set(key, { artifactId, ...(ids[0] ? { elementId: ids[0], elementIds: Object.values(keyMap), boardKeys: keyMap } : {}), chatUrl: from, at: new Date().toISOString() })
    boardChanged()
    win?.webContents.send('canvas:changed')
    const total = Object.keys(keyMap).length
    const lazy = many ? ` Claude Design lädt nur Artboards, die im Bild sind. Zoome im Claude-Tab heran oder scrolle durch, dann klick noch einmal auf „Neu laden“: die fehlenden kommen dazu, nichts doppelt.` : ''
    const played = okPlays.length
    const why = [...new Set(plays.flatMap((r) => (r.ok ? [] : [r.reason])))].join('; ')
    const playNote = !played ? ` Nur Standbild, weil ${why}.` : played === plays.length ? (many ? ` Spielbar: alle ${played} Artboards lassen sich durchklicken.` : ' Spielbar: im Canvas auf „Ansehen“ klicken und durchklicken.') : ` Spielbar: ${played} von ${plays.length} Artboards, der Rest nur Standbild, weil ${why}.`
    return (ids.length ? `${known ? 'Neue Fassung' : 'Liegt jetzt'} im Board und im Canvas: ${fresh} neu, ${updated} aktualisiert, ${total} insgesamt.${playNote}${lazy}` : `Im Board gespeichert. Im Canvas ging es nicht: ${failed}`) + (failed && ids.length ? ` Ein Teil ging nicht: ${failed}` : '')
  })
  ipcMain.handle('board:addChatRef', (_e, ref: unknown) => {
    const r = ref as { url?: unknown; title?: unknown; text?: unknown; color?: unknown } | null
    const id = r && typeof r.url === 'string' ? chatIdFromUrl(r.url) : null
    if (!r || !id) return null
    const title = (typeof r.title === 'string' ? r.title : '').replace(/\s*[-–|]\s*Claude\s*$/i, '').trim().slice(0, 100) || 'Claude-Chat'
    const tags = ['claude', ...(isMarkColor(r.color) ? [MARK_COLORS[r.color].label] : [])]
    const text = typeof r.text === 'string' ? r.text.trim().slice(0, 20000) : ''
    const before = board.cards().length
    const card = text ? board.addText(title, text, 'claude', { tags }) : board.addUrl(chatUrl(id), 'claude', { title, tags })
    if (!card) return null
    if (text) board.update(card.id, { note: `Aus dem Claude-Chat: ${chatUrl(id)}` })
    return added(board.card(card.id), board.cards().length > before)
  })
  ipcMain.handle('images:list', () => images.jobs())
  ipcMain.handle('images:status', () => {
    const cfg = loadSettings(SETTINGS_FILE).images
    const st = loadSettings(SETTINGS_FILE)
    return {
      provider: cfg.provider,
      codexInstalled: hasCodex(),
      openaiKey: secrets.has('OPENAI_API_KEY'),
      openaiModel: cfg.openaiModel,
      geminiKey: secrets.has('GEMINI_API_KEY'),
      geminiModel: cfg.geminiModel,
      browser: { 'chatgpt-browser': browserImageBlocker(st, 'chatgpt'), 'gemini-browser': browserImageBlocker(st, 'gemini') },
      usedToday: images.usedToday(),
      dailyLimit: cfg.dailyLimit,
      agentsMayGenerate: cfg.agentsMayGenerate,
      secureStorage: secrets.available()
    }
  })
  ipcMain.handle('images:settings', (_e, patch: unknown) => {
    const p = patch as { provider?: unknown; dailyLimit?: unknown; agentsMayGenerate?: unknown } | null
    if (!p) return
    const st = loadSettings(SETTINGS_FILE)
    if (typeof p.provider === 'string' && p.provider in IMAGE_PROVIDERS) {
      const id = p.provider as ImageProviderId
      // Browser-Anbieter nur, wenn Konto und Chrome für das Design-Team an sind.
      if (id === 'chatgpt-browser' || id === 'gemini-browser' ? !browserImageBlocker(st, id === 'chatgpt-browser' ? 'chatgpt' : 'gemini') : true) st.images.provider = id
    }
    if (typeof p.dailyLimit === 'number' && Number.isFinite(p.dailyLimit)) st.images.dailyLimit = Math.min(500, Math.max(1, Math.round(p.dailyLimit)))
    if (typeof p.agentsMayGenerate === 'boolean') st.images.agentsMayGenerate = p.agentsMayGenerate
    saveSettings(SETTINGS_FILE, st)
    win?.webContents.send('images:changed')
  })
  ipcMain.handle('images:generate', (_e, req: unknown) => {
    const r = req as { prompt?: unknown; ratio?: unknown; count?: unknown; refCards?: unknown; category?: unknown; blocks?: unknown } | null
    if (!r || typeof r.prompt !== 'string' || !r.prompt.trim()) return 'Bitte beschreibe, was entstehen soll.'
    const blockIds = Array.isArray(r.blocks) ? r.blocks.filter((x): x is string => typeof x === 'string' && !!board.block(x)).slice(0, 3) : []
    const st = loadSettings(SETTINGS_FILE)
    const provider = st.images.provider
    if (provider === 'openai' && !secrets.has('OPENAI_API_KEY')) return 'Für OpenAI fehlt der API-Schlüssel. Trage ihn unter Verbindungen ein.'
    if (provider === 'gemini' && !secrets.has('GEMINI_API_KEY')) return 'Für Gemini fehlt der API-Schlüssel. Trage ihn unter Verbindungen ein.'
    if (provider === 'chatgpt-browser' || provider === 'gemini-browser') {
      const blocker = browserImageBlocker(st, provider === 'chatgpt-browser' ? 'chatgpt' : 'gemini')
      if (blocker) return blocker
      const refCards = Array.isArray(r.refCards) ? r.refCards.filter((x): x is string => typeof x === 'string' && !!board.card(x)).slice(0, 4) : []
      const count = typeof r.count === 'number' ? Math.min(4, Math.max(1, Math.round(r.count))) : 1
      void send('design', browserImageTask(provider, { prompt: r.prompt.trim().slice(0, 4000), ratio: typeof r.ratio === 'string' && r.ratio in RATIOS ? r.ratio : '1:1', count, refCards, category: CATEGORIES.find((c) => c === r.category) ?? 'Content', blocks: blockIds }))
      return ''
    }
    if (images.usedToday() + (typeof r.count === 'number' ? r.count : 1) > loadSettings(SETTINGS_FILE).images.dailyLimit) return 'Das Tageslimit ist erreicht. Du kannst es unter Verbindungen ändern.'
    void images
      .generate({ prompt: r.prompt, ratio: (typeof r.ratio === 'string' && r.ratio in RATIOS ? r.ratio : '1:1') as Ratio, count: typeof r.count === 'number' ? r.count : 1, refCards: Array.isArray(r.refCards) ? r.refCards.filter((x): x is string => typeof x === 'string').slice(0, 4) : [], category: CATEGORIES.find((c) => c === r.category) ?? 'Content', blocks: blockIds }, 'du')
      .then(() => boardChanged())
      .catch(() => {})
    return ''
  })
  ipcMain.handle('settings:open', () => shell.openPath(SETTINGS_FILE))

  // Projekte: Klonen, lokale Ordner, Teams. Trennen löscht nie etwas auf der Platte.
  ipcMain.handle('projects:list', () => projectInfos())
  ipcMain.handle('projects:connectRepo', async (_e, repo: unknown) => {
    if (typeof repo !== 'string') return 'Gib das Repo als owner/name an.'
    try {
      return addProject(await projects.connectRepo(repo, githubToken()))
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  ipcMain.handle('projects:connectFolder', async () => {
    if (!win) return ''
    const pick = await dialog.showOpenDialog(win, { title: 'Lokalen Klon wählen', properties: ['openDirectory'] })
    const dir = pick.filePaths[0]
    if (pick.canceled || !dir) return ''
    try {
      return addProject(await projects.connectFolder(dir))
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  ipcMain.handle('projects:update', (_e, id: unknown, patch: unknown) => {
    const st = loadSettings(SETTINGS_FILE)
    const p = st.projects.find((x) => x.id === id)
    const o = patch as { teams?: unknown; mode?: unknown; remotePush?: unknown } | null
    if (!p || !o) return
    if (Array.isArray(o.teams)) p.teams = o.teams.filter(isTeam)
    if (o.mode === 'chat' || o.mode === 'worktree' || o.mode === 'direkt') p.mode = o.mode
    // REMOTE: Einwilligung „Server darf vor der Prüfung pushen“, nur ausdrücklich true.
    if (typeof o.remotePush === 'boolean') p.remotePush = o.remotePush
    saveSettings(SETTINGS_FILE, st)
  })
  ipcMain.handle('projects:revokeCommand', (_e, id: unknown, command: unknown) => {
    const st = loadSettings(SETTINGS_FILE)
    const p = st.projects.find((x) => x.id === id)
    if (!p || typeof command !== 'string' || !p.allowedCommands?.includes(command)) return
    p.allowedCommands = p.allowedCommands.filter((c) => c !== command)
    saveSettings(SETTINGS_FILE, st)
  })
  // ORDNER WECHSELN: auf einen anderen lokalen Klon desselben Repos, Kennung und Einstellungen bleiben.
  ipcMain.handle('projects:changeFolder', async (_e, id: unknown): Promise<{ ok: boolean; text: string }> => {
    const p0 = loadSettings(SETTINGS_FILE).projects.find((x) => x.id === id)
    if (!win || !p0) return { ok: false, text: 'Projekt nicht gefunden.' }
    const pick = await dialog.showOpenDialog(win, { title: `Deinen lokalen Klon von ${p0.repo ?? p0.name} wählen`, properties: ['openDirectory'] })
    const dir = pick.filePaths[0]
    if (pick.canceled || !dir) return { ok: true, text: '' }
    try {
      const neu = await projects.connectFolder(dir)
      // Nach dem Warten frisch laden: dazwischen kann sich etwas geändert haben.
      const st = loadSettings(SETTINGS_FILE)
      const p = st.projects.find((x) => x.id === id)
      if (!p) return { ok: false, text: 'Projekt nicht gefunden.' }
      const fehler = ordnerWechselPruefen(p, neu, { projekte: st.projects, arbeit: chatArbeit.all(), tasks: pipeline.all(), gleich: samePath, chatTitel: (c) => chats.get(c)?.title })
      if (fehler) return { ok: false, text: fehler }
      const alt = p.path
      p.path = neu.path
      p.defaultBranch = neu.defaultBranch
      saveSettings(SETTINGS_FILE, st)
      new ProbeStore(join(ROOT, 'projektwissen.json')).remove(p.id)
      // Fertige Chats geben ihren Branch im alten Klon frei, ihre nächste Nachricht beginnt im neuen Ordner.
      const frei = freigeben(p, chatArbeit.all())
      for (const a of frei) chatArbeit.remove(a.chatId)
      return { ok: true, text: wechselHinweis(p, alt, pipeline.all(), frei.map((a) => `„${chats.get(a.chatId)?.title ?? 'ein Chat'}“ (${a.branch})`)) }
    } catch (err) {
      return { ok: false, text: err instanceof Error ? err.message : String(err) }
    }
  })
  // ABLAGE: Ablage von Hand einrichten (falls der automatische Umzug warten musste).
  ipcMain.handle('projects:ablage', async (_e, team: unknown): Promise<{ ok: boolean; text: string }> => {
    if (!isTeam(team) || !ABLAGE_TEAMS.includes(team)) return { ok: false, text: 'Für dieses Team gibt es keine Ablage.' }
    try {
      const r = await ablageUmzug(team, true)
      return r.ok && !r.text ? { ok: true, text: 'Die Ablage ist schon eingerichtet.' } : r
    } catch (err) {
      return { ok: false, text: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('projects:remove', (_e, id: unknown) => {
    const st = loadSettings(SETTINGS_FILE)
    st.projects = st.projects.filter((x) => x.id !== id)
    saveSettings(SETTINGS_FILE, st)
  })
  ipcMain.handle('task:changes', async (_e, team: unknown, taskId: unknown): Promise<TaskChanges | null> => {
    if (!isTeam(team)) return null
    const task = taskFor(team, taskId)
    if (!task?.workspace) return null
    const p = projectOf(task)
    const s0 = task.shipped ?? { pushed: false }
    const base: TaskChanges = { project: task.workspace.project, branch: task.workspace.branch, base: p?.defaultBranch ?? '', note: task.workspace.note, files: [], diff: '', truncated: false, uncommitted: 0, approved: task.status === 'freigegeben', pushed: s0.pushed, prUrl: s0.prUrl, tokenSet: !!githubToken(), repo: p?.repo, ausliefern: darfAusliefern(task.team, p) }
    const dir = workPath(task, p)
    if (!p || !dir || !existsSync(dir)) return { ...base, error: task.workspace.worktree && task.shipped?.removed ? '' : 'Das Projekt ist nicht mehr verbunden oder der Ordner fehlt.', removed: !!task.shipped?.removed }
    try {
      const c = await projects.changes(dir, p.defaultBranch)
      return { ...base, branch: c.branch, files: c.files, diff: c.diff, truncated: c.truncated, uncommitted: c.uncommitted, path: dir, worktree: !!task.workspace.worktree, unpushed: await projects.unpushed(dir, p.defaultBranch) }
    } catch (err) {
      return { ...base, error: err instanceof Error ? err.message : String(err) }
    }
  })
  // Push und Pull Request löst nur der Nutzer aus, nie ein Agent.
  ipcMain.handle('task:push', async (_e, team: unknown, taskId: unknown) => {
    if (!isTeam(team)) return 'Unbekanntes Team.'
    return pushTask(taskFor(team, taskId))
  })
  ipcMain.handle('task:pullRequest', async (_e, team: unknown, taskId: unknown) => {
    if (!isTeam(team)) return 'Unbekanntes Team.'
    return pullRequestFor(taskFor(team, taskId))
  })
  // Kalender: direkte Aktionen des Nutzers, ohne Master.
  ipcMain.handle('calendar:status', (): CalendarStatus => ({ ics: !!secretOr('GCAL_ICS_URL'), client: !!(secretOr('GOOGLE_CLIENT_ID') && secretOr('GOOGLE_CLIENT_SECRET')), google: google.connected(), tz: TZ, secureStorage: secrets.available() }))
  ipcMain.handle('calendar:list', (_e, from: unknown, to: unknown, force: unknown) => {
    const f = typeof from === 'number' ? from : Date.now()
    const t = typeof to === 'number' && to > f && to - f < 400 * 86_400_000 ? to : f + 14 * 86_400_000
    return calendarView(f, t, force === true)
  })
  const userWrite = async (job: () => Promise<unknown>): Promise<string> => {
    if (!google.connected()) return CAL_MISSING
    try {
      await job()
      calendarChanged()
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  }
  const asInput = (v: unknown): EventInput | null => {
    const o = v as Partial<EventInput> | null
    if (!o || typeof o.title !== 'string' || typeof o.date !== 'string') return null
    const s = (x: unknown): string | undefined => (typeof x === 'string' && x.trim() ? x.trim() : undefined)
    return { title: o.title, date: o.date, endDate: s(o.endDate), start: s(o.start), end: s(o.end), allDay: o.allDay === true, location: s(o.location), description: s(o.description) }
  }
  ipcMain.handle('calendar:create', (_e, input: unknown) => {
    const i = asInput(input)
    return i ? userWrite(() => google.create(i)) : 'Ungültige Eingabe.'
  })
  ipcMain.handle('calendar:update', (_e, id: unknown, input: unknown) => {
    const i = asInput(input)
    return i && typeof id === 'string' ? userWrite(() => google.update(id, i)) : 'Ungültige Eingabe.'
  })
  ipcMain.handle('calendar:delete', (_e, id: unknown) => (typeof id === 'string' ? userWrite(() => google.remove(id)) : 'Ungültige Eingabe.'))
  ipcMain.handle('calendar:connect', () => {
    connecting ??= connectGoogle().finally(() => (connecting = null))
    return connecting
  })
  ipcMain.handle('calendar:disconnect', () => {
    const token = secrets.get('GOOGLE_REFRESH_TOKEN')
    // Bei Google widerrufen, so gut es geht. Lokal ist die Anmeldung danach in jedem Fall weg.
    if (token) void net.fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => {})
    secrets.set('GOOGLE_REFRESH_TOKEN', '')
    google.forget()
    calendarChanged()
  })

  // VS Code: Projekt, Arbeitskopie oder Datei öffnen. Nur vorhandene, von BaxOS bekannte Ordner.
  ipcMain.handle('editor:status', () => ({ found: !!findCode() }))
  const openIn = async (c: () => ReturnType<typeof openFolderCommand>): Promise<string> => {
    try {
      await startDetached(c())
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  }
  ipcMain.handle('editor:openProject', (_e, id: unknown) => {
    const bin = findCode()
    const p = loadSettings(SETTINGS_FILE).projects.find((x) => x.id === id)
    if (!bin) return 'VS Code wurde auf diesem Rechner nicht gefunden.'
    return p ? openIn(() => openFolderCommand(bin, p.path)) : 'Projekt nicht gefunden.'
  })
  ipcMain.handle('editor:openTask', (_e, team: unknown, file: unknown, line: unknown, taskId: unknown) => {
    const bin = findCode()
    if (!bin) return 'VS Code wurde auf diesem Rechner nicht gefunden.'
    const task = isTeam(team) ? taskFor(team, taskId) : null
    const dir = workPath(task, projectOf(task))
    if (!dir) return 'Zu dieser Aufgabe gehört kein Projekt.'
    return openIn(() => (typeof file === 'string' && file ? openFileCommand(bin, dir, file, typeof line === 'number' ? line : 1) : openFolderCommand(bin, dir)))
  })
  ipcMain.handle('task:removeWorktree', async (_e, team: unknown, confirmed: unknown, taskId: unknown) => {
    const task = isTeam(team) ? taskFor(team, taskId) : null
    const p = projectOf(task)
    if (!task?.workspace?.worktree || !p || !task.workspace.path) return 'Zu dieser Aufgabe gehört keine Arbeitskopie.'
    if (task.status === 'cloud') return 'Die Aufgabe läuft in der Cloud. Erst abbrechen.'
    if (busy.has(laneOf(task)) && pipeline.task(laneOf(task))?.id === task.id) return 'Das Team arbeitet noch in der Arbeitskopie.'
    if (task.status === 'angehalten') return 'Die Aufgabe ist angehalten und braucht ihre Arbeitskopie zum Fortsetzen. Verwirf sie zuerst.'
    try {
      await projects.removeWorktree(p.path, task.workspace.path, p.defaultBranch, confirmed === true)
      pipeline.ship(task.id, { removed: true })
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  // ROBLOX-ANSICHT: aktuellen Stand von main in Roblox Studio öffnen.
  ipcMain.handle('roblox:ansicht', () => robloxAnsicht.zustand())
  ipcMain.handle('roblox:ansichtOeffnen', () => robloxAnsicht.oeffnen())
  ipcMain.handle('roblox:ansichtSchliessen', () => robloxAnsicht.schliessen())
  ipcMain.handle('projects:teamProject', (_e, team: unknown) => {
    const p = isTeam(team) ? activeProject(team) : null
    return p ? { name: p.name, mode: p.mode ?? 'chat' } : null
  })
  // LIEFERN: einmal aufräumen: Arbeitskopien und lokale Branches baxos/…, die schon zusammengeführt sind.
  ipcMain.handle('projects:aufraeumen', async (_e, id: unknown) => {
    const p = loadSettings(SETTINGS_FILE).projects.find((x) => x.id === id)
    if (!p || !existsSync(p.path)) return 'Projekt nicht gefunden.'
    const offen = new Set(attention.list().filter((i) => !i.resolved && i.kind === 'ergebnis' && i.taskId).map((i) => i.taskId))
    const alle = pipeline.all()
    const inArbeit = new Set([...chatArbeit.all().filter((a) => a.projectId === p.id).map((a) => a.branch), ...alle.filter((t) => t.workspace?.projectId === p.id && (AM_BRANCH.includes(t.status) || (t.status === 'freigegeben' && !t.shipped?.merged && offen.has(t.id)) || lieferungen.has(t.id))).map((t) => t.workspace!.branch)])
    const gemerged = new Set(alle.filter((t) => t.workspace?.projectId === p.id && t.shipped?.merged).map((t) => t.workspace!.branch))
    try {
      const r = await aufraeumenAlt(projects, p, { token: githubToken(), inArbeit, gemerged })
      return `Aufgeräumt: ${r.kopien} Arbeitskopie${r.kopien === 1 ? '' : 'n'} und ${r.branches} Branch${r.branches === 1 ? '' : 'es'} entfernt.${r.behalten.length ? ` Mit offenen Änderungen geblieben: ${r.behalten.length}.` : ''}`
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  // „Fehler untersuchen“: fester Plan ohne Planungsschritt, wie bei Workflows.
  ipcMain.handle('debug:start', (_e, team: unknown, report: unknown) => {
    const r = report as { fehler?: unknown; schritte?: unknown; erwartet?: unknown } | null
    if (!isTeam(team)) return 'Unbekanntes Team.'
    const p = activeProject(team)
    if (!p) return 'Für dieses Team ist kein Projekt verbunden.'
    const fehler = typeof r?.fehler === 'string' ? r.fehler.trim().slice(0, 12000) : ''
    if (!fehler) return 'Beschreib den Fehler oder füg die Fehlermeldung ein.'
    const plan = debugPlan(p.name, fehler, typeof r?.schritte === 'string' ? r.schritte.trim().slice(0, 4000) : '', typeof r?.erwartet === 'string' ? r.erwartet.trim().slice(0, 2000) : '')
    // Arbeitet der zuletzt benutzte Chat noch, läuft die Untersuchung parallel in einem neuen.
    const titel = `Fehler untersuchen: ${fehler.split('\n')[0].slice(0, 160)}`
    const zuletzt = chats.resolve(team).id
    const chatId = laneOfChat(team, zuletzt) || chatWaits(zuletzt) ? chats.create(team, { title: titel }).id : zuletzt
    void send(team, titel, { plan, workflowId: 'fehler-untersuchen', name: 'Fehler untersuchen' }, {}, 'du', chatId)
    return ''
  })
  ipcMain.handle('accounts:list', () => accountInfos(loadSettings(SETTINGS_FILE)))
  ipcMain.handle('accounts:update', (_e, id: unknown, patch: unknown) => {
    if (!ACCOUNT_IDS.includes(id as AccountId)) return
    const st = loadSettings(SETTINGS_FILE)
    const a = st.accounts[id as AccountId]
    const p = patch as { enabled?: unknown; handle?: unknown; teams?: unknown } | null
    if (!p) return
    if (typeof p.enabled === 'boolean') a.enabled = p.enabled
    if (typeof p.handle === 'string') a.handle = p.handle.trim().slice(0, 120)
    if (Array.isArray(p.teams)) a.teams = p.teams.filter(isTeam)
    saveSettings(SETTINGS_FILE, st)
    win?.webContents.send('images:changed')
  })

  // Kleine Updates ohne Installer: nur in der installierten App, sonst gibt es keinen Programmordner zum Tauschen.
  const appRoot = process.env.BAXOS_UPDATE_ROOT ?? app.getAppPath()
  // Die Version steht nach einem eingesetzten Update in package.json, app.getVersion() kennt sie erst beim nächsten Start.
  const installedVersion = (): string => {
    try {
      return String(JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')).version)
    } catch {
      return app.getVersion()
    }
  }
  updater = new Updater({ root: appRoot, version: installedVersion, electron: process.versions.electron, token: githubToken, fetch: (u, init) => net.fetch(u, init) })
  const canUpdate = app.isPackaged || !!process.env.BAXOS_UPDATE_ROOT
  ipcMain.handle('update:check', () => (canUpdate ? updater!.check() : { current: installedVersion(), state: 'aktuell' }))
  ipcMain.handle('update:download', () => (canUpdate ? updater!.download() : { current: installedVersion(), state: 'aktuell' }))
  ipcMain.handle('ui:fehler', (_e, wo: unknown, text: unknown) => absturzProtokoll('ansicht-fehler', { wo: String(wo).slice(0, 60), fehler: String(text).slice(0, 4000) }))
  ipcMain.handle('update:restart', () => {
    app.relaunch()
    app.exit(0)
  })
  ipcMain.handle('update:page', () => void shell.openExternal(`https://github.com/${UPDATE_REPO}/releases/latest`))
  // ZUSCHAUEN: Zerlegen (Renderer), Auswerten im Worker 'watch', Bildschirmaufnahme, Link-Videos.
  watcher = registerWatch({
    root: ROOT,
    board,
    vault,
    library,
    window: () => win,
    runStep: (dir, step) => runStep('watch', step, dir),
    model: () => loadSettings(SETTINGS_FILE).models.executorDefault,
    boardChanged: () => boardChanged(),
    vaultChanged: () => win?.webContents.send('vault:changed'),
    libraryChanged,
    fetch: (u, init) => net.fetch(u, init),
    cancelStep: () => workers.get('watch')?.postMessage({ type: 'cancel' } satisfies WorkerRequest)
  })
  registerUi({ root: ROOT, window: () => win, openaiKey: () => secrets.get('OPENAI_API_KEY'), fetch: (u, init) => net.fetch(u, init), path: loginPath })
  // ── META: Instagram-Posten aus dem Studio ──
  const metaDir = join(ROOT, 'meta')
  metaHub = new MetaHub({
    dir: metaDir,
    fetch: (u, init) => net.fetch(u, init),
    token: metaTokenAblage(metaDir, { available: () => safeStorage.isEncryptionAvailable(), encrypt: (t) => safeStorage.encryptString(t), decrypt: (b) => safeStorage.decryptString(b) }),
    datei: (id) => {
      const c = board.card(id)
      return c?.kind === 'video' && c.asset ? { pfad: join(board.assets, c.asset), titel: c.title || 'Video' } : null
    },
    ffmpeg: () => videos.ffmpeg(),
    freigabe: latteFuerKarte,
    // REEL-FORMAT: vor dem Upload zu Meta in das genaue Reel-Format umwandeln (sonst lehnt der Upload-Server oft ab).
    vorbereiten: async (quelle, id) => {
      const ff = videos.ffmpeg()
      if (!ff) return null
      const ziel = join(metaDir, 'reel', `${id.replace(/[^\w-]/g, '')}.mp4`)
      mkdirSync(dirname(ziel), { recursive: true })
      await runFfmpeg(ff, ['-y', '-i', quelle, '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p', '-vf', "scale='min(1080,iw)':-2,fps=30", '-crf', '19', '-maxrate', '20M', '-bufsize', '40M', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', ziel], 20 * 60_000)
      return existsSync(ziel) ? ziel : null
    },
    changed: () => {
      metaMelden(() => win)()
      // GEPOSTET: Ein veröffentlichter Post markiert seine Fassung im Studio (mit Link).
      for (const x of metaHub?.liste() ?? []) {
        if (x.status !== 'veroeffentlicht' || !x.produktion) continue
        const p = studio.get(x.produktion)
        if (p && p.gepostet?.wie !== 'instagram') studio.gepostetSetzen(p.id, true, x.permalink, 'instagram')
      }
    },
    log: (t) => console.log(t)
  })
  registerMeta(ipcMain, metaHub, () => win)
  metaHub.start()
  // ── POSTING-DIENST: Upload-Post für TikTok, Instagram, YouTube und Facebook ──
  const upDir = join(ROOT, 'upload-post')
  upHub = new UploadPostHub({
    dir: upDir,
    // Multipart mit Datei-Blob: das fetch von Node (undici) statt net.fetch, das FormData-Körper nicht sicher überträgt.
    fetch: (u, init) => fetch(u, init),
    key: upKeyAblage(upDir, { available: () => safeStorage.isEncryptionAvailable(), encrypt: (t) => safeStorage.encryptString(t), decrypt: (b) => safeStorage.decryptString(b) }),
    datei: (id) => {
      const c = board.card(id)
      return c?.kind === 'video' && c.asset ? { pfad: join(board.assets, c.asset), titel: c.title || 'Video' } : null
    },
    probe: async (pfad) => {
      const ff = videos.ffmpeg()
      return ff ? ffmpegInfo(ff, pfad) : ''
    },
    freigabe: latteFuerKarte,
    changed: () => {
      upMelden(() => win)()
      // GEPOSTET: Ein veröffentlichter Post (auch teilweise) markiert seine Fassung im Studio, mit dem ersten Link.
      for (const x of upHub?.liste() ?? []) {
        if ((x.status !== 'veroeffentlicht' && x.status !== 'teilweise') || !x.produktion) continue
        const p = studio.get(x.produktion)
        const link = Object.values(x.ergebnisse).find((e) => e?.ok && e.url)?.url
        if (p && p.gepostet?.wie !== 'dienst') studio.gepostetSetzen(p.id, true, link, 'dienst')
      }
    },
    log: (t) => console.log(t)
  })
  registerUploadPost(ipcMain, upHub, () => win)
  upHub.start()
  // ── REDAKTIONSPLAN: Serien, Produktion 3 Tage vor dem Termin, höchstens 2 gleichzeitig ──
  redaktion = new RedaktionHub({
    dir: join(ROOT, 'studio'),
    changed: () => win?.webContents.send('redaktion:changed'),
    starten: (s, f) => {
      const chat = chats.create('marketing', { title: `${s.name} · Folge ${f.nr}: ${f.thema}`.slice(0, 80) })
      void send('marketing', folgeAuftrag(s, f), undefined, {}, 'du', chat.id)
      chatsChanged()
      return { chatId: chat.id }
    },
    vorschlagen: (s, anzahl) => {
      const chat = chats.create('marketing', { title: `${s.name}: ${anzahl} Themen`.slice(0, 80) })
      void send('marketing', vorschlagAuftrag(s, anzahl), undefined, {}, 'du', chat.id)
      chatsChanged()
      return { chatId: chat.id }
    },
    produktion: produktionZuChat,
    // Ohne Posting-Dienst lädst du selbst hoch (TikTok Studio, Meta Business Suite): Folgen werden „bereit“.
    dienst: () => !!upHub?.status().verbunden,
    planen: async (s, f, p) => {
      if (!upHub?.status().verbunden) return { fehler: 'Der Posting-Dienst ist nicht verbunden (Verbindungen › Posting-Dienst).' }
      const prod = studio.get(p.id)
      if (!prod || !p.video) return { fehler: 'Das Video ist nicht mehr im Studio.' }
      const konten = upHub.status().konten ?? {}
      const kanaele = s.kanaele.filter((k) => !!konten[k as UpPlattform]) as UpPlattform[]
      if (!kanaele.length) return { fehler: `Keiner der Kanäle (${s.kanaele.join(', ')}) ist beim Posting-Dienst verbunden.` }
      // Termin zu knapp oder vorbei: gleich posten.
      const wann = f.termin && Date.parse(f.termin) > Date.now() + 10 * 60_000 ? f.termin : undefined
      const r = await upHub.posten({ karte: p.video, produktion: p.id, plattformen: kanaele, caption: prod.caption ?? prod.youtube?.beschreibung ?? '', ...(prod.youtube?.titel ? { titel: prod.youtube.titel, beschreibung: prod.youtube.beschreibung, tags: prod.youtube.tags } : {}), ...(wann ? { wann } : {}) })
      if (!('id' in r)) return { fehler: r.fehler }
      studio.notiz(p.id, `Redaktionsplan: eingeplant für ${new Date(r.geplantFuer ?? f.termin ?? Date.now()).toLocaleString('de-DE')} (${kanaele.join(', ')}).`)
      return { postId: r.id }
    },
    post: (id) => {
      const x = upHub?.liste().find((y) => y.id === id)
      return x ? { status: x.status, ...(x.fehler ? { fehler: x.fehler } : {}) } : null
    },
    melden: (titel, text) => {
      if (Notification.isSupported()) new Notification({ title: `BaxOS · ${titel}`, body: text.slice(0, 180) }).show()
    }
  })
  ipcMain.handle('redaktion:liste', () => redaktion?.liste() ?? [])
  ipcMain.handle('redaktion:anlegen', (_e, x: unknown) => redaktion?.anlegen(isObject(x) ? x : {}) ?? { fehler: 'Nicht bereit.' })
  ipcMain.handle('redaktion:aendern', (_e, id: unknown, x: unknown) => redaktion?.aendern(id, isObject(x) ? x : {}) ?? { fehler: 'Nicht bereit.' })
  ipcMain.handle('redaktion:entfernen', (_e, id: unknown) => redaktion?.entfernen(id))
  ipcMain.handle('redaktion:folgeHinzu', (_e, id: unknown, thema: unknown, notiz: unknown) => redaktion?.folgeHinzu(id, thema, notiz) ?? { fehler: 'Nicht bereit.' })
  ipcMain.handle('redaktion:folgeAendern', (_e, id: unknown, folge: unknown, patch: unknown) => redaktion?.folgeAendern(id, folge, isObject(patch) ? patch : {}) ?? { fehler: 'Nicht bereit.' })
  ipcMain.handle('redaktion:folgeEntfernen', (_e, id: unknown, folge: unknown) => redaktion?.folgeEntfernen(id, folge) ?? { fehler: 'Nicht bereit.' })
  ipcMain.handle('redaktion:alleFreigeben', (_e, id: unknown) => redaktion?.alleFreigeben(id) ?? { fehler: 'Nicht bereit.' })
  ipcMain.handle('redaktion:vorschlagen', (_e, id: unknown, anzahl: unknown) => redaktion?.themenVorschlagen(id, anzahl) ?? { fehler: 'Nicht bereit.' })
  redaktion.start()
  // ── Cloud-Eingang (Vercel): Abgleich, Board-Auszug, Einrichtung ──
  cloud = registerCloud({
    root: ROOT,
    appRoot: app.getAppPath(),
    board,
    secrets,
    window: () => win,
    fetch: (u, init) => net.fetch(u, init),
    boardChanged: () => win?.webContents.send('board:changed'),
    linkAdded: (card) => {
      const title = card.title
      void fetchLinkPreview(card.url!).then((pv) => {
        if (board.applyPreview(card.id, pv, title)) boardChanged()
      })
    }
  })
  // ── Ende Cloud-Eingang ──
  buildMenu()
  createWindow()
  // Nachrichten, die vor dem Neustart in der Warteschlange standen, starten jetzt.
  for (const t of queue.teams()) startQueued(t)
  // AUFTRAG: wartende Aufgaben nach dem Start abgleichen und jede Minute auf Ergebnisse oder Zeitablauf prüfen.
  checkWaiting()
  setInterval(checkWaiting, 60_000)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// STUDIO: Stand der Produktionen beim Beenden sofort schreiben (sonst nach 400 ms).
app.on('before-quit', () => {
  studio.flush()
  metaHub?.stop()
  upHub?.stop()
  redaktion?.stop()
})
