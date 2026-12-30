import { Typography } from '@mantine/core'
import Markdown from 'react-markdown'
import type { Heading } from './headings'

export default function PostBody({ body, headings }: { body: string; headings: Heading[] }) {
    const id = (offset?: number) => headings.find(h => h.offset === offset)?.id
    return (
        <Typography className="blog-body">
            <Markdown skipHtml components={{
                h2: ({ node, children }) => <h2 id={id(node?.position?.start.offset)}>{children}</h2>,
                h3: ({ node, children }) => <h3 id={id(node?.position?.start.offset)}>{children}</h3>,
                img: ({ alt }) => <span>{alt}</span>,
            }}>{body}</Markdown>
        </Typography>
    )
}
