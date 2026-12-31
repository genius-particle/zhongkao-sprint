import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { paperSearch } from '../routeSearch'

// R15 /solve/physics/:year　物理年卷，按题号进 Item。
export const Route = createFileRoute('/solve_/physics/$year')({
  validateSearch: paperSearch,
  component: () => <StudyPage subject="physics" paper={{ year: Route.useParams().year, fromCockpit: Route.useSearch().fromCockpit }}/>,
})
