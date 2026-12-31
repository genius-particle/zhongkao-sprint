// 只允许固定阶段和设备尺寸进入父进程，断言内容留在子进程。
export function validStage(value) {
  return typeof value === 'string' &&
    /^(?:H(?:[1-9]|[12]\d|3[0-7])|R(?:[1-9]|1\d)|页面|启动|跨日重启|second|offline|online|等待拦截|已拦截|响应就绪|已释放|处理完成|收尾)$/.test(value)
}

export function progress(stage, width) {
  if (process.send && validStage(stage)) process.send({ stage, width })
}
