import { Link } from 'react-router-dom'
import { Badge, Box, Group, Text, Title } from '@mantine/core'
import type { Category, PostSummary } from '../content/types'
import { formatMeta } from './format'
import './blog.css'

export function CategoryBadges({ categories }: { categories?: Category[] }) {
    if (!categories?.length) return null
    return (
        <Group gap={6}>
            {categories.map((c) => (
                <Badge key={c._id} variant="light" size="sm">
                    {c.title}
                </Badge>
            ))}
        </Group>
    )
}

export function PostCard({ post, featured = false }: { post: PostSummary; featured?: boolean }) {
    return (
        <Box
            component={Link}
            to={`/blog/${post.slug}`}
            className="blog-card"
            style={{ border: '1px solid var(--border)' }}
        >
            {post.coverImage ? (
                <img
                    className="blog-card-image"
                    src={post.coverImage.url}
                    alt={post.coverImage.alt ?? ''}
                    loading={featured ? 'eager' : 'lazy'}
                />
            ) : null}
            <Box p="md" style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
                <CategoryBadges categories={post.categories} />
                <Title order={featured ? 2 : 4} className="blog-card-title" c="var(--text-h)">
                    {post.title}
                </Title>
                <Text size="sm" c="dimmed" lineClamp={featured ? 4 : 3}>
                    {post.excerpt}
                </Text>
                <Text size="xs" c="dimmed" mt="auto">
                    {formatMeta(post.publishedAt, post.readingMinutes)}
                </Text>
            </Box>
        </Box>
    )
}
