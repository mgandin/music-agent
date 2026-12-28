/** The small part of Markdown the model uses, as data, so that the page never inserts raw HTML. */
export type Inline =
  | Readonly<{ type: 'text' | 'bold' | 'italic'; text: string }>
  | Readonly<{ type: 'link'; text: string; url: string }>

export type Block =
  | Readonly<{ type: 'paragraph'; content: readonly Inline[] }>
  | Readonly<{ type: 'list'; ordered: boolean; items: readonly (readonly Inline[])[] }>

const INLINE =
  /\[(?<label>[^\]]+)\]\((?<target>https:\/\/[^\s)]+)\)|(?<url>https:\/\/[^\s)<>]*[^\s)<>.,;:!?])|\*\*(?<bold>[^*]+)\*\*|\*(?<italic>[^*\s](?:[^*]*[^*\s])?)\*/g

export const parseInline = (line: string): readonly Inline[] => {
  const matches = [...line.matchAll(INLINE)]
  const parts = matches.flatMap((match, index): readonly Inline[] => {
    const previous = matches[index - 1]
    const before = line.slice(previous ? previous.index + previous[0].length : 0, match.index)
    const { label, target, url, bold, italic } = match.groups ?? {}
    const found: Inline =
      label !== undefined && target !== undefined
        ? { type: 'link', text: label.replaceAll('*', ''), url: target }
        : url !== undefined
          ? { type: 'link', text: url, url }
          : bold !== undefined
            ? { type: 'bold', text: bold }
            : { type: 'italic', text: italic ?? '' }
    return [{ type: 'text', text: before }, found]
  })
  const last = matches.at(-1)
  const rest = line.slice(last ? last.index + last[0].length : 0)
  return [...parts, { type: 'text', text: rest } as const].filter(({ text }) => text !== '')
}

const ITEM = /^\s*(?:[-*•]|(?<number>\d+)[.)])\s+(?<content>.*)$/

export const parseMarkdown = (text: string): readonly Block[] =>
  text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .reduce<readonly Block[]>((blocks, line) => {
      const item = ITEM.exec(line)
      if (!item) {
        const content = parseInline(line.replace(/^#+\s+/, '').trim())
        return [...blocks, { type: 'paragraph', content }]
      }
      const ordered = item.groups?.number !== undefined
      const content = parseInline(item.groups?.content ?? '')
      const last = blocks.at(-1)
      return last?.type === 'list' && last.ordered === ordered
        ? [...blocks.slice(0, -1), { ...last, items: [...last.items, content] }]
        : [...blocks, { type: 'list', ordered, items: [content] }]
    }, [])
