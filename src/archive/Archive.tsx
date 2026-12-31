import { useEffect, useRef, useState } from 'react'
import { Alert, Anchor, Badge, Button, Checkbox, FileButton, Group, Modal, Paper, Select, Stack, Text, Textarea, TextInput, Title } from '@mantine/core'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import Markdown from 'react-markdown'
import { imageLimit, imageTypes, relations, statuses, types, type Detail, type Draft, type Item, type Link, type Row } from '../../api/src/model'
import { ArticleImage } from '../blog/PostBody'
import './archive.css'
import PublicationControls from './PublicationControls'

const empty: Draft = { title: '', type: 'note', status: 'private', summary: '', body: '', tags: [], links: [] }
const endpoint = '/api/archive'

const login = '/.auth/login/github?post_login_redirect_uri=/admin'

class AccessDenied extends Error {}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(endpoint + path, { cache: 'no-store', ...options })
  if (response.status === 413) throw new Error('Upload too large. Images must be 5 MB or smaller.')
  if (response.status === 401) throw new Error('Signed out. Sign in again in another tab, then retry.')
  if (response.status === 403 && !options?.method) throw new AccessDenied('Owner access required.')
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Archive API unavailable. Check the deployment or local API server.')
  }
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Archive request failed.')
  return data
}

export default function Archive() {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: 0 } },
  }))
  return <QueryClientProvider client={client}><Gate /></QueryClientProvider>
}

type Principal = { userDetails?: string; userRoles?: string[] }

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

  if (me.data?.userRoles?.includes('owner')) return <Workspace />
  if (me.data) return <Denied user={me.data.userDetails} />
  return <main className="archive">
    <Stack align="center" mt="xl">
      <Title order={1}>Private archive</Title>
      {me.error ? <Alert color="red">Could not check sign-in status. Reload to try again.</Alert>
      : anonymous && import.meta.env.DEV ? <>
        <Text>Local development uses an emulated owner. Changes are saved to the configured database.</Text>
        <form method="post" action="/.auth/login/github"><Button type="submit">Sign in locally</Button></form>
      </> : <Text>{anonymous ? 'Redirecting to GitHub sign-in…' : 'Checking sign-in…'}</Text>}
    </Stack>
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

