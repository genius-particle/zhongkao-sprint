import { createFileRoute } from '@tanstack/react-router'
import { PersonalQuestions } from '../personal/PersonalQuestions'

// 个人拍照题独立入口：静态引入保证离线重开时随公共壳一起可用。
export const Route = createFileRoute('/personal')({ component: PersonalQuestions })
