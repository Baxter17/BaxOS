import { cpSync, rmSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

/** Cloud-Eingang: cloud/ kommt als resources/cloud ins Code-Paket (ohne Probelauf dev/ und Typdateien). BaxOS rollt es selbst auf Vercel aus. */
function cloudResources(): Plugin {
  const from = resolve(__dirname, 'cloud')
  const to = resolve(__dirname, 'resources', 'cloud')
  return {
    name: 'baxos-cloud-resources',
    buildStart() {
      rmSync(to, { recursive: true, force: true })
      cpSync(from, to, { recursive: true, filter: (src) => !src.endsWith('.d.ts') && !src.slice(from.length).split(sep).some((p) => p === 'dev' || p === 'node_modules') })
    }
  }
}

export default defineConfig({
  main: {
    plugins: [cloudResources()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          agentWorker: resolve(__dirname, 'src/main/agentWorker.ts'),
          // REMOTE: Runner für den Cloud-Server (out/main/runner.js samt Chunks, kommt mit dem Code-Paket).
          runner: resolve(__dirname, 'src/runner/index.ts')
        }
      }
    }
  },
  preload: {
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') } } }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } } },
    plugins: [react()]
  }
})
