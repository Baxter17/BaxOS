import { defineConfig } from 'vitest/config'

// Die GitHub-Rechner (vor allem macOS) sind langsam: git-lastige Tests brauchen dort mehr als die üblichen 5 s.
export default defineConfig({
  test: { testTimeout: 30000, hookTimeout: 30000 }
})
