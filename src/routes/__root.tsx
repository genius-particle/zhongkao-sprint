import { createRootRoute, HeadContent, Link, Outlet, Scripts } from '@tanstack/react-router'
import { useEffect } from 'react'
import { AccessNotice } from '../AccessNotice'
import style from '../base.css?url'
import product from '../../product.config.json'
import { productTitle } from '../../shared/product-title.mjs'

const title = productTitle(product.name, product.examYear)
const icon = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2034%2034%22%3E%3Crect%20width%3D%2234%22%20height%3D%2234%22%20rx%3D%2210%22%20fill%3D%22%23164d42%22%2F%3E%3Cpath%20d%3D%22M7%2022l7-8%205%204%208-10M19%208h8v8%22%20fill%3D%22none%22%20stroke%3D%22%23d8fba1%22%20stroke-width%3D%223%22%20stroke-linejoin%3D%22round%22%2F%3E%3C%2Fsvg%3E'

function PwaRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(window.location.protocol)) return
    try {
      void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {})
    } catch {}
  }, [])
  return null
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { name: 'theme-color', content: product.themeColor },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { title },
    ],
    links: [
      { rel: 'stylesheet', href: style },
      { rel: 'icon', type: 'image/svg+xml', href: icon },
      { rel: 'manifest', href: '/manifest.webmanifest', crossOrigin: 'use-credentials' },
      { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
    ],
  }),
  component: () => <><PwaRegister /><AccessNotice /><Outlet /></>,
  notFoundComponent: () => <section className="recovery">
    <h1>找不到这个页面</h1>
    <p>请检查链接，或回到今日计划继续学习。</p>
    <Link to="/">返回今日</Link>
  </section>,
  errorComponent: ({ reset }) => <section className="recovery">
    <h1>页面加载失败</h1>
    <button type="button" onClick={reset}>重试</button>
    <a href="/">返回今日</a>
  </section>,
  shellComponent: ({ children }) => (
    <html lang="zh-CN">
      <head><HeadContent /></head>
      <body>
        <header><div className="wrap">
          <a href="/"><img src={icon} width="34" height="34" alt=""/>{title}</a>
          <span>数学 <b> / </b> 物理 <b> / </b> 化学</span>
        </div></header>
        <main className="wrap">{children}</main>
        <footer className="wrap">{import.meta.env.VITE_PRIVATE_BUILD === '1' ? '学习记录由私有站点保存' : '学习记录由本地服务保存'} · 题目来源以各题页内标注为准</footer>
        <Scripts />
      </body>
    </html>
  ),
})
