import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'

export const Route = createFileRoute('/news')({
  component: () => <StudyPage subject="all" report="news"/>,
})