function Workspace() {
  const client = useQueryClient()
  const [filters, setFilters] = useState({ q: '', type: '', status: '', tag: '', page: 0 })
  const [selected, setSelected] = useState('')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [editorKey, setEditorKey] = useState(0)
  const { q, type, status, tag, page } = filters
  const params = new URLSearchParams({ q, tag, page: String(page) })
  if (type) params.set('type', type)
  if (status) params.set('status', status)
  const list = useQuery({
    queryKey: ['list', filters],
    queryFn: ({ signal }) => request<{ items: Row[]; more: boolean }>(`/records?${params}`, { signal }),
  })
  const record = useQuery({
    queryKey: ['item', selected, editorKey],
    queryFn: ({ signal }) => request<Detail>(`/records/${selected}`, { signal }),
    enabled: !!selected,
    // Keep the revision paired with the editor's original values until an explicit reload.
    staleTime: Infinity,
  })

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function open(id: string, result = '') {
    if (!result && (busy || (dirty && !window.confirm('Discard unsaved changes?')))) return
    setDirty(false)
    setSelected(id)
    setEditorKey(key => key + 1)
    setMessage(result)
    if (result) void client.invalidateQueries({ queryKey: ['list'] })
  }

  function filter(change: Partial<typeof filters>) {
    setFilters({ ...filters, page: 0, ...change })
  }

  if (!dirty && list.error instanceof AccessDenied) return <Denied />

  return <main className="archive">
    <Group justify="space-between" mb="lg">
      <div><Text size="xs" fw={700} c="dimmed">PRIVATE WORKSPACE</Text><Title order={1} m={0}>Archive</Title></div>
      <Group>
        {import.meta.env.DEV ?
          <form method="post" action="/.auth/logout"><Button type="submit" variant="subtle">Sign out</Button></form>
        : <>
          <Anchor href={login} target="_blank">Sign in</Anchor>
          <Anchor href="/.auth/logout">Sign out</Anchor>
        </>}
        <Button onClick={() => open('')} disabled={busy}>New record</Button>
      </Group>
    </Group>
    <div className="archive-grid">
      <Stack gap="sm">
        <TextInput label="Search archive" type="search" value={q} onChange={e => filter({ q: e.target.value })} />
        <Group grow>
          <Select aria-label="Filter type" placeholder="All types" data={[...types]} clearable value={type || null} onChange={v => filter({ type: v ?? '' })} />
          <Select aria-label="Filter status" placeholder="All states" data={[...statuses]} clearable value={status || null} onChange={v => filter({ status: v ?? '' })} />
        </Group>
        <TextInput aria-label="Filter tag" placeholder="Exact tag" value={tag} onChange={e => filter({ tag: e.target.value })} />
        {list.isPending && <Text>Searching…</Text>}
        {list.error && <Alert color="red">{list.error.message}</Alert>}
        {list.data?.items.length === 0 && <Text c="dimmed">No matching records.</Text>}
        {list.data?.items.map(row => <button key={row.id} className="archive-row" aria-pressed={row.id === selected} onClick={() => open(row.id)}>
          <Text fw={600}>{row.title}</Text>
          <Text size="xs" c="dimmed">{row.type} · {row.status}</Text>
        </button>)}
        <Group justify="space-between">
          <Button variant="subtle" disabled={!page} onClick={() => filter({ page: page - 1 })}>Previous</Button>
          <Button variant="subtle" disabled={!list.data?.more} onClick={() => filter({ page: page + 1 })}>Next</Button>
        </Group>
        <Text c="dimmed" size="xs">Backups disabled · No off-site protection</Text>
      </Stack>
      <Paper withBorder p="lg" radius="md">
        {selected && record.isPending ? 'Opening record…' : record.error ? <Alert color="red">{record.error.message}</Alert> :
          <Editor key={editorKey} detail={record.data} rows={list.data?.items ?? []} open={open} dirty={dirty}
            changed={() => { setDirty(true); setMessage('Unsaved changes') }} busy={busy} setBusy={setBusy} message={message} />}
      </Paper>
    </div>
  </main>
}

interface EditorProps {
  detail?: Detail
  rows: Row[]
  open: (id: string, result?: string) => void
  dirty: boolean
  changed: () => void
  busy: boolean
  setBusy: (busy: boolean) => void
  message: string
}

