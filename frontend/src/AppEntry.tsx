import { lazy, Suspense } from 'react'

const App = lazy(() => import('./App.tsx'))

export default function AppEntry() {
  return <Suspense fallback={<main className="workspace-state"><span className="spinner" />正在打开知笺</main>}><App /></Suspense>
}
