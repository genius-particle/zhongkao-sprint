export type Subject = 'math' | 'physics' | 'chemistry'
export const subjectNames = { math: '数学', physics: '物理', chemistry: '化学' }

export function subjectId(id: unknown): Subject | undefined {
  if (id === 'chem') return 'chemistry'
  if (id === 'math' || id === 'physics' || id === 'chemistry') return id
}
