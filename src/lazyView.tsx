import { lazy, Suspense, type FunctionComponent } from 'react'

export function LoadFailure() {
  // 浏览器会记住失败的模块请求。重载当前地址可重新取包并保留题位、分问和返回路径。
  return <p role="alert">页面资源加载失败，请检查网络或本地服务。
    <button type="button" onClick={() => window.location.reload()}>重新加载</button>
  </p>
}

function DeferredView<P extends object>(View: FunctionComponent<P>, props: P) {
  return <Suspense fallback={<p role="status">正在加载页面…</p>}>
    <View {...props}/>
  </Suspense>
}

export function lazyView<P extends object>(load: () => Promise<FunctionComponent<P>>) {
  const View = lazy<FunctionComponent<P>>(() => load().then(
    component => ({ default: component }),
    () => ({ default: LoadFailure }),
  ))
  return (DeferredView<P>).bind(null, View)
}
