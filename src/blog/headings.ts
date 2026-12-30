import { fromMarkdown } from 'mdast-util-from-markdown'
import { toString } from 'mdast-util-to-string'

export interface Heading {
    id: string
    text: string
    level: 2 | 3
    offset: number
}

function slugify(text: string): string {
    return (
        text
            .toLowerCase()
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'section'
    )
}

export function extractHeadings(body: string): Heading[] {
    const headings: Heading[] = []
    const used = new Set<string>()
    for (const block of fromMarkdown(body).children) {
        if (block.type !== 'heading' || (block.depth !== 2 && block.depth !== 3)) continue
        const text = toString(block).trim()
        const base = slugify(text)
        let id = base
        for (let i = 2; used.has(id); i++) id = `${base}-${i}`
        used.add(id)
        headings.push({ id, text, level: block.depth, offset: block.position!.start.offset! })
    }
    return headings
}
