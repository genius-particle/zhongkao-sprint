import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { studySearch } from '../routeSearch'

export const Route = createFileRoute('/')({
  validateSearch: studySearch,
  component: () => <StudyPage search={Route.useSearch()}/>,
})
