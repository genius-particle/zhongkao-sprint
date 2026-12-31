import { createFileRoute, notFound } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import { subjectId } from '../subject'
import { cockpitSearch } from '../cockpitOrigin'

export const Route = createFileRoute('/subject/$id')({
  validateSearch: cockpitSearch,
  loader: ({ params }) => {
    const subject = subjectId(params.id)
    if (!subject) throw notFound()
    return subject
  },
  component: () => <StudyPage subject={Route.useLoaderData()}/>,
})
