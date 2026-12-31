import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { studySearch } from '../routeSearch'

export const Route = createFileRoute('/knowledge/$topic')({
  validateSearch: studySearch,
  component: () => <StudyPage search={{ ...Route.useSearch(), q: undefined, view: 'knowledge',
    topic: Route.useParams().topic, detail: true }}/>,
})
