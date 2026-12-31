import { Typography } from '@mantine/core'
import Markdown from 'react-markdown'
import type { Heading } from './headings'
import { imagePath } from '../../api/src/model'

export function ArticleImage({ src, alt, preview }: { src?: string; alt?: string; preview?: boolean }) {
    const id = src && imagePath.exec(src)?.[1]
    return id ? <img src={preview ? `/api/archive/media/${id}` : src} alt={alt ?? ''} loading="lazy"
        style={{ maxWidth: '100%', height: 'auto' }} /> : <span>{alt}</span>
}

export default function PostBody({ body, headings, preview }: { body: string; headings: Heading[]; preview?: boolean }) {
    const id = (offset?: number) => headings.find(h => h.offset === offset)?.id
    return (
        <Typography className="blog-body">
            <Markdown skipHtml components={{
                h2: ({ node, children }) => <h2 id={id(node?.position?.start.offset)}>{children}</h2>,
                h3: ({ node, children }) => <h3 id={id(node?.position?.start.offset)}>{children}</h3>,
                img: ({ src, alt }) => <ArticleImage src={src} alt={alt} preview={preview} />,
            }}>{body}</Markdown>
        </Typography>
    )
}
