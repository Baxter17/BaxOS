import { useCallback, useEffect, useRef, useState } from 'react'
import { Box, Grid3x3, Maximize, RotateCw, Sun } from 'lucide-react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { Card } from '../../shared/types'
import { ModelActions } from './Board'
import { fmtSize } from './boardMedia'
import { IconButton } from './ui'
import './viewer3d.css'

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
  const [spin, setSpin] = useState(false)
  const [wire, setWire] = useState(false)
  const [grid, setGrid] = useState(true)
  const [bg, setBg] = useState<Bg>('dunkel')

  // Szene einmal aufbauen.
  useEffect(() => {
    const el = host.current
    if (!el) return
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false })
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
        <IconButton icon={Maximize} label="Ansicht zurücksetzen" onClick={reset} />
        <IconButton icon={RotateCw} label={spin ? 'Drehen anhalten' : 'Automatisch drehen'} aria-pressed={spin} onClick={() => setSpin((v) => !v)} />
        <IconButton icon={Box} label={wire ? 'Fläche zeigen' : 'Drahtgitter zeigen'} aria-pressed={wire} onClick={() => setWire((v) => !v)} />
        <IconButton icon={Grid3x3} label={grid ? 'Raster ausblenden' : 'Raster einblenden'} aria-pressed={grid} onClick={() => setGrid((v) => !v)} />
        <IconButton icon={Sun} label={`Hintergrund: ${bg}`} onClick={nextBg} />
      </div>
      {busy && <p className="v3-note muted">Modell wird geladen</p>}
      {error && <p className="v3-note v3-error">{error}</p>}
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

export function Viewer3D({ cards, onOpenCard }: { cards: Card[]; onOpenCard: (id: string) => void }): React.JSX.Element {
  const models = cards.filter((c) => c.kind === 'model' && !c.archived)
  const [pick, setPick] = useState<string>('')
  const current = models.find((m) => m.id === pick) ?? models[0]
  if (!models.length)
    return (
      <div className="panel empty-card bo-blocks-empty">
        <p>
          Hier erscheinen 3D-Modelle aus dem Board. Du kannst ein .glb in die Sammlung ziehen, oder das Content- und das Marketing-Team legt dort ein Modell ab, das es in Blender ohne Oberfläche gebaut hat.
        </p>
      </div>
    )
  return (
    <div className="v3">
      <ul className="v3-list" aria-label="Modelle">
        {models.map((m) => (
          <li key={m.id}>
            <button type="button" className={m.id === current?.id ? 'v3-item active' : 'v3-item'} aria-pressed={m.id === current?.id} onClick={() => setPick(m.id)}>
              <span className="v3-item-title ellipsis">{m.title}</span>
              <span className="muted num">{fmtSize(m.size)}</span>
            </button>
          </li>
        ))}
      </ul>
      {current && (
        <div className="v3-main">
          <Stage key={current.id} card={current} />
          <div className="v3-actions">
            <ModelActions card={current} />
            <button type="button" className="btn" onClick={() => onOpenCard(current.id)}>
              Karte öffnen
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
