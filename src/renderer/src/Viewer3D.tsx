import { useCallback, useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { TEAMS, type BlenderScene, type Card, type TeamId } from '../../shared/types'
import { ModelActions } from './Board'
import { asset, fmtSize } from './boardMedia'
import { IconButton, listDate, Tip } from './ui'
import './viewer3d.css'
import { IconCube, IconExpand, IconExternal, IconFolderOpen, IconGrid9, IconRotateCw, IconSun } from './icons'

/*
 * 3D-Ansicht im Referenz-Board: zeigt Modelle (.glb) aus dem Board zum Anschauen. Kein Bearbeiten.
 * Die Datei kommt über den Main-Prozess, nichts wird geladen oder hochgeladen.
 */

interface Info {
  size: [number, number, number]
  triangles: number
  meshes: number
  materials: number
}

type Bg = 'dunkel' | 'hell' | 'studio'
const BG: Record<Bg, string> = { dunkel: '#18181b', hell: '#e8e8ec', studio: '#3b3b44' }

function Stage({ card }: { card: Card }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const three = useRef<{ scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; grid: THREE.GridHelper; root: THREE.Object3D | null; frame: () => void } | null>(null)
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  // Ohne WebGL: kein Laden, ein fester Hinweis (das Laden-Effekt setzt Fehler sonst zurück).
  const [noGl, setNoGl] = useState(false)
  const glFehlt = useRef(false)
  const [spin, setSpin] = useState(false)
  const [wire, setWire] = useState(false)
  const [grid, setGrid] = useState(true)
  const [bg, setBg] = useState<Bg>('dunkel')

  // Szene einmal aufbauen.
  useEffect(() => {
    const el = host.current
    if (!el) return
    // Ohne WebGL (Grafiktreiber, Fernsitzung) wirft three.js: dann ein Hinweis statt einer leeren App.
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false })
    } catch {
      glFehlt.current = true
      setNoGl(true)
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.outputColorSpace = THREE.SRGBColorSpace
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(BG.dunkel)
    const pm = new THREE.PMREMGenerator(renderer)
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environmentIntensity = 0.55
    const key = new THREE.DirectionalLight(0xffffff, 0.9)
    key.position.set(3, 5, 4)
    scene.add(key)
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 5000)
    camera.position.set(2.4, 1.6, 3)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.autoRotateSpeed = 1.6
    const gridHelper = new THREE.GridHelper(10, 20, 0x666670, 0x3a3a42)
    scene.add(gridHelper)
    const frame = (): void => {
      const root = three.current?.root
      if (!root) return
      const box = new THREE.Box3().setFromObject(root)
      if (box.isEmpty()) return
      const c = box.getCenter(new THREE.Vector3())
      const s = box.getSize(new THREE.Vector3())
      const r = Math.max(s.x, s.y, s.z) || 1
      const dist = (r / 2 / Math.tan((camera.fov * Math.PI) / 360)) * 1.9
      camera.position.set(c.x + dist * 0.7, c.y + dist * 0.45, c.z + dist * 0.9)
      camera.near = Math.max(r / 1000, 0.001)
      camera.far = r * 100
      camera.updateProjectionMatrix()
      controls.target.copy(c)
      controls.update()
    }
    three.current = { scene, camera, controls, grid: gridHelper, root: null, frame }
    const resize = (): void => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    let raf = 0
    const loop = (): void => {
      raf = requestAnimationFrame(loop)
      controls.update()
      renderer.render(scene, camera)
    }
    loop()
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      controls.dispose()
      scene.traverse((o) => {
        const m = o as THREE.Mesh
        if (m.geometry) m.geometry.dispose()
      })
      pm.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      three.current = null
    }
  }, [])

  // Modell laden.
  useEffect(() => {
    // Ohne WebGL nichts laden (bis zu 300 MB über IPC für nichts).
    if (glFehlt.current) return
    let dead = false
    setBusy(true)
    setError('')
    setInfo(null)
    void window.bax.modelBytes(card.id).then((r) => {
      const t = three.current
      if (dead || !t) return
      if (!r) {
        setBusy(false)
        return setError('Die Datei ist nicht mehr da.')
      }
      const buf = (r.bytes.buffer as ArrayBuffer).slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength)
      new GLTFLoader().parse(
        buf,
        '',
        (gltf) => {
          if (dead || !three.current) return
          const cur = three.current
          if (cur.root) {
            cur.scene.remove(cur.root)
            cur.root.traverse((o) => {
              const m = o as THREE.Mesh
              m.geometry?.dispose()
            })
          }
          const root = gltf.scene
          cur.scene.add(root)
          cur.root = root
          let tris = 0
          let meshes = 0
          const mats = new Set<THREE.Material>()
          root.traverse((o) => {
            const m = o as THREE.Mesh
            if (!m.isMesh) return
            meshes++
            const idx = m.geometry.index
            tris += idx ? idx.count / 3 : (m.geometry.attributes.position?.count ?? 0) / 3
            for (const x of Array.isArray(m.material) ? m.material : [m.material]) mats.add(x)
          })
          const box = new THREE.Box3().setFromObject(root)
          const s = box.getSize(new THREE.Vector3())
          cur.grid.position.y = box.min.y
          const span = Math.max(s.x, s.z, s.y) * 3 || 10
          cur.grid.scale.setScalar(span / 10)
          cur.frame()
          setInfo({ size: [s.x, s.y, s.z], triangles: Math.round(tris), meshes, materials: mats.size })
          setBusy(false)
        },
        (err) => {
          if (dead) return
          setBusy(false)
          setError(`Das Modell lässt sich nicht anzeigen: ${err instanceof Error ? err.message : 'unbekanntes Format'}. Unterstützt ist .glb ohne Komprimierung.`)
        }
      )
    })
    return () => {
      dead = true
    }
  }, [card.id])

  useEffect(() => {
    const t = three.current
    if (!t) return
    t.controls.autoRotate = spin
  }, [spin])
  useEffect(() => {
    const t = three.current
    if (!t?.root) return
    t.root.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      for (const x of Array.isArray(m.material) ? m.material : [m.material]) (x as THREE.MeshStandardMaterial).wireframe = wire
    })
  }, [wire, info])
  useEffect(() => {
    const t = three.current
    if (t) t.grid.visible = grid
  }, [grid])
  useEffect(() => {
    const t = three.current
    if (t) (t.scene.background as THREE.Color).set(BG[bg])
  }, [bg])

  const reset = useCallback(() => three.current?.frame(), [])
  const nextBg = (): void => setBg((b) => (b === 'dunkel' ? 'studio' : b === 'studio' ? 'hell' : 'dunkel'))
  const fmt = (n: number): string => n.toLocaleString('de-DE', { maximumFractionDigits: n < 10 ? 2 : 1 })

  return (
    <div className="v3-stage">
      <div className="v3-canvas" ref={host} aria-label={`3D-Ansicht von ${card.title}`} role="img" />
      <div className="v3-tools" role="toolbar" aria-label="Ansicht">
        <IconButton icon={IconExpand} label="Ansicht zurücksetzen" onClick={reset} />
        <IconButton icon={IconRotateCw} label={spin ? 'Drehen anhalten' : 'Automatisch drehen'} aria-pressed={spin} onClick={() => setSpin((v) => !v)} />
        <IconButton icon={IconCube} label={wire ? 'Fläche zeigen' : 'Drahtgitter zeigen'} aria-pressed={wire} onClick={() => setWire((v) => !v)} />
        <IconButton icon={IconGrid9} label={grid ? 'Raster ausblenden' : 'Raster einblenden'} aria-pressed={grid} onClick={() => setGrid((v) => !v)} />
        <IconButton icon={IconSun} label={`Hintergrund: ${bg}`} onClick={nextBg} />
      </div>
      {noGl ? (
        <p className="v3-note muted">Die 3D-Ansicht braucht WebGL, das auf diesem Rechner gerade nicht verfügbar ist. „In Blender öffnen“ geht trotzdem.</p>
      ) : (
        <>
          {busy && <p className="v3-note muted">Modell wird geladen</p>}
          {error && <p className="v3-note v3-error">{error}</p>}
        </>
      )}
      <div className="v3-info num">
        <span className="v3-title">{card.title}</span>
        {info && (
          <span className="muted">
            {fmt(info.size[0])} × {fmt(info.size[1])} × {fmt(info.size[2])} Einheiten · {info.triangles.toLocaleString('de-DE')} Dreiecke · {info.meshes} Teile · {info.materials} Materialien · {fmtSize(card.size)}
          </span>
        )}
      </div>
      <p className="v3-help muted">Ziehen dreht, Mausrad zoomt, rechte Maustaste oder Umschalt+Ziehen verschiebt.</p>
    </div>
  )
}

