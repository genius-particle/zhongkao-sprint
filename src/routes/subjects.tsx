import { createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'

export const Route = createFileRoute('/subjects')({
  component: () => <StudyPage subject="all"/>,
})
