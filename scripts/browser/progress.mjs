// 只允许固定阶段和设备尺寸进入父进程，断言内容留在子进程。
export function validStage(value) {
  return typeof value === 'string' &&
    /^(?:H(?:[1-9]|[12]\d|3[0-7])|R(?:[1-9]|1\d)|页面|启动|静态资源|全库|横屏交互|跨日回放|跨日重启|second|offline|online|等待拦截|已拦截|响应就绪|已释放|处理完成|收尾)$/.test(value)
}

export function failureKind(error) {
  if (error?.code === 'ERR_ASSERTION') return '断言'
  if (error?.name === 'TimeoutError' || error?.code === 'ETIMEDOUT') return '超时'
  if (error?.name === 'SyntaxError') return '解析'
  if (['ECONNRESET', 'ECONNREFUSED', 'UND_ERR_SOCKET', 'EPIPE'].includes(error?.cause?.code ?? error?.code)) return '连接'
  if (['ENOENT', 'EACCES', 'EPERM', 'EBUSY', 'EADDRINUSE'].includes(error?.code)) return error.code
  return '执行'
}

export const elapsed = start => Math.round(performance.now() - start)

export function progress(stage, width) {
  if (process.send && validStage(stage)) process.send({ stage, width })
}
