import { Outlet, createFileRoute } from '@tanstack/react-router'

// R12 /solve/$year 布局：年份页在 index 子路由，逐题页在 /$q 子路由。
// 布局本身只透传 Outlet，避免父级吞掉 /solve/$year/$q 子页。
export const Route = createFileRoute('/solve_/$year')({
  component: () => <Outlet/>,
})
