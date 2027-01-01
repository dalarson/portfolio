import { useEffect, useState } from 'react'
import { Alert, Anchor, Button, Group, Stack, Text, Title } from '@mantine/core'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import './archive.css'
import Browse from './Browse'
import { LocalSignIn } from './Chrome'
import EditorPage from './Editor'

const login = '/.auth/login/github?post_login_redirect_uri=/admin'

type Principal = { userDetails?: string; userRoles?: string[] }

// Every navigation starts a fresh editor, including reopening the same record after a save.
function FreshEditor() {
  return <EditorPage key={useLocation().key} />
}

export default function Archive() {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: 0 } },
  }))
  return <QueryClientProvider client={client}><Gate /></QueryClientProvider>
}

function Gate() {
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async ({ signal }) => {
      const response = await fetch('/.auth/me', { cache: 'no-store', signal })
      if (!response.ok) throw new Error('Sign-in status unavailable.')
      const data: { clientPrincipal?: Principal | null } = await response.json()
      return data.clientPrincipal ?? null
    },
  })
  const anonymous = me.data === null
  useEffect(() => {
    if (anonymous && !import.meta.env.DEV) window.location.replace(login)
  }, [anonymous])

  if (me.data?.userRoles?.includes('owner')) return <main className="archive">
    <Routes>
      <Route index element={<Browse />} />
      <Route path="new" element={<FreshEditor />} />
      <Route path="records/:id" element={<FreshEditor />} />
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  </main>
  if (me.data) return <Denied user={me.data.userDetails} />
  return <main className="archive">
    {me.error ? <Stack align="center" mt="xl">
      <Title order={1}>Private archive</Title>
      <Alert color="red">Could not check sign-in status. Reload to try again.</Alert>
    </Stack> : anonymous && import.meta.env.DEV ? <LocalSignIn />
      : <Stack align="center" mt="xl">
        <Title order={1}>Private archive</Title>
        <Text>{anonymous ? 'Redirecting to GitHub sign-in…' : 'Checking sign-in…'}</Text>
      </Stack>}
  </main>
}

function Denied({ user }: { user?: string }) {
  return <main className="archive">
    <Stack align="center" mt="xl">
      <Title order={1}>Access denied</Title>
      <Text>{user ? `${user} is` : 'This account is'} not allowed to open this archive.</Text>
      <Group>
        <Anchor href="/">Back to the site</Anchor>
        {import.meta.env.DEV ?
          <form method="post" action="/.auth/logout"><Button type="submit" variant="subtle">Sign out</Button></form>
        : <Anchor href="/.auth/logout?post_logout_redirect_uri=/">Sign out</Anchor>}
      </Group>
    </Stack>
  </main>
}
