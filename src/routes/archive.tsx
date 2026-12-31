import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { studySearch } from '../routeSearch'

export const Route = createFileRoute('/archive')({
  validateSearch: studySearch,
  component: () => <StudyPage search={{ ...Route.useSearch(), view: 'archive' }}/>,
})
