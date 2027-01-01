import type { Draft } from '../../api/src/model'

export const endpoint = '/api/archive'

export class LocalSignInRequired extends Error {}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(endpoint + path, { cache: 'no-store', ...options })
  if (response.status === 413) throw new Error('Upload too large. Images must be 5 MB or smaller.')
  if (import.meta.env.DEV && response.status === 401) throw new LocalSignInRequired('Sign in locally in another tab, then retry.')
  if ([401, 403].includes(response.status)) throw new Error('Owner access required. Sign in again in another tab, then retry.')
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Archive API unavailable. Check the deployment or local API server.')
  }
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Archive request failed.')
  return data
}

// Where the browse view was left, so returning from a record restores it.
export const place = { search: '', focus: '' }

export const typeStyles: Record<Draft['type'], { color: string; label: string }> = {
  project: { color: 'blue', label: 'Projects' },
  post: { color: 'grape', label: 'Posts' },
  note: { color: 'yellow', label: 'Notes' },
  reference: { color: 'teal', label: 'References' },
  experience: { color: 'orange', label: 'Experience' },
  milestone: { color: 'red', label: 'Milestones' },
  idea: { color: 'lime', label: 'Ideas' },
}
