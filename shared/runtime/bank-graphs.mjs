// Endpoints on the grid boundary, in mathematical coordinates. Blue first.
const line = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 })
const plots = {
  equation: [line(-4, 4, 0, -4)],
  'equation-basic': [line(-5, 4, 3, -4)],
  'equation-standard': [line(0, -4, 5, 1)],
  'equation-variant': [line(-2.5, -4, 1.5, 4)],
  'equation-retest': [line(-5, -4, 3, 4)],
  'equation-next': [line(-0.5, -4, 3.5, 4)],
  'equation-transfer': [line(0, 4, 5, -1)],

  inequality: [line(-2, 4, 5, -3)],
  'inequality-basic': [line(-1, 4, 3, -4)],
  'inequality-standard': [line(-5, -2, 1, 4)],
  'inequality-variant': [line(-5, -2, 1, 4), line(-5, 4, 3, -4)],
  'inequality-retest': [line(-2, 4, 5, -3)],
  'inequality-next': [line(-1.5, -4, 2.5, 4)],
  'inequality-transfer': [line(-3, -4, 5, 4), line(-1, 4, 5, -2)],

  system: [line(-1, 4, 5, -2), line(-5, -4, 3, 4)],
  'system-basic': [line(-5, 0, -1, 4), line(-3, 4, 5, -4)],
  'system-standard': [line(1, -4, 5, 0), line(-3, 4, 5, -4)],
  'system-variant': [line(-3, -4, 5, 4), line(-5, 2, 1, -4)],
  'system-retest': [line(-1.5, 4, 2.5, -4), line(-5, -3, 5, -3)],
  'system-next': [line(-5, -2, 1, 4), line(-3, 4, 5, -4)],
  'system-transfer': [line(0, -4, 5, 1), line(0.5, 4, 4.5, -4)],
}

const prefix = 'math-mt8b-ch23-003-'

export function graphFor(item) {
  if (!item.id.startsWith(prefix) || !item.stem.figures?.some(f => f.id === 'graph')) return
  const key = item.id.slice(prefix.length)
  if (Object.hasOwn(plots, key)) return { lines: plots[key].map(segment => ({ ...segment })) }
}
