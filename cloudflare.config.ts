import { bindings, defineConfig, exports as workerExports } from 'cf/config'

const name = 'zhongkao-sprint'
export default defineConfig({
  worker: {
    name,
    entrypoint: './src/server.ts',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    exports: {
      Study: workerExports.durableObject({ storage: 'sqlite' }),
      PartReports: workerExports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      STUDY_INVITES: bindings.secret(),
      STUDY: bindings.durableObject({ worker: name, exportName: 'Study' }),
      PART_REPORTS: bindings.durableObject({ worker: name, exportName: 'PartReports' }),
    },
  },
})
