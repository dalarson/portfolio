import type { Category, Post, PostSummary, Project, UpcomingProject } from './types'

async function load<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`/api/public/${path}`, { signal })
    if (!response.ok) throw new Error(`Public archive returned HTTP ${response.status}`)
    return response.json()
}

export function fetchProjects(signal: AbortSignal) {
    return load<{ projects: Project[]; upcoming: UpcomingProject[] }>('projects', signal)
}

export function fetchPosts(category: string, page: number, options?: { signal: AbortSignal }) {
    const query = new URLSearchParams({ category, page: String(page) })
    return load<{ posts: PostSummary[]; total: number; categories: Category[]; featured: PostSummary | null }>(
        `posts?${query}`, options?.signal)
}

export async function fetchPostBySlug(slug: string, { signal }: { signal: AbortSignal }): Promise<Post | null> {
    const response = await fetch(`/api/public/posts/${encodeURIComponent(slug)}`, { signal })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`Public archive returned HTTP ${response.status}`)
    return response.json()
}
