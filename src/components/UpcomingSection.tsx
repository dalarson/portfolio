import { Card, SimpleGrid, Stack, Text, Title } from '@mantine/core'
import type { UpcomingProject } from '../content/types'

export function UpcomingSection({ items }: { items: UpcomingProject[] }) {
    return (
        <Stack gap="xl" pt="md">
                <Text c="dimmed" ta="center">A sneak peek at what I'm planning to build next.</Text>
                {items.length === 0 ? (
                    <Text c="dimmed" ta="center">Nothing here yet. Check back soon.</Text>
                ) : (
                    <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
                        {items.map((item) => (
                            <Card key={item._id} withBorder radius="md" padding={0}>
                                {item.image && (
                                    <img
                                        src={item.image.url}
                                        alt={item.image.alt ?? item.title}
                                        loading="lazy"
                                        style={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', display: 'block' }}
                                    />
                                )}
                                <Stack gap={6} p="md">
                                    <Title order={4} c="black">{item.title}</Title>
                                    <Text size="sm" c="dimmed">{item.description}</Text>
                                </Stack>
                            </Card>
                        ))}
                    </SimpleGrid>
                )}
        </Stack>
    )
}
