import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button, cn } from '@autopilot/ui'

/** Bumps whenever the theme flips, so token readouts re-measure. */
export const ThemeContext = createContext<'dark' | 'light'>('dark')

export function Page({ title, lead, children }: { title: string; lead: ReactNode; children: ReactNode }) {
  return (
    <article className="mx-auto max-w-3xl px-8 pt-8 pb-24">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 max-w-2xl text-[15px] leading-6 text-muted-foreground">{lead}</p>
      <div className="mt-8 flex flex-col gap-10">{children}</div>
    </article>
  )
}

export function Section({ title, children, note }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {note && <p className="mt-0.5 max-w-2xl leading-5 text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  )
}

export function Code({ children, className }: { children: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className={cn('group relative overflow-hidden rounded-lg border', className)}>
      <pre className="overflow-x-auto bg-sidebar px-4 py-3 font-mono text-xs leading-5 select-text">{children.trim()}</pre>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Copy code"
        className="absolute top-2 right-2 hidden text-muted-foreground group-hover:inline-flex"
        onClick={() => {
          navigator.clipboard.writeText(children.trim())
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}

/** A live example framed on the app canvas, with its source underneath. */
export function Demo({ children, code, className }: { children: ReactNode; code?: string; className?: string }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className={cn('flex flex-wrap items-center gap-3 bg-background p-5', className)}>{children}</div>
      {code && <Code className="rounded-none border-0 border-t">{code}</Code>}
    </div>
  )
}

export function Props({ rows }: { rows: [name: string, type: string, def: string, description: string][] }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <table className="w-full table-fixed text-left">
        <colgroup>
          <col className="w-[22%]" />
          <col className="w-[30%]" />
          <col className="w-[18%]" />
          <col />
        </colgroup>
        <thead className="bg-sidebar text-2xs font-semibold text-muted-foreground">
          <tr>
            {['Name', 'Type', 'Default', 'Description'].map((h) => (
              <th key={h} className="px-3 py-1.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, type, def, description]) => (
            <tr key={name} className="border-t align-top">
              <td className="px-3 py-2 font-mono text-xs break-words">{name}</td>
              <td className="px-3 py-2 font-mono text-xs break-words text-muted-foreground">{type}</td>
              <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{def}</td>
              <td className="px-3 py-2 text-muted-foreground">{description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Reads a CSS custom property off <html> for the current theme. */
export function useToken(name: string) {
  const theme = useContext(ThemeContext)
  const [value, setValue] = useState('')
  useEffect(() => {
    setValue(getComputedStyle(document.documentElement).getPropertyValue(name).trim())
  }, [name, theme])
  return value
}

export function Mono({ children }: { children: ReactNode }) {
  return <code className="rounded-sm bg-muted px-1 py-px font-mono text-[12px]">{children}</code>
}
