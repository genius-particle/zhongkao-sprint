import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { repoPath } from '../paths.mjs'
import { isValidPort } from './common.mjs'

export function verifyHosts(args, run = spawnSync) {
  const [nodeFlag, nodePort, workerFlag, workerPort] = args
  if (args.length !== 4 || nodeFlag !== '--node-port' || workerFlag !== '--worker-port') {
    throw new Error('用法 pnpm browser:check --node-port 4317 --worker-port 4328')
  }
  if (!isValidPort(nodePort) || !isValidPort(workerPort) || Number(nodePort) === Number(workerPort)) {
    throw new Error('请指定两个不同的回环端口（1–65535）')
  }

  // ui-check fixes the origin to IPv4 loopback and creates fresh browser contexts.
  for (const [host, port] of [['Node', nodePort], ['Worker', workerPort]]) {
    const result = run(process.execPath, [repoPath('scripts/browser/ui-check.mjs'), String(port)], {
      stdio: 'ignore', windowsHide: true, timeout: 180000,
    })
    if (result.error || result.status !== 0) throw new Error(host + ' 端口 ' + port + ' 界面检查失败，请核对服务及 Chromium')
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyHosts(process.argv.slice(2))
  console.log('Node 与 Worker 横竖屏界面检查通过')
}
