import { useState } from 'react'
import { Alert, Anchor, Button, Group, Modal, Stack, Table, Text, Title } from '@mantine/core'
import { slugify, type Detail } from '../../api/src/model'
import PostBody from '../blog/PostBody'
import { extractHeadings } from '../blog/headings'

interface Props {
  detail: Detail
  dirty: boolean
  busy: boolean
  publish: (action: 'publish' | 'unpublish') => Promise<void>
}

const sections = { upcoming: 'Works in progress', cloud: 'Projects · Live demo', repo: 'Projects · GitHub repository' }

export default function PublicationControls({ detail, dirty, busy, publish }: Props) {
  const { item, liveRevision, publication } = detail
  const post = item.type === 'post'
  const [action, setAction] = useState<'publish' | 'unpublish' | null>(null)
  const [error, setError] = useState('')
  const settings = item.publication
  const slug = publication?.slug ?? (settings?.slug || slugify(item.title))
  const section = settings?.section ?? 'upcoming'
  const image = settings?.includeImage !== false ? item.cover : null
  const label = liveRevision ? 'Republish' : 'Publish'
  const path = post ? `/blog/${slug}` : '/#projects'
  const date = settings?.publishedAt ?? publication?.publishedAt
  const missing = !slug ? 'Add a public slug in Publication details.'
    : !post && section === 'cloud' && !settings?.liveUrl ? 'Add a live demo URL in Publication details.'
    : !post && section === 'repo' && !settings?.githubUrl ? 'Add a GitHub repository URL in Publication details.' : ''
  const rows: [string, string | undefined][] = [
    ['Public address', path],
    ['Publish date', date ? new Date(date).toLocaleString() : 'When confirmed'],
    ...(post ? [
      ['Author', settings?.author],
      ['Categories', settings?.categories?.join(', ')],
      ['Public tags', settings?.publicTags?.join(', ')],
      ['Featured', settings?.featured ? 'Yes' : 'No'],
      ['SEO title', settings?.seoTitle],
      ['SEO description', settings?.seoDescription],
    ] : [
      ['Shown in', sections[section]],
      ['Live demo URL', section === 'cloud' ? settings?.liveUrl : undefined],
      ['GitHub repository', section === 'repo' ? settings?.githubUrl : undefined],
      ['Display order', settings?.displayOrder?.toString()],
    ]) as [string, string | undefined][],
  ]

  async function confirm() {
    if (!action || busy) return
    setError('')
    try {
      await publish(action)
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
          <Text size="sm" c="dimmed">{post
            ? 'The title, summary and full article, including inline images and Markdown links, will be public. Archive relationships stay private.'
            : 'Only the title, summary and the project details below will be public. Notes, tags and relationships stay private.'}
            {' '}To change these settings, edit Publication details and save.</Text>
          <Table withRowBorders={false} verticalSpacing={4}>
            <Table.Tbody>
              {rows.filter(([, value]) => value).map(([name, value]) => <Table.Tr key={name}>
                <Table.Th w={170}>{name}</Table.Th>
                <Table.Td style={{ overflowWrap: 'anywhere' }}>{value}</Table.Td>
              </Table.Tr>)}
            </Table.Tbody>
          </Table>
          {image && <img src={`/api/archive/media/${image.id}`} alt={image.alt} style={{ maxHeight: 240, objectFit: 'contain' }} />}
          <Title order={3}>{item.title}</Title>
          <Text>{item.summary}</Text>
          {post && <PostBody body={item.body} headings={extractHeadings(item.body)} preview />}
          {missing && <Alert color="yellow">{missing}</Alert>}
        </>}
        {error && <Alert color="red" role="alert">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" disabled={busy} onClick={() => { setAction(null); setError('') }}>Cancel</Button>
          <Button color={action === 'unpublish' ? 'red' : 'blue'} loading={busy} disabled={action === 'publish' && !!missing}
            onClick={confirm}>
            {action === 'unpublish' ? 'Confirm unpublish' : `${label} revision ${item.revision}`}
          </Button>
        </Group>
      </Stack>
    </Modal>
  </Stack>
}
