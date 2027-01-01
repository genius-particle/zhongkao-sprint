export type Bounds = { x0: number, x1: number, y0: number, y1: number, w: number, h: number, unit: number }
export type SvgNode = { tag: string, attrs: Record<string, unknown>, text?: string }
type StepVar = { id: string, label: string, unit: string, min: number, max: number, step: number, value: number }
type StepReadout = { id: string, label: string, value: number }
export type StepRadius = Omit<StepVar, 'unit'> & { x: number, y: number, cx: number, cy: number }
export type BoardFrame = { index?: number, renderer: string, bounds: Bounds, nodes: SvgNode[],
  step?: { id?: string, say: string }, interactive?: { vars: StepVar[], measures: StepReadout[], radiusHandles?: StepRadius[] } }
export type FigureView =
  | { id: string, alt: string, kind: 'asset', assetRef: string | null, mime: string | null }
  | { id: string, alt: string, kind: 'scene', frame: { renderer: string, bounds: Bounds, nodes: SvgNode[] } | null }
export type StepItem = { index: number, id?: string, say: string }
export type XY = [number, number]
type Wire = [string, string, ...XY[]]
export type Wiring = {
  width: number, height: number, assetRef?: string, mark?: boolean, count: number, textLabel?: string,
  terminals: { id: string, label: string, x: number, y: number }[],
  fixed: { id: string, label: string, path: XY[] }[], blocks: [number, number, number, number][],
}
export type WiringDraft = { cut?: string, wires: Wire[], text?: string, start?: string, bends?: XY[] }

export type PartView = {
  id: string, label: string, unitLabel: string, stepLabel: string, ask: string,
  answerable: boolean, required: boolean,
  mode: 'choice' | 'draw' | 'text' | 'value' | 'explain-only' | 'manual-review' | 'wiring', hasBoard: boolean, totalSteps: number,
  wiring?: Wiring,
  stepsUnlocked: boolean, steps?: StepItem[], hasReferenceAnswer: boolean, referenceAnswer?: string, multi?: boolean,
  options?: { key: string, text: string, figure?: string }[], textInput?: boolean, placeholder?: string,
  extraConditions?: string[], disputedCondition?: string, literalReading?: boolean, scientificNotation?: boolean,
}
type GroupItem = { partKey: string, label: string, sub: string, chip: string, stepLabel: string, paperTag?: string }
export type Group = { main: string, examSubQuestion: boolean, items: GroupItem[] }
export type PartState = {
  lastResult: string | null, lastGiven: string | null, solved: boolean, independentOk: boolean,
  helped: boolean, answerRevealed: boolean, unlockedSteps: number, totalSteps: number,
  attempts: number, viewedComplete: boolean,
  history: { at: string, given: string, result: string, assisted: boolean }[],
}
export type PreviewData = {
  hasBoard: boolean, renderer?: string, bounds?: Bounds, nodes?: SvgNode[],
  penHandles?: { point: string, x: number, y: number, mode?: string }[],
  vars?: StepVar[], measures?: StepReadout[], radiusHandles?: StepRadius[],
}
export type LessonView = {
  id: string, subject: string, title: string, slot: string | null, isSingle: boolean,
  groups: Group[], parts: PartView[],
  originalExam?: { images: { assetRef: string, alt: string, width: number, height: number }[] }, score?: string | null,
  stem: { text: string, figures: FigureView[] },
  source: { exam?: string, author?: string, license?: string, attributionAuthor?: boolean }, sourceSha256: string,
  flags: string[], flagLabels: string[], exactTranscript: boolean | null,
  paperSample?: boolean,
  position: { partKey: string, step: number } | null, positions: Record<string, { step: number }>,
  revision: number, doneCount: number, requiredCount: number, explainOnlyCount: number, completionEventCount: number,
  manualReviewCount?: number, pendingCount?: number, progressKey?: string,
  state: Record<string, PartState>, notice?: string,
}

// 纯展示播放器契约：只依赖受控题目视图、动作回调和进度，不绑年份、旧库路径或旧库目录。
export type PreviewInput = {
  changes?: Record<string, number>
  dragMove?: { id: string, pos: { x: number, y: number } } | null
  pens?: Record<string, { x: number, y: number }>
}

export type LessonPlayerActions = {
  onSubmit: (partKey: string, given: string) => Promise<LessonView | null>
  onHelp: (partKey: string, mode: 'step' | 'all' | 'answer') => Promise<LessonView | null>
  onSelectStep: (partKey: string, step: number) => Promise<LessonView | null>
  onSwitchPart: (partKey: string) => void
  onPreview: (partKey: string, input: PreviewInput) => Promise<PreviewData>
  onStepBoard: (partKey: string, stepIndex: number) => Promise<BoardFrame | null>
  onStepPreview: (partKey: string, stepIndex: number, changes: Record<string, number>) => Promise<PreviewData>
}
