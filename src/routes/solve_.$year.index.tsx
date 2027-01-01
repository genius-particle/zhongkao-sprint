import { paperSearch } from '../routeSearch'
import { Link, createFileRoute } from '@tanstack/react-router'
import { StudyPage } from '../StudyPage'
import '../paper-shell.css'

// R12 /solve/$year：数学年卷。复用 StudyPage 的主导航、学档切换与年卷上下文，
// 页面本体由 PaperDestination 按 math 无题号渲染 MathPaper 年卷列表。
// 非法年份（非四位数字）直接给出可返回的提示。
export const Route = createFileRoute('/solve_/$year/')({
  validateSearch: paperSearch,
  component: () => {
    const { fromCockpit } = Route.useSearch()
    const year = Route.useParams({ select: p => p.year })
    if (!/^\d{4}$/.test(year)) return <div className="mp-paper" role="alert">
      没有这个年份的数学卷。<Link to="/solve">‹ 返回做题</Link></div>
    return <StudyPage subject="math" paper={{ year, fromCockpit }}/>
  },
})
