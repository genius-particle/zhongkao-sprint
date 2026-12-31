import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { paperSearch } from '../routeSearch'

// R17 /solve/chem/:year　化学年卷，按题号进 Item；年卷切换带 fromCockpit 保留原考点返回。
export const Route = createFileRoute('/solve_/chem/$year')({
  validateSearch: paperSearch,
  component: () => <StudyPage subject="chemistry" paper={{ year: Route.useParams().year, fromCockpit: Route.useSearch().fromCockpit }}/>,
})
