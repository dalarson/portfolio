import { useState } from 'react'
import { Alert, Anchor, Button, Checkbox, Group, Modal, MultiSelect, Select, Stack, TagsInput, Text, TextInput, Title } from '@mantine/core'
import type { Detail } from '../../api/src/model'
import PostBody from '../blog/PostBody'
import { extractHeadings } from '../blog/headings'

interface Props {
  detail: Detail
  dirty: boolean
  busy: boolean
  publish: (action: 'publish' | 'unpublish', options?: object) => Promise<void>
}

export default function PublicationControls({ detail, dirty, busy, publish }: Props) {
  const { item, liveRevision, publication } = detail
  const previous = publication?.metadata
  const post = item.type === 'post'
  const [action, setAction] = useState<'publish' | 'unpublish' | null>(null)
  const [error, setError] = useState('')
  const [slug, setSlug] = useState(publication?.slug ??
    item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 120).replace(/^-|-$/g, ''))
  const [kind, setKind] = useState<string>(previous?.projectType ?? 'upcoming')
  const [liveUrl, setLiveUrl] = useState(previous?.liveUrl ?? '')
  const [githubUrl, setGithubUrl] = useState(previous?.githubUrl ?? '')
  const [featured, setFeatured] = useState(previous?.featured ?? false)
  const [author, setAuthor] = useState(previous?.author ?? '')
  const [categories, setCategories] = useState(previous?.categories?.map(c => c.title) ?? [])
  const [tags, setTags] = useState(item.tags.filter(t => previous?.tags?.includes(t)))
  const imageId = post && item.cover !== undefined ? item.cover?.id : publication?.imageId
  const alt = item.cover?.alt ?? previous?.alt
  const [includeImage, setIncludeImage] = useState(!!imageId)
  const label = liveRevision ? 'Republish' : 'Publish'
  const path = post ? `/blog/${slug}` : '/#projects'

  async function confirm() {
    if (!action || busy) return
    setError('')
    try {
      const settings = post ? { kind: 'post', author, categories, tags, featured }
        : kind === 'upcoming' ? { kind } : { kind, url: kind === 'cloud' ? liveUrl : githubUrl }
      await publish(action, action === 'publish' ? { slug, includeImage, settings } : undefined)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update publication.')
    }
  }

  return <Stack gap="xs">
    <Group justify="space-between">
      {liveRevision && <Anchor href={path} target="_blank" rel="noopener noreferrer">
        View live revision {liveRevision}
      </Anchor>}
      <Group gap="xs">
        {liveRevision && <Button type="button" variant="subtle" color="red" disabled={dirty || busy}
          onClick={() => setAction('unpublish')}>Unpublish</Button>}
        <Button type="button" variant="light" disabled={dirty || busy}
          onClick={() => setAction('publish')}>{label}</Button>
      </Group>
    </Group>
    {dirty ? <Text size="sm">Save your changes before updating publication.</Text>
      : liveRevision && liveRevision !== item.revision && <Text size="sm">Revision {item.revision} has unpublished changes.</Text>}
    <Modal opened={!!action} title={action === 'unpublish' ? 'Unpublish this record?' : `Review revision ${item.revision}`}
      size="lg" onClose={() => { if (!busy) { setAction(null); setError('') } }}>
      <Stack>
        {action === 'unpublish' ? <Text>
          Remove “{item.title}” from the public site and return it to draft. Its history, URL and publication settings will be kept.
        </Text> : <>
          <TextInput label="Public slug" description={path} value={slug} readOnly={!!publication}
            maxLength={120} onChange={e => setSlug(e.target.value)} />
          {post ? <>
            <TextInput label="Public author" value={author} onChange={e => setAuthor(e.target.value)} />
            <TagsInput label="Categories" description="Press Enter to add a category." value={categories} onChange={setCategories} />
            <MultiSelect label="Public tags" data={item.tags} value={tags} onChange={setTags} />
            <Checkbox label="Feature this post" checked={featured} onChange={e => setFeatured(e.target.checked)} />
          </> : <>
            <Select label="Show in" value={kind} allowDeselect={false} onChange={value => value && setKind(value)}
              data={[{ value: 'upcoming', label: 'Works in progress' }, { value: 'cloud', label: 'Projects · Live demo' },
                { value: 'repo', label: 'Projects · GitHub repository' }]} />
            {kind === 'cloud' && <TextInput label="HTTPS demo URL" value={liveUrl} onChange={e => setLiveUrl(e.target.value)} />}
            {kind === 'repo' && <TextInput label="GitHub repository URL" value={githubUrl} onChange={e => setGithubUrl(e.target.value)} />}
          </>}
          {imageId && <Checkbox label={`Include ${post ? 'cover' : 'current image'}: ${alt || item.title}`}
            checked={includeImage} onChange={e => setIncludeImage(e.target.checked)} />}
          {imageId && includeImage && <img src={`/api/archive/media/${imageId}`} alt={alt ?? ''} style={{ maxHeight: 240, objectFit: 'contain' }} />}
          <Text size="sm" c="dimmed">{post
            ? 'The title, summary and full article, including inline images and Markdown links, will be public. Archive relationships stay private.'
            : 'Only the title, summary and selected project details will be public. Notes, tags and relationships stay private.'}</Text>
          <Title order={3}>{item.title}</Title>
          <Text>{item.summary}</Text>
          {post && <PostBody body={item.body} headings={extractHeadings(item.body)} preview />}
        </>}
        {error && <Alert color="red" role="alert">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" disabled={busy} onClick={() => { setAction(null); setError('') }}>Cancel</Button>
          <Button color={action === 'unpublish' ? 'red' : 'blue'} loading={busy} onClick={confirm}>
            {action === 'unpublish' ? 'Confirm unpublish' : `${label} revision ${item.revision}`}
          </Button>
        </Group>
      </Stack>
    </Modal>
  </Stack>
}
