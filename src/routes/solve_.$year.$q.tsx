import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { paperSearch } from '../routeSearch'

export const Route = createFileRoute('/solve_/$year/$q')({
  validateSearch: paperSearch,
  component: () => {
    const { year, q } = Route.useParams()
    const search = Route.useSearch()
    return <StudyPage subject="math" paper={{ ...search, year, q }}/>
  },
})
