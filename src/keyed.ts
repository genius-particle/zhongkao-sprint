// 相同片段或同一时刻的记录可重复出现，只在同值项之间编号。
export function keyed<T>(items: readonly T[], identify: (item: T) => string = JSON.stringify) {
  const counts = new Map<string, number>()
  return items.map(item => {
    const id = identify(item)
    const count = counts.get(id) ?? 0
    counts.set(id, count + 1)
    return { item, key: id + ':' + count }
  })
}
