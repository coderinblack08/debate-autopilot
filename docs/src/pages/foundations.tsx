import { Badge, Button, Kbd, SideDot, cn } from '@autopilot/ui'
import { Code, Mono, Page, Section, useToken } from '../kit'

export function Overview() {
  return (
    <Page
      title="Autopilot UI"
      lead="The shared components and tokens behind the flow app. Everything visual comes from the @autopilot/ui package in ui/, so the app and these docs render from the same source."
    >
      <Section title="Principles">
        <ul className="flex max-w-2xl flex-col gap-3 leading-5">
          <li>
            <b className="font-semibold">Compact type, roomy cells.</b>{' '}
            <span className="text-muted-foreground">
              Everything is 13px Source Sans 3. Flow cells get breathing room from padding instead of
              bigger text: 34px rows with 10px sides, since that's where you read and type all round.
            </span>
          </li>
          <li>
            <b className="font-semibold">Side color carries meaning.</b>{' '}
            <span className="text-muted-foreground">
              Blue is always aff and rose is always neg (<SideDot side="aff" className="inline-block" />{' '}
              <SideDot side="neg" className="inline-block" />). Don't use either for decoration, or a glance at the
              flow stops telling you who said what.
            </span>
          </li>
          <li>
            <b className="font-semibold">Dark and light are equals.</b>{' '}
            <span className="text-muted-foreground">
              Every token has both values. Dark is graphite: the canvas sits a step lighter than the recessed sidebar.
            </span>
          </li>
          <li>
            <b className="font-semibold">No motion.</b>{' '}
            <span className="text-muted-foreground">
              Menus, dialogs and the palette appear instantly, like a native spreadsheet. Don't add transitions.
            </span>
          </li>
          <li>
            <b className="font-semibold">Keyboard first.</b>{' '}
            <span className="text-muted-foreground">
              Anything with a shortcut shows it with <Kbd>⌘K</Kbd>-style hints, the way Linear and Raycast do.
            </span>
          </li>
        </ul>
      </Section>

      <Section title="Using it" note="Import the theme once, after Tailwind, then import components from the package.">
        <Code>{`
/* index.css */
@import "tailwindcss";
@import "@autopilot/ui/theme.css";
        `}</Code>
        <Code>{`
import { Button, Kbd, SideDot } from '@autopilot/ui'

<Button variant="outline" tone="aff"><Plus /> Aff</Button>
        `}</Code>
      </Section>

      <Section
        title="Adding a component"
        note="Put it in ui/src/components, export it from ui/src/index.ts, and give it a page here. Prefer composing tokens over one-off colors; if you need a new color, add a token to theme.css with both light and dark values."
      >
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href="#/color">Browse tokens</a>
          </Button>
          <Badge variant="outline">ui/src/theme.css</Badge>
        </div>
      </Section>
    </Page>
  )
}

function Swatch({ token, note }: { token: string; note?: string }) {
  const value = useToken(`--${token}`)
  return (
    <div className="flex items-center gap-3">
      <div className="size-9 shrink-0 rounded-md border" style={{ background: `var(--${token})` }} />
      <div className="min-w-0">
        <div className="font-mono text-xs">{token}</div>
        <div className="truncate font-mono text-2xs text-muted-foreground">{value}</div>
        {note && <div className="text-2xs text-muted-foreground">{note}</div>}
      </div>
    </div>
  )
}

const SWATCH_GROUPS: { title: string; note: string; tokens: [string, string?][] }[] = [
  {
    title: 'Surfaces',
    note: 'Background is the canvas; sidebar is recessed behind it; popover and card float above it.',
    tokens: [
      ['background', 'canvas, grid'],
      ['sidebar', 'sidebar, grid headers'],
      ['popover', 'menus, palette, dialogs'],
      ['card'],
      ['accent', 'hover, active row'],
      ['muted'],
      ['secondary']
    ]
  },
  {
    title: 'Text',
    note: 'Two levels are enough: foreground for content, muted-foreground for hints, labels and row numbers.',
    tokens: [['foreground'], ['muted-foreground'], ['primary', 'inverted button fill'], ['primary-foreground']]
  },
  {
    title: 'Lines',
    note: 'Borders are faint; the active cell uses foreground instead so it is the brightest line on screen.',
    tokens: [['border'], ['input', 'control borders'], ['ring', 'focus rings'], ['overlay', 'behind dialogs']]
  },
  {
    title: 'Sides',
    note: 'Text color plus two surface steps per side: surface for headers and badges, strong for selected headers.',
    tokens: [
      ['aff'],
      ['aff-surface'],
      ['aff-surface-strong'],
      ['neg'],
      ['neg-surface'],
      ['neg-surface-strong']
    ]
  },
  {
    title: 'Status',
    note: 'Red only for destructive actions. Blue notice for something the app is offering, like an update; it is a stronger blue than aff, which always means a side.',
    tokens: [
      ['destructive'],
      ['notice', 'text'],
      ['notice-surface', 'button fill'],
      ['notice-surface-strong', 'button hover']
    ]
  }
]

export function Color() {
  return (
    <Page
      title="Color"
      lead="Graphite neutrals with low-chroma blue and rose for the two sides. Values below are read live from the current theme; flip it with the toggle in the top right."
    >
      {SWATCH_GROUPS.map((g) => (
        <Section key={g.title} title={g.title} note={g.note}>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border bg-background p-5 sm:grid-cols-3">
            {g.tokens.map(([t, note]) => (
              <Swatch key={t} token={t} note={note} />
            ))}
          </div>
        </Section>
      ))}
      <Section title="In Tailwind" note="Every token is a Tailwind color: bg-aff-surface, text-muted-foreground, border-input, and so on.">
        <Code>{`<span className="bg-neg-surface text-neg">NEG</span>`}</Code>
      </Section>
    </Page>
  )
}

