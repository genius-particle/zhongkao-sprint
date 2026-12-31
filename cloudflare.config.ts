import { bindings, defineConfig, exports as workerExports } from 'cf/config'

const name = process.env.SPRINT_WORKER || 'zhongkao-sprint'
export default defineConfig({
  worker: {
    name,
    workersDev: false,
    previewUrls: false,
    entrypoint: './src/server.ts',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    exports: {
      Study: workerExports.durableObject({ storage: 'sqlite' }),
      PartReports: workerExports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      ...(process.env.SPRINT_ORIGIN ? {
        SITE_ORIGIN: bindings.text(process.env.SPRINT_ORIGIN),
        ACCESS_TEAM: bindings.text(process.env.SPRINT_TEAM || ''),
        ACCESS_AUD: bindings.text(process.env.SPRINT_AUD || ''),
        APP_VERSION: bindings.text(process.env.SPRINT_VERSION || 'unknown'),
      } : {}),
      STUDY_INVITES: bindings.secret(),
      STUDY: bindings.durableObject({ worker: name, exportName: 'Study' }),
      PART_REPORTS: bindings.durableObject({ worker: name, exportName: 'PartReports' }),
    },
  },
})
