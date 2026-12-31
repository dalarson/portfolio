export const types = ['project', 'post', 'note', 'reference', 'experience', 'milestone', 'idea'] as const
export const statuses = ['private', 'draft', 'archived', 'published'] as const
export const relations = ['related_to', 'part_of', 'references', 'inspired_by', 'documents'] as const
export const imageLimit = 5 * 1024 * 1024
export const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
export const imagePath = /^\/api\/public\/media\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/

export interface Link {
  target: string
  kind: typeof relations[number]
}

export interface Draft {
  title: string
  type: typeof types[number]
  status: typeof statuses[number]
  summary: string
  body: string
  tags: string[]
  links: Link[]
  cover?: { id: string; alt: string } | null
  publication?: PublicationSettings
}

export const projectSections = ['upcoming', 'cloud', 'repo'] as const

// Saved with the record and applied to the public site on the next publish.
export interface PublicationSettings {
  slug: string
  includeImage: boolean
  publishedAt: string | null
  displayOrder: number | null
  section?: typeof projectSections[number]
  liveUrl?: string
  githubUrl?: string
  author?: string
  categories?: string[]
  publicTags?: string[]
  featured?: boolean
  seoTitle?: string
  seoDescription?: string
}

export interface Item extends Draft {
  id: string
  revision: number
}

export type Row = Pick<Item, 'id' | 'title' | 'type' | 'status'>
export interface Card extends Row {
  summary: string
  tags: string[]
  updatedAt: string
}
export const listLimit = 1000
export interface Publication {
  section: 'post' | 'project' | 'upcoming'
  slug: string
  publishedAt: string
  displayOrder: number | null
  imageId: string | null
  metadata: {
    projectType?: 'cloud' | 'repo'
    liveUrl?: string
    githubUrl?: string
    featured?: boolean
    author?: string
    categories?: { title: string; slug: string }[]
    tags?: string[]
    alt?: string
    seoTitle?: string
    seoDescription?: string
  }
}

export function slugify(title: string) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 120).replace(/^-|-$/g, '')
}

// Records published before settings were saved with the record only have them on the publication.
export function stagedPublication({ slug, section, publishedAt, displayOrder, imageId, metadata }: Publication): PublicationSettings {
  const common = { slug, includeImage: !!imageId, publishedAt, displayOrder }
  return section === 'post' ? {
    ...common, author: metadata.author ?? '', categories: metadata.categories?.map(c => c.title) ?? [],
    publicTags: metadata.tags ?? [], featured: !!metadata.featured,
    seoTitle: metadata.seoTitle ?? '', seoDescription: metadata.seoDescription ?? '',
  } : {
    ...common, section: section === 'upcoming' ? 'upcoming' : metadata.projectType ?? 'upcoming',
    liveUrl: metadata.liveUrl ?? '', githubUrl: metadata.githubUrl ?? '',
  }
}

export interface Detail {
  item: Item
  liveRevision: number | null
  publication: Publication | null
  version: string
  neighbors: Row[]
  incoming: (Row & { kind: Link['kind'] })[]
  history: { revision: number; saved: string }[]
}
