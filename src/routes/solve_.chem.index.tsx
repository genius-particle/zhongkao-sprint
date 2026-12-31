import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { paperSearch } from '../routeSearch'

// R16 /solve/chem　化学最新年卷（缺年跳最新，接口用 chem 别名）。
export const Route = createFileRoute('/solve_/chem/')({
  validateSearch: paperSearch,
  component: () => <StudyPage subject="chemistry" paper={{ year: 'latest', fromCockpit: Route.useSearch().fromCockpit }}/>,
})