export function Viewer3D({ cards, onOpenCard, pick, onOpenChat }: { cards: Card[]; onOpenCard: (id: string) => void; /** Szene aus dem Chat („Im Board unter 3D“) */ pick?: { id: string; at: number }; onOpenChat?: (team: TeamId, chatId: string) => void }): React.JSX.Element {
  const [scenes, setScenes] = useState<BlenderScene[]>([])
  // Neu laden, wenn sich Karten ändern (eine neue Fassung legt eine neue Karte an).
  useEffect(() => {
    let off = false
    void window.bax.blenderScenes().then((s) => !off && setScenes(s))
    return () => {
      off = true
    }
  }, [cards])
  const byId = new Map(cards.map((c) => [c.id, c]))
  // Alle Szenen (mit Karte, wenn es eine 3D-Ansicht gibt); Modelle, die zu keiner Szene gehören.
  const sceneItems = scenes.map((s) => {
    const c = s.karte ? byId.get(s.karte) : undefined
    return { scene: s, card: c && c.kind === 'model' && !c.archived ? c : undefined }
  })
  const sceneCards = new Set(sceneItems.flatMap((x) => (x.card ? [x.card.id] : [])))
  const models = cards.filter((c) => c.kind === 'model' && !c.archived && !sceneCards.has(c.id))
  const [sel, setSel] = useState<string>('')
  useEffect(() => {
    if (pick) setSel(`s:${pick.id}`)
  }, [pick])
  // Gewählt ist eine Szene (s:) oder ein Modell (m:); sonst die neueste Szene, dann das erste Modell.
  const selScene = sceneItems.find((x) => `s:${x.scene.id}` === sel)
  const selModel = models.find((m) => `m:${m.id}` === sel)
  const scene = selScene ?? (selModel ? undefined : sceneItems[0])
  const model = scene ? undefined : (selModel ?? models[0])
  const [msg, setMsg] = useState('')
  useEffect(() => setMsg(''), [sel])
  if (!sceneItems.length && !models.length)
    return (
      <div className="panel empty-card bo-blocks-empty">
        <p>Hier erscheinen 3D-Szenen des 3D-Teams und 3D-Modelle aus dem Board. Ein .glb kannst du auch in die Sammlung ziehen.</p>
      </div>
    )
  const openScene = async (id: string, how: 'blender' | 'folder'): Promise<void> => {
    setMsg('')
    const r = await window.bax.blenderOpen(id, how)
    if (r) setMsg(r)
  }
  return (
    <div className="v3">
      <div className="v3-side">
        {sceneItems.length > 0 && (
          <>
            <h3 className="v3-sec">Szenen aus Blender</h3>
            <ul className="v3-list" aria-label="Szenen aus Blender">
              {sceneItems.map(({ scene: s, card }) => (
                <li key={s.id}>
                  <button type="button" className={s.id === scene?.scene.id ? 'v3-item v3-scene active' : 'v3-item v3-scene'} aria-pressed={s.id === scene?.scene.id} onClick={() => setSel(`s:${s.id}`)}>
                    {card?.poster ? <img className="v3-thumb" src={asset(card.poster)} alt="" /> : <span className="v3-thumb" aria-hidden="true" />}
                    <span className="v3-scene-text">
                      <span className="v3-item-title ellipsis">{s.titel}</span>
                      <span className="muted num">
                        Fassung {s.fassung} · {listDate(s.geaendert)}
                      </span>
                      <span className="muted">{TEAMS.find((t) => t.id === s.team)?.name ?? s.team}-Team</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {models.length > 0 && (
          <>
            <h3 className="v3-sec">Modelle</h3>
            <ul className="v3-list" aria-label="Modelle">
              {models.map((m) => (
                <li key={m.id}>
                  <button type="button" className={m.id === model?.id ? 'v3-item active' : 'v3-item'} aria-pressed={m.id === model?.id} onClick={() => setSel(`m:${m.id}`)}>
                    <span className="v3-item-title ellipsis">{m.title}</span>
                    <span className="muted num">{fmtSize(m.size)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {scene && (
        <div className="v3-main">
          <div className="v3-stage-wrap">
            {scene.card ? (
              <>
                <Stage key={`${scene.card.id}-${scene.card.asset}`} card={scene.card} />
                <span className="v3-badge num">Fassung {scene.scene.karteFassung ?? scene.scene.fassung}</span>
              </>
            ) : (
              <div className="v3-stage">
                <p className="v3-note muted">Für diese Szene gibt es keine 3D-Ansicht. „In Blender öffnen“ zeigt sie dir.</p>
              </div>
            )}
          </div>
          {scene.card && (scene.scene.karteFassung ?? scene.scene.fassung) < scene.scene.fassung && (
            <p className="muted v3-hint">
              Die Ansicht zeigt Fassung {scene.scene.karteFassung}. Fassung {scene.scene.fassung} öffnest du in Blender.
            </p>
          )}
          <div className="v3-actions">
            <Tip text={`Öffnet eine Kopie von Fassung ${scene.scene.fassung}. Deine Änderungen dort überschreibt das Team nicht.`}>
              <button type="button" className="btn primary with-icon" onClick={() => void openScene(scene.scene.id, 'blender')}>
                <IconExternal size={16} strokeWidth={1.5} aria-hidden="true" />
                In Blender öffnen
              </button>
            </Tip>
            <button type="button" className="btn with-icon" onClick={() => void openScene(scene.scene.id, 'folder')}>
              <IconFolderOpen size={16} strokeWidth={1.5} aria-hidden="true" />
              Ordner zeigen
            </button>
            {scene.scene.chatId && onOpenChat && (
              <button type="button" className="btn" onClick={() => onOpenChat(scene.scene.team, scene.scene.chatId!)}>
                Chat öffnen
              </button>
            )}
            {scene.card && (
              <button type="button" className="btn" onClick={() => onOpenCard(scene.card!.id)}>
                Karte öffnen
              </button>
            )}
            {msg && (
              <span className="error-text" role="alert">
                {msg}
              </span>
            )}
          </div>
        </div>
      )}
      {model && (
        <div className="v3-main">
          <Stage key={model.id} card={model} />
          <div className="v3-actions">
            <ModelActions card={model} />
            <button type="button" className="btn" onClick={() => onOpenCard(model.id)}>
              Karte öffnen
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
