import { cloudflare } from '@cloudflare/vite-plugin'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { embedExamPack, examText } from './scripts/lib/exam-pack.mjs'

export default defineConfig({
  envDir: '.local',
  environments: {
    client: { build: { manifest: true } },
  },
  plugins: [
    {
      name: 'worker-exam-pack',
      apply: 'build',
      applyToEnvironment: environment => environment.name === 'ssr',
      generateBundle: {
        order: 'pre',
        handler(_, bundle) {
          const root = this.environment.config.root
          embedExamPack(Object.values(bundle), () => {
            if (process.env.SPRINT_EMPTY_EXAMS === '1') return null
            const local = resolve(root, '.local/lessons/manifest.json')
            if (existsSync(local)) return { local: JSON.stringify(JSON.parse(readFileSync(local, 'utf8'))) }
            return examText(root)
          })
        },
      },
    },
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      ...(process.env.SPRINT_NODE_PREVIEW === '1' ? { persistState: false } : {}),
    }),
    tanstackStart(),
    react(),
  ],
})
