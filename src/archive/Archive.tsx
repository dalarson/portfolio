import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import './archive.css'
import Browse from './Browse'
import EditorPage from './Editor'

// Every navigation starts a fresh editor, including reopening the same record after a save.
function FreshEditor() {
  return <EditorPage key={useLocation().key} />
}

export default function Archive() {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: 0 } },
  }))
  return <QueryClientProvider client={client}>
    <main className="archive">
      <Routes>
        <Route index element={<Browse />} />
        <Route path="new" element={<FreshEditor />} />
        <Route path="records/:id" element={<FreshEditor />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </main>
  </QueryClientProvider>
}
