import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

const safe = (href: string | undefined): string | null => {
  if (!href) return null
  try {
    const u = new URL(href)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

const components: Components = {
  // Links öffnen extern im Browser, nur http und https. Alles andere bleibt Text.
  a: ({ href, children }) => {
    const url = safe(href)
    return url ? (
      <a href={url} target="_blank" rel="noreferrer noopener" title={url}>
        {children}
      </a>
    ) : (
      <span>{children}</span>
    )
  },
  // Bilder aus fremden Quellen lädt die App nicht nach, der Alternativtext bleibt sichtbar.
  img: ({ alt }) => (alt ? <span className="md-img">{alt}</span> : null),
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => <pre className="md-pre">{children}</pre>
}

/** Ruhige Darstellung von Markdown aus Antworten, Skills und Artifacts. Rohes HTML wird verworfen. */
export const Markdown = memo(function Markdown({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
})

/** Kopf einer Skill-Datei (--- … ---) gehört nicht in die Leseansicht. */
export const stripFrontmatter = (s: string): string => s.replace(/^---\n[\s\S]*?\n---\n*/, '')
