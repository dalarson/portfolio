import type { ReactNode } from 'react'
import { Anchor, Button, Group, Stack, Text, Title } from '@mantine/core'

export function Header({ children }: { children?: ReactNode }) {
  return <Group justify="space-between" mb="lg">
    <div><Text size="xs" fw={700} c="dimmed">PRIVATE WORKSPACE</Text><Title order={1} m={0}>Archive</Title></div>
    <Group>
      {import.meta.env.DEV ?
        <form method="post" action="/.auth/logout"><Button type="submit" variant="subtle">Sign out</Button></form>
      : <>
        <Anchor href="/.auth/login/github?post_login_redirect_uri=/admin" target="_blank">Sign in</Anchor>
        <Anchor href="/.auth/logout">Sign out</Anchor>
      </>}
      {children}
    </Group>
  </Group>
}

export function LocalSignIn() {
  return <Stack align="center" mt="xl">
    <Title order={1}>Private archive</Title>
    <Text>Local development uses an emulated owner. Changes are saved to the configured database.</Text>
    <form method="post" action="/.auth/login/github"><Button type="submit">Sign in locally</Button></form>
  </Stack>
}
