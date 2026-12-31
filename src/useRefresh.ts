import { useMemo, useReducer } from 'react'

// 同一查询可手动重试。学档快照变化时也重新读取，即使用户编号未变。
export function useRefresh<T>(value: T, snapshot?: object) {
  const [version, refresh] = useReducer((n: number) => n + 1, 0)
  const query = useMemo(() => ({ value, version, snapshot }), [value, version, snapshot])
  return [query, refresh] as const
}