const TYPE_SCALE: [cls: string, size: string, use: string][] = [
  ['text-2xl', '24px', 'Docs page titles only'],
  ['text-[15px]', '15px', 'Dialog titles, section headings'],
  ['text-ui', '13px / 18px', 'Default for all chrome: sidebar, menus, buttons'],
  ['text-cell', '13px / 18px', 'Flow cells and the cell editor'],
  ['text-xs', '12px', 'Extra-small buttons'],
  ['text-2xs', '11px / 16px', 'Row numbers, speech headers, key hints, group labels']
]

export function Typography() {
  return (
    <Page
      title="Typography"
      lead="Source Sans 3 everywhere. It's narrow, so more of an argument fits on one line of a cell before it wraps."
    >
      <Section title="Scale">
        <div className="divide-y rounded-lg border bg-background">
          {TYPE_SCALE.map(([cls, size, use]) => (
            <div key={cls} className="flex items-baseline gap-4 px-5 py-3">
              <span className={cn(cls, 'w-64 shrink-0 truncate')}>Heg decline inevitable</span>
              <span className="w-24 shrink-0 font-mono text-2xs">{cls}</span>
              <span className="w-24 shrink-0 font-mono text-2xs text-muted-foreground">{size}</span>
              <span className="text-muted-foreground">{use}</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Weights" note="Regular for content, medium for buttons, semibold for titles and active labels, bold only for speech headers and side badges.">
        <div className="flex flex-wrap gap-6 rounded-lg border bg-background p-5 text-[15px]">
          <span className="font-normal">Regular 400</span>
          <span className="font-medium">Medium 500</span>
          <span className="font-semibold">Semibold 600</span>
          <span className="font-bold">Bold 700</span>
        </div>
      </Section>
      <Section title="Families">
        <div className="flex flex-col gap-2 rounded-lg border bg-background p-5">
          <div className="text-[15px]">font-sans · Source Sans 3 Variable</div>
          <div className="font-mono text-[13px]">font-mono · SF Mono / system monospace</div>
        </div>
      </Section>
    </Page>
  )
}

const DENSITY: [token: string, px: number, use: string][] = [
  ['--titlebar', 40, 'Titlebar and sidebar header; clears the macOS traffic lights'],
  ['--traffic-lights', 92, 'Left inset that keeps titlebar content clear of the traffic lights'],
  ['--grid-row', 34, 'Minimum flow row height; rows grow as cells wrap'],
  ['--grid-header', 28, 'Speech header row'],
  ['--grid-col', 220, 'Default speech column width; fixed like a spreadsheet, user-resizable'],
  ['--grid-line', 18, 'Line height of cell text'],
  ['--grid-cell-px', 10, 'Cell padding, left and right'],
  ['--grid-cell-pt', 8, 'Cell padding, top (bottom is --grid-cell-pb, 7px)'],
  ['--tab-row', 36, 'Row of flow tabs under the titlebar'],
  ['--sidebar-width', 224, 'Flow list in sidebar layout']
]

const CONTROLS: [size: string, px: number][] = [
  ['xs', 24],
  ['sm', 28],
  ['default', 32],
  ['lg', 36]
]

export function Layout() {
  return (
    <Page
      title="Layout & density"
      lead="Sizes that are shared between components live as CSS variables in theme.css, so changing density is a one-file edit."
    >
      <Section title="Density tokens" note="Use them through Tailwind's variable shorthand, like h-(--titlebar).">
        <div className="divide-y rounded-lg border bg-background">
          {DENSITY.map(([token, px, use]) => (
            <div key={token} className="flex items-center gap-4 px-5 py-3">
              <span className="w-32 shrink-0 font-mono text-xs">{token}</span>
              <span className="w-12 shrink-0 font-mono text-2xs text-muted-foreground">{px}px</span>
              <div className="h-2 shrink-0 rounded-full bg-aff/60" style={{ width: Math.min(px, 224) / 1.4 }} />
              <span className="text-muted-foreground">{use}</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Control heights" note="Buttons and inputs share four heights. Default is 32px; the sidebar and menus use 28px rows.">
        <div className="flex items-end gap-3 rounded-lg border bg-background p-5">
          {CONTROLS.map(([size, px]) => (
            <div key={size} className="flex flex-col items-center gap-2">
              <Button variant="outline" size={size as 'xs'}>
                {size}
              </Button>
              <span className="font-mono text-2xs text-muted-foreground">{px}px</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Radius" note={<>Base radius is 10px (<Mono>--radius</Mono>); the scale steps down for smaller elements so nested corners stay concentric.</>}>
        <div className="flex flex-wrap gap-6 rounded-lg border bg-background p-5">
          {[
            ['rounded-sm', '6px', 'kbd, badges, menu items'],
            ['rounded-md', '8px', 'buttons, inputs, sidebar rows'],
            ['rounded-lg', '10px', 'menus, cards'],
            ['rounded-xl', '14px', 'dialogs, palette']
          ].map(([cls, px, use]) => (
            <div key={cls} className="flex flex-col gap-2">
              <div className={cn(cls, 'size-16 border bg-muted')} />
              <div className="font-mono text-2xs">
                {cls} · {px}
              </div>
              <div className="w-28 text-2xs text-muted-foreground">{use}</div>
            </div>
          ))}
        </div>
      </Section>
    </Page>
  )
}
