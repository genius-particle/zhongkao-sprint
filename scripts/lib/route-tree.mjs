import { readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repoRoot } from '../paths.mjs'

// 沿 React Start 的依赖链定位构建用的生成器。Start 的入口解析和页尾生成
// 没有独立的公开导出，升级锁文件时由真实路由树测试核对这些内部入口。
const start = createRequire(import.meta.resolve('@tanstack/react-start/plugin/vite'))
const core = start.resolve('@tanstack/start-plugin-core/package.json')
const { Generator } = createRequire(core)('@tanstack/router-generator')
const esm = new URL('./dist/esm/', pathToFileURL(core))
const { parseStartConfig } = await import(new URL('vite/schema.js', esm))
const { resolveStartEntryPlan } = await import(new URL('planning.js', esm))
const { buildRouteTreeFileFooterFromConfig } = await import(new URL('start-router-plugin/route-tree-footer.js', esm))

export async function checkGeneratedTree(text) {
  // 对应 vite.config.ts 中无参数的 tanstackStart()。
  const corePluginOpts = { framework: 'react' }
  const startConfig = parseStartConfig({}, corePluginOpts, repoRoot)
  const resolvedStartConfig = resolveStartEntryPlan({ root: repoRoot, startConfig, defaultEntryPaths: {} })
  const generatedRouteTreePath = resolve(startConfig.router.generatedRouteTree)
  const config = {
    ...startConfig.router,
    tmpDir: repoRoot,
    routeTreeFileFooter: () => buildRouteTreeFileFooterFromConfig({
      generatedRouteTreePath, corePluginOpts, getConfig: () => ({ startConfig, resolvedStartConfig }),
    }),
  }
  // 生成器逐字比较格式化结果，只有不一致时才尝试写临时文件。
  // tmpDir 指向已有目录，拦截首次写入，路由源文件也禁止自动修正。
  const fs = {
    async readFile(path) {
      const file = resolve(path)
      const content = file === generatedRouteTreePath ? text : await readFile(file, 'utf8')
      return { stat: await stat(file, { bigint: true }), fileContent: content.replaceAll('\r\n', '\n') }
    },
    writeFile() {
      throw new Error('路由树与 TanStack 生成结果不一致，请运行 pnpm build 并核对差异')
    },
  }
  await new Generator({ root: repoRoot, config, fs, writeRouteFiles: false }).run()
}
