import { createFileRoute, redirect } from '@tanstack/react-router'
import { subjectId } from '../subject'

export const Route = createFileRoute('/map')({
  beforeLoad: ({ location }) => {
    const id = subjectId(new URLSearchParams(location.searchStr).get('subject')) ?? 'math'
    throw redirect({ to: '/subject/$id', params: { id }, replace: true })
  },
})
