interface PublicImage {
    url: string
    alt?: string
}

export interface Category {
    _id: string
    title: string
    slug: string
    description?: string
    displayOrder?: number
}

export interface PostSummary {
    _id: string
    title: string
    slug: string
    excerpt: string
    publishedAt: string
    updatedAt?: string
    coverImage?: PublicImage | null
    categories: Category[]
    readingMinutes: number
}

export interface PostNeighbor {
    title: string
    slug: string
}

export interface Post extends PostSummary {
    body: string
    related: PostSummary[]
    tags?: string[]
    author?: string
    seoTitle?: string
    seoDescription?: string
    previous: PostNeighbor | null
    next: PostNeighbor | null
}

export interface UpcomingProject {
    _id: string
    title: string
    description: string
    image?: PublicImage | null
}

export type Project = {
    _id: string
    title: string
    description: string
} & ({ projectType: 'cloud'; liveUrl: string } | { projectType: 'repo'; githubUrl: string })
