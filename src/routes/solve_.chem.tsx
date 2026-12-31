import { Outlet } from '@tanstack/react-router'
import { createFileRoute } from '@tanstack/react-router'

// 布局路由：仅挂载子路由（index = R16 最新年卷，$year = R17 年卷）。页面内容在子路由，父组件不再吞掉 /solve/chem/:year。
export const Route = createFileRoute('/solve_/chem')({
  component: () => <Outlet/>,
})
