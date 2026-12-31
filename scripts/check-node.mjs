import { pathToFileURL } from 'node:url'
import pkg from '../package.json' with { type: 'json' }

export function checkNode(version) {
  const minimum = pkg.engines.node.match(/^>=(\d+)\.(\d+)\.(\d+)$/)
  if (!minimum) throw new Error('请在 engines.node 指定完整的 Node.js 版本下限')
  const current = version.split('.').map(Number)
  for (const [index, required] of minimum.slice(1).map(Number).entries()) {
    if (current[index] > required) return
    if (current[index] !== required) throw new Error('需要 Node.js ' + pkg.engines.node + '，当前为 ' + version)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(process.version)
  checkNode(process.versions.node)
}
