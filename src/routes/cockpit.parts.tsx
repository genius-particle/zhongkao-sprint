import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'

export const Route = createFileRoute('/cockpit/parts')({
  validateSearch: (search: Record<string, unknown>) => ({
    from: search.from === 'chemistry' ? 'chemistry' as const : 'math' as const,
  }),
  component: () => <StudyPage subject="all" report={Route.useSearch().from}/>,
})
