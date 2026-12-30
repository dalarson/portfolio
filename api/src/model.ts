export const types = ['project', 'post', 'note', 'reference', 'experience', 'milestone', 'idea'] as const
export const statuses = ['private', 'draft', 'archived', 'published'] as const
export const relations = ['related_to', 'part_of', 'references', 'inspired_by', 'documents'] as const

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
}

export interface Item extends Draft {
  id: string
  revision: number
}

export type Row = Pick<Item, 'id' | 'title' | 'type' | 'status'>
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
