import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { paperSearch } from '../routeSearch'

// R14 /solve/physics　物理最新年卷（缺年跳最新）。
export const Route = createFileRoute('/solve_/physics/')({
  validateSearch: paperSearch,
  component: () => <StudyPage subject="physics" paper={{ year: 'latest', fromCockpit: Route.useSearch().fromCockpit }}/>,
})
