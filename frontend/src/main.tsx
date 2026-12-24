import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppRouter } from './router'
import { installSessionBoundary } from './pages/stores/session/sessionBoundary'

function mount(root: HTMLElement): void {
  const stopBoundary = installSessionBoundary()
  const app = createRoot(root)
  app.render(<StrictMode><AppRouter /></StrictMode>)
  if (import.meta.hot) import.meta.hot.dispose(() => {
    app.unmount()
    stopBoundary()
  })
}

const root = document.getElementById('root')
if (!root) throw new Error('缺少应用挂载点 #root')
mount(root)
