import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Chip, Group, MultiSelect, Select, Text, TextInput } from '@mantine/core'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { statuses, types, type Card } from '../../api/src/model'
import { LocalSignInRequired, place, request, typeStyles } from './api'
import { Header, LocalSignIn } from './Chrome'
import Rolodex from './Rolodex'

export default function Browse() {
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const type = params.get('type') ?? ''
  const status = params.get('status') ?? ''
  const tags = params.get('tags') ?? ''
  const selectedTags = tags.split(',').filter(Boolean)
  const [typed, setTyped] = useState({ text: q, applied: q })
  if (typed.applied !== q) setTyped({ text: q, applied: q })
  const centred = useRef('')

  const list = useQuery({
    queryKey: ['list', q, type, status, tags],
    queryFn: ({ signal }) => request<{ items: Card[]; total: number }>(
      `/records?${new URLSearchParams(Object.entries({ q, type, status, tags }).filter(([, value]) => value))}`, { signal }),
    placeholderData: keepPreviousData,
  })
  const tagList = useQuery({
    queryKey: ['tags'],
    queryFn: ({ signal }) => request<{ name: string; count: number }[]>('/tags', { signal }),
  })

  function filter(change: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(change)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    place.focus = ''
    setParams(next, { replace: true })
  }

  useEffect(() => {
    place.search = location.search
  }, [location.search])

  useEffect(() => {
    if (typed.text === q) return
    const timer = setTimeout(() => filter({ q: typed.text }), 250)
    return () => clearTimeout(timer)
  })

  function open(id: string) {
    place.focus = id
    navigate(`/admin/records/${id}`)
  }

  if (import.meta.env.DEV && list.error instanceof LocalSignInRequired) return <LocalSignIn />

  const notice = (location.state as { message?: string } | null)?.message
  const filtered = !!(q || type || status || tags)
  const known = tagList.data ?? []
  const tagOptions = [
    ...known.map(tag => ({ value: tag.name, label: `${tag.name} (${tag.count})` })),
    ...selectedTags.filter(tag => !known.some(k => k.name === tag)).map(tag => ({ value: tag, label: tag })),
  ]

  return <div className="archive-browse">
    <Header><Button onClick={() => navigate('/admin/new')}>New record</Button></Header>
    {notice && <Alert mb="md" role="status">{notice}</Alert>}
    <div className="archive-filters">
      <TextInput label="Search" type="search" placeholder="Title, summary or body" autoFocus value={typed.text}
        onChange={e => setTyped({ text: e.target.value, applied: q })}
        onKeyDown={e => {
          if (e.key === 'Enter' && typed.text === q && centred.current) open(centred.current)
        }} />
      <Select label="Status" placeholder="All states" data={[...statuses]} clearable value={status || null}
        onChange={value => filter({ status: value ?? '' })} />
      <MultiSelect label="Tags" placeholder={selectedTags.length ? undefined : 'Any tag'} data={tagOptions} searchable clearable
        nothingFoundMessage="No matching tags" value={selectedTags} onChange={value => filter({ tags: value.join(',') })} />
    </div>
    <Group gap="xs" mt="sm" align="center">
      <Text size="sm" fw={500} id="archive-type-filter">Type</Text>
      <Chip.Group value={type} onChange={value => filter({ type: typeof value === 'string' ? value : '' })}>
        <Group gap={6} role="group" aria-labelledby="archive-type-filter">
          {types.map(t => <Chip key={t} value={t} size="xs" color={typeStyles[t].color} variant="light"
            // Chips are radios, which cannot normally be cleared by selecting them again.
            onClick={() => { if (type === t) filter({ type: '' }) }}>{typeStyles[t].label}</Chip>)}
        </Group>
      </Chip.Group>
      {filtered && <Button variant="subtle" size="compact-sm" onClick={() => filter({ q: '', type: '', status: '', tags: '' })}>
        Clear filters
      </Button>}
    </Group>
    {list.error && <Alert color="red" mt="md">{list.error.message}</Alert>}
    {list.isPending ? <Text mt="xl">Loading records…</Text> : list.data && (list.data.items.length === 0 ?
      <Text mt="xl" c="dimmed">{filtered ? 'No matching records.' : 'The archive is empty. Create the first record.'}</Text> :
      <Rolodex key={list.dataUpdatedAt} items={list.data.items} total={list.data.total} initialId={place.focus}
        onOpen={open} onCentre={id => { centred.current = id; if (id) place.focus = id }} />)}
  </div>
}
