import { useEffect, useRef, useState } from 'react'
import { Alert, Anchor, Badge, Button, Checkbox, Divider, FileButton, Group, Modal, MultiSelect, NumberInput, Paper, Select, Stack, TagsInput, Text, Textarea, TextInput } from '@mantine/core'
import { useQuery } from '@tanstack/react-query'
import Markdown from 'react-markdown'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { imageLimit, imageTypes, relations, slugify, statuses, types, type Card, type Detail, type Draft, type Item, type Link, type PublicationSettings } from '../../api/src/model'
import { ArticleImage } from '../blog/PostBody'
import { endpoint, LocalSignInRequired, place, request } from './api'
import { Header, LocalSignIn } from './Chrome'
import PublicationControls from './PublicationControls'

const empty: Draft = { title: '', type: 'note', status: 'private', summary: '', body: '', tags: [], links: [] }
const unpublished: PublicationSettings = { slug: '', includeImage: true, publishedAt: null, displayOrder: null }

export default function EditorPage() {
  const { id = '' } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const record = useQuery({
    queryKey: ['item', id, location.key],
    queryFn: ({ signal }) => request<Detail>(`/records/${id}`, { signal }),
    enabled: !!id,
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

  // An empty id returns to the archive.
  function open(target: string, result = '') {
    if (!result && (busy || (dirty && !window.confirm('Discard unsaved changes?')))) return
    if (target && result) place.focus = target
    navigate(target ? `/admin/records/${target}` : `/admin${place.search}`, { state: result ? { message: result } : null })
  }

  if (import.meta.env.DEV && !dirty && record.error instanceof LocalSignInRequired) return <LocalSignIn />

  const message = dirty ? 'Unsaved changes' : (location.state as { message?: string } | null)?.message ?? ''
  return <div className="archive-editor">
    <Header />
    <Anchor component="button" type="button" mb="md" onClick={() => open('')}>← Back to archive</Anchor>
    <Paper withBorder p="lg" radius="md">
      {id && record.isPending ? 'Opening record…' : record.error ? <Alert color="red">{record.error.message}</Alert> :
        <Editor detail={record.data} open={open} dirty={dirty} changed={() => setDirty(true)}
          busy={busy} setBusy={setBusy} message={message} />}
    </Paper>
  </div>
}

function toLocalInput(iso: string | null) {
  if (!iso) return ''
  const date = new Date(iso)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function LinkPicker({ exclude, onPick }: { exclude: (row: Card) => boolean; onPick: (row: Card) => void }) {
  const [term, setTerm] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setQuery(term), 250)
    return () => clearTimeout(timer)
  }, [term])
  const results = useQuery({
    queryKey: ['list', query],
    queryFn: ({ signal }) => request<{ items: Card[] }>(`/records?${new URLSearchParams({ q: query })}`, { signal }),
  })
  const rows = results.data?.items.filter(row => !exclude(row)).slice(0, 50) ?? []
  return <Select label="Link to record" placeholder="Search by title or content" value={null} searchable
    searchValue={term} onSearchChange={setTerm} filter={({ options }) => options}
    nothingFoundMessage={results.isFetching ? 'Searching…' : 'No matching records'}
    data={rows.map(row => ({ value: row.id, label: `${row.title} · ${row.type}` }))}
    onChange={target => {
      const row = rows.find(r => r.id === target)
      if (row) onPick(row)
      setTerm('')
    }} />
}

interface EditorProps {
  detail?: Detail
  open: (id: string, result?: string) => void
  dirty: boolean
  changed: () => void
  busy: boolean
  setBusy: (busy: boolean) => void
  message: string
}