function Editor({ detail, rows, open, changed, busy, setBusy, message, dirty }: EditorProps) {
  const current = detail?.item
  const [draft, setDraft] = useState<Draft>(current ?? empty)
  const [tags, setTags] = useState(draft.tags.join(', '))
  const [preview, setPreview] = useState(false)
  const [error, setError] = useState('')
  const [kind, setKind] = useState<Link['kind']>('related_to')
  const [neighbors, setNeighbors] = useState(detail?.neighbors ?? [])
  const markdown = useRef<HTMLTextAreaElement>(null)
  const cover = draft.cover === undefined && detail?.publication?.section === 'post' && detail.publication.imageId
    ? { id: detail.publication.imageId, alt: detail.publication.metadata.alt ?? '' } : draft.cover

  async function upload(file: File, placement: 'cover' | 'inline') {
    if (file.size > imageLimit || !imageTypes.includes(file.type)) throw new Error('Choose a JPEG, PNG or WebP up to 5 MB.')
    const cursor = markdown.current?.selectionStart ?? draft.body.length
    const { id } = await request<{ id: string }>('/media', { method: 'POST', body: file })
    if (placement === 'cover') {
      edit({ cover: { id, alt: '' } })
    } else {
      const text = `\n\n![Image description](/api/public/media/${id})\n\n`
      edit({ body: draft.body.slice(0, cursor) + text + draft.body.slice(cursor) })
    }
  }

  function edit(patch: Partial<Draft>) {
    setDraft({ ...draft, ...patch })
    changed()
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    const { title, type, status, summary, body, links } = draft
    if (detail?.liveRevision && status !== 'published' &&
      !window.confirm('Saving this status will also remove the public version. Continue?')) return
    const saved = await request<Item>(current ? `/records/${current.id}` : '/records', {
      method: current ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, type, status, summary, body, links, cover: type === 'post' ? cover : undefined,
        revision: current?.revision, version: detail?.version,
        tags: tags.split(',').map(t => t.trim()).filter(Boolean) }),
    })
    open(saved.id, 'Saved')
  }

  async function publish(action: 'publish' | 'unpublish', options = {}) {
    if (!detail || dirty) return
    setBusy(true)
    try {
      await request(`/records/${detail.item.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, version: detail.version, revision: detail.item.revision, ...options }),
      })
      open(detail.item.id, action === 'unpublish' ? 'Unpublished' : detail.liveRevision ? 'Republished' : 'Published')
    } finally {
      setBusy(false)
    }
  }

  return <>
  <form onSubmit={e => { e.preventDefault(); void run(save) }}>
    <fieldset disabled={busy}>
      <Stack>
        <Group justify="space-between">
          <Badge variant="light">{current ? `Revision ${current.revision}` : 'New record'}</Badge>
          <Text size="sm" role="status">{message}</Text>
          <Button type="submit" loading={busy} disabled={!draft.title.trim()}>Save</Button>
        </Group>
        {error && <Alert color="red" role="alert">{error}</Alert>}
        {detail && (current?.type === 'project' || current?.type === 'post') && current.status !== 'archived' &&
          <PublicationControls detail={detail} dirty={dirty} busy={busy} publish={publish} />}
        <TextInput label="Title" required maxLength={300} value={draft.title} onChange={e => edit({ title: e.target.value })} />
        <Group grow>
          <Select label="Type" disabled={!!detail?.publication} allowDeselect={false} data={[...types]} value={draft.type}
            onChange={value => edit({ type: types.find(t => t === value) ?? draft.type })} />
          <Select label="Status" allowDeselect={false} data={statuses.filter(s => s !== 'published' || detail?.liveRevision)} value={draft.status}
            onChange={value => edit({ status: statuses.find(s => s === value) ?? draft.status })} />
        </Group>
        <Textarea label="Summary" maxLength={2000} value={draft.summary} onChange={e => edit({ summary: e.target.value })} />
        {draft.type === 'post' && <Stack gap="xs">
          <Group>
            {(['cover', 'inline'] as const).map(placement =>
              <FileButton key={placement} accept={imageTypes.join(',')} onChange={file => {
                if (file) void run(() => upload(file, placement))
              }}>
                {props => <Button {...props} type="button" disabled={busy || (placement === 'inline' && preview)} variant="light">
                  {placement === 'cover' ? cover ? 'Replace cover' : 'Upload cover' : 'Insert inline image'}
                </Button>}
              </FileButton>)}
          </Group>
          <Text size="xs" c="dimmed">JPEG, PNG or WebP up to 5 MB. Place the cursor in Markdown to insert an image, then edit its description in brackets.</Text>
          {cover && <>
            <img src={`${endpoint}/media/${cover.id}`} alt={cover.alt} style={{ maxHeight: 200, maxWidth: '100%', objectFit: 'contain' }} />
            <TextInput label="Cover alt text" maxLength={300} value={cover.alt}
              onChange={e => edit({ cover: { ...cover, alt: e.target.value } })} />
            <Button type="button" variant="subtle" onClick={() => edit({ cover: null })}>Remove cover</Button>
          </>}
        </Stack>}
        <Group justify="space-between">
          <Text fw={500} size="sm">Markdown</Text>
          <Button type="button" variant="light" size="xs" onClick={() => setPreview(!preview)}>{preview ? 'Edit' : 'Preview'}</Button>
        </Group>
        {preview ? <div className="archive-preview"><Markdown skipHtml components={{ img: ({ src, alt }) => <ArticleImage src={src} alt={alt} preview /> }}>{draft.body}</Markdown></div> :
          <Textarea ref={markdown} aria-label="Markdown body" rows={12} maxLength={500000} value={draft.body} onChange={e => edit({ body: e.target.value })} />}
        <TextInput label="Tags" placeholder="Comma-separated" value={tags} onChange={e => { setTags(e.target.value); changed() }} />
        <Group grow>
          <Select label="Relationship" data={[...relations]} value={kind} allowDeselect={false}
            onChange={v => setKind(relations.find(k => k === v) ?? kind)} />
          <Select label="Link from current results" placeholder="Choose record" value={null}
            data={rows.filter(r => r.id !== current?.id && !draft.links.some(l => l.target === r.id && l.kind === kind))
              .map(r => ({ value: r.id, label: r.title }))}
            onChange={target => {
              const row = rows.find(r => r.id === target)
              if (!row) return
              setNeighbors([...neighbors, row])
              edit({ links: [...draft.links, { target: row.id, kind }] })
            }} />
        </Group>
        {draft.links.map((link, i) => <Group key={`${link.kind}:${link.target}`}>
          <Text size="sm">{link.kind}</Text>
          <Anchor component="button" type="button" onClick={() => open(link.target)}>{neighbors.find(n => n.id === link.target)?.title}</Anchor>
          <Button type="button" variant="subtle" size="xs" onClick={() => edit({ links: draft.links.filter((_, j) => j !== i) })}>Remove</Button>
        </Group>)}
        {detail?.incoming.map(n => <Text key={`${n.id}:${n.kind}`} size="sm">
          <Anchor component="button" type="button" onClick={() => open(n.id)}>{n.title}</Anchor> {n.kind} this record
        </Text>)}
        {current && detail && detail.history.length > 1 && <Select label="Restore a previous version into the editor" value={null}
          placeholder="Save to create a new revision"
          data={detail.history.slice(1).map(h => ({ value: String(h.revision), label: `Revision ${h.revision} · ${new Date(h.saved).toLocaleString()}` }))}
          onChange={revision => {
            if (!revision || !window.confirm('Replace the current editor contents with this revision?')) return
            void run(async () => {
              const old = await request<Detail>(`/records/${current.id}?revision=${revision}`)
              edit({ ...old.item, cover: old.item.cover ?? null, status: current.status })
              setTags(old.item.tags.join(', '))
              setNeighbors(old.neighbors)
            })
          }} />}
      </Stack>
    </fieldset>
  </form>
  {detail && (current?.status === 'archived' ?
    <DeleteRecord detail={detail} dirty={dirty} busy={busy} setBusy={setBusy} open={open} /> :
    <Text mt="lg" size="sm" c="dimmed">To permanently delete this record, set Status to archived and save first.</Text>)}
  </>
}

function DeleteRecord({ detail, dirty, busy, setBusy, open }: Pick<EditorProps, 'dirty' | 'busy' | 'setBusy' | 'open'> & { detail: Detail }) {
  const [opened, setOpened] = useState(false)
  const [title, setTitle] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const { item, history, incoming, version } = detail
  const blocked = dirty || busy || incoming.length > 0

  async function remove() {
    if (blocked || !confirmed || title !== item.title) return
    setBusy(true)
    try {
      await request(`/records/${item.id}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, confirmed, revision: item.revision, version }),
      })
      open('', 'Record and all revisions permanently deleted.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deletion failed.')
    } finally {
      setBusy(false)
    }
  }

  return <Stack mt="lg" gap="xs" align="start">
    {incoming.length > 0 && <Text size="sm">Remove incoming links from the records listed above before deleting.</Text>}
    <Button color="red" variant="outline" disabled={blocked} onClick={() => {
      setTitle('')
      setConfirmed(false)
      setError('')
      setOpened(true)
    }}>Delete permanently…</Button>
    <Modal opened={opened} onClose={() => { if (!busy) setOpened(false) }} title="Permanently delete this record?">
      <Stack>
        <Text>This will erase <strong>{item.title}</strong>, its entire history ({history.length} {history.length === 1 ? 'revision' : 'revisions'}), outgoing links and publication settings. Media files will be kept.</Text>
        <TextInput label="Type the exact record title to confirm" autoComplete="off" disabled={busy}
          value={title} onChange={e => setTitle(e.currentTarget.value)} />
        <Checkbox label="I understand this cannot be undone." disabled={busy}
          checked={confirmed} onChange={e => setConfirmed(e.currentTarget.checked)} />
        {error && <Alert color="red" role="alert">{error}</Alert>}
        <Group justify="end">
          <Button variant="default" disabled={busy} onClick={() => setOpened(false)}>Cancel</Button>
          <Button color="red" loading={busy} disabled={blocked || !confirmed || title !== item.title}
            onClick={() => void remove()}>Delete all revisions</Button>
        </Group>
      </Stack>
    </Modal>
  </Stack>
}
