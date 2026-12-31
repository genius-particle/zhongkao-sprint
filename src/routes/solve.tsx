import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { studySearch } from '../routeSearch'

export const Route = createFileRoute('/solve')({
  validateSearch: studySearch,
  component: () => <StudyPage search={{ ...Route.useSearch(), view: 'bank' }}/>,
})