function Editor({ detail, open, changed, busy, setBusy, message, dirty }: EditorProps) {
  const current = detail?.item
  const [draft, setDraft] = useState<Draft>(current ?? empty)
  const [tags, setTags] = useState(draft.tags.join(', '))
  const [preview, setPreview] = useState(false)
  const [error, setError] = useState('')
  const [kind, setKind] = useState<Link['kind']>('related_to')
  const [neighbors, setNeighbors] = useState(detail?.neighbors ?? [])
  const markdown = useRef<HTMLTextAreaElement>(null)
  const cover = draft.cover
  const publishable = draft.type === 'post' || draft.type === 'project'
  const tagList = [...new Set(tags.split(',').map(t => t.trim().toLowerCase()).filter(Boolean))]
  const settings = draft.publication ?? unpublished
  const publicPath = draft.type === 'post' ? `/blog/${settings.slug || slugify(draft.title)}` : '/#projects'

  function stage(patch: Partial<PublicationSettings>) {
    edit({ publication: { ...settings, ...patch } })
  }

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
    const publication = publishable ? {
      ...settings,
      // The reserved public URL cannot change.
      slug: detail?.publication?.slug ?? settings.slug.trim(),
      publicTags: settings.publicTags?.filter(tag => tagList.includes(tag)),
    } : undefined
    if (detail?.liveRevision && status !== 'published' &&
      !window.confirm('Saving this status will also remove the public version. Continue?')) return
    const saved = await request<Item>(current ? `/records/${current.id}` : '/records', {
      method: current ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, type, status, summary, body, links, cover: publishable ? cover : undefined,
        publication, revision: current?.revision, version: detail?.version, tags: tagList }),
    })
    open(saved.id, 'Saved')
  }

  async function publish(action: 'publish' | 'unpublish') {
    if (!detail || dirty) return
    setBusy(true)
    try {
      await request(`/records/${detail.item.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, version: detail.version, revision: detail.item.revision }),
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
        {publishable && <Stack gap="xs">
          <Group>
            {(draft.type === 'post' ? ['cover', 'inline'] as const : ['cover'] as const).map(placement =>
              <FileButton key={placement} accept={imageTypes.join(',')} onChange={file => {
                if (file) void run(() => upload(file, placement))
              }}>
                {props => <Button {...props} type="button" disabled={busy || (placement === 'inline' && preview)} variant="light">
                  {placement === 'inline' ? 'Insert inline image' : `${cover ? 'Replace' : 'Upload'} ${draft.type === 'post' ? 'cover' : 'project image'}`}
                </Button>}
              </FileButton>)}
          </Group>
          <Text size="xs" c="dimmed">JPEG, PNG or WebP up to 5 MB.{draft.type === 'post' &&
            ' Place the cursor in Markdown to insert an image, then edit its description in brackets.'}</Text>
          {cover && <>
            <img src={`${endpoint}/media/${cover.id}`} alt={cover.alt} style={{ maxHeight: 200, maxWidth: '100%', objectFit: 'contain' }} />
            <TextInput label="Image alt text" maxLength={300} value={cover.alt}
              onChange={e => edit({ cover: { ...cover, alt: e.target.value } })} />
            <Button type="button" variant="subtle" onClick={() => edit({ cover: null })}>Remove image</Button>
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
          <LinkPicker exclude={row => row.id === current?.id || draft.links.some(l => l.target === row.id && l.kind === kind)}
            onPick={row => {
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
        {publishable && <>
          <Divider label="Publication details" labelPosition="left" mt="sm" />
          <Text size="sm" c="dimmed">Saved with the record. {detail?.liveRevision
            ? 'The public site keeps its current settings until you republish.' : 'Applied when you publish.'}</Text>
          <TextInput label="Public slug" maxLength={120} placeholder={slugify(draft.title)} readOnly={!!detail?.publication}
            description={detail?.publication ? `${publicPath} · The public address cannot change after first publishing.`
              : `${publicPath} · Leave blank to use the title. Lowercase letters, numbers and hyphens.`}
            value={detail?.publication?.slug ?? settings.slug} onChange={e => stage({ slug: e.target.value })} />
          <Group grow align="start">
            <TextInput label="Publish date" type="datetime-local" value={toLocalInput(settings.publishedAt)}
              description="Blank uses the time of first publishing. A future date hides the item until then."
              onChange={e => stage({ publishedAt: e.target.value ? new Date(e.target.value).toISOString() : null })} />
            {draft.type === 'project' && <NumberInput label="Display order" allowDecimal={false} min={-100000} max={100000}
              description="Lower numbers appear first. Blank sorts after numbered projects."
              value={settings.displayOrder ?? ''} onChange={value => stage({ displayOrder: typeof value === 'number' ? value : null })} />}
          </Group>
          {draft.type === 'project' ? <>
            <Select label="Show in" allowDeselect={false} value={settings.section ?? 'upcoming'}
              data={[{ value: 'upcoming', label: 'Works in progress' }, { value: 'cloud', label: 'Projects · Live demo' },
                { value: 'repo', label: 'Projects · GitHub repository' }]}
              onChange={value => stage({ section: value as PublicationSettings['section'] })} />
            <TextInput label="Live demo URL" type="url" maxLength={2048} placeholder="https://"
              description="Embedded on the project page when shown as a live demo. Must use HTTPS."
              value={settings.liveUrl ?? ''} onChange={e => stage({ liveUrl: e.target.value.trim() })} />
            <TextInput label="GitHub repository URL" type="url" placeholder="https://github.com/owner/repository"
              description="Used when shown as a GitHub repository."
              value={settings.githubUrl ?? ''} onChange={e => stage({ githubUrl: e.target.value.trim() })} />
          </> : <>
            <TextInput label="Public author" maxLength={120} value={settings.author ?? ''} onChange={e => stage({ author: e.target.value })} />
            <TagsInput label="Categories" description="Press Enter to add a category." maxTags={20}
              value={settings.categories ?? []} onChange={categories => stage({ categories })} />
            <MultiSelect label="Public tags" description="Only these tags are shown on the post." data={tagList}
              value={settings.publicTags?.filter(tag => tagList.includes(tag)) ?? []} onChange={publicTags => stage({ publicTags })} />
            <Checkbox label="Feature this post" checked={settings.featured ?? false} onChange={e => stage({ featured: e.target.checked })} />
            <TextInput label="SEO title" maxLength={300} description="Replaces the title in search results and link previews."
              value={settings.seoTitle ?? ''} onChange={e => stage({ seoTitle: e.target.value })} />
            <Textarea label="SEO description" maxLength={2000} autosize minRows={2}
              value={settings.seoDescription ?? ''} onChange={e => stage({ seoDescription: e.target.value })} />
          </>}
          <Checkbox label={`Show the ${draft.type === 'post' ? 'cover' : 'project image'} publicly`} disabled={!cover}
            description={cover ? undefined : 'Upload an image above first.'}
            checked={settings.includeImage && !!cover} onChange={e => stage({ includeImage: e.target.checked })} />
          <Divider mt="sm" />
        </>}
        {current && detail && detail.history.length > 1 && <Select label="Restore a previous version into the editor" value={null}
          placeholder="Save to create a new revision"
          data={detail.history.slice(1).map(h => ({ value: String(h.revision), label: `Revision ${h.revision} · ${new Date(h.saved).toLocaleString()}` }))}
          onChange={revision => {
            if (!revision || !window.confirm('Replace the current editor contents with this revision?')) return
            void run(async () => {
              const old = await request<Detail>(`/records/${current.id}?revision=${revision}`)
              edit({ ...old.item, cover: old.item.cover ?? null, status: current.status,
                publication: old.item.publication ?? draft.publication })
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
