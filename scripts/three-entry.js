// Quelle für resources/video/three.min.js (npm run vendor:three): three.js mit GLTF-Lader als window.THREE.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
window.THREE = Object.assign({}, THREE, { GLTFLoader, RoomEnvironment })
