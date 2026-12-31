import { createFileRoute } from '@tanstack/react-router'
import { Login } from '../Identity'

export const Route = createFileRoute('/login')({ component: Login })
