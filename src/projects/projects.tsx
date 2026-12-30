import { useEffect, useState } from 'react';
import { fetchProjects } from '../content/queries';
import { ProjectShowcase } from './projectShowcase';
import { UpcomingSection } from '../components/UpcomingSection';
import { Stack } from '@fluentui/react';
import { Alert, Loader, Tabs } from '@mantine/core';

export const Projects = () => {
    const [data, setData] = useState<Awaited<ReturnType<typeof fetchProjects>>>();
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        fetchProjects(controller.signal).then(setData).catch(() => {
            if (!controller.signal.aborted) setFailed(true);
        });
        return () => controller.abort();
    }, []);

    if (failed) return <Alert color="red">Unable to load projects. Please try again later.</Alert>;
    if (!data) return <Loader size="sm" />;
    return (
        <Tabs defaultValue="projects" pt="md">
            <Tabs.List justify="center">
                <Tabs.Tab value="projects">Projects</Tabs.Tab>
                <Tabs.Tab value="in-progress">Works in progress</Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="projects">
                <Stack tokens={{ childrenGap: 40 }} styles={{ root: { padding: '40px 0' } }}>
                    {data.projects.map((project) => (
                        <ProjectShowcase key={project._id} project={project} />
                    ))}
                </Stack>
            </Tabs.Panel>

            <Tabs.Panel value="in-progress">
                <UpcomingSection items={data.upcoming} />
            </Tabs.Panel>
        </Tabs>
    );
};
