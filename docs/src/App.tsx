import { useEffect, useLayoutEffect, useState, type ComponentType } from 'react'
import { Moon, Sun } from 'lucide-react'
import {
  Button,
  Kbd,
  Sidebar,
  SidebarContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarItem,
  Titlebar,
  TitlebarTitle
} from '@autopilot/ui'
import { ThemeContext } from './kit'
import { Color, Layout, Overview, Typography } from './pages/foundations'
import {
  BadgePage,
  ButtonPage,
  CommandPage,
  ContextMenuPage,
  DialogPage,
  DropdownMenuPage,
  FieldPage,
  FloatingNotePage,
  InlineEditPage,
  InputPage,
  KbdPage,
  SpinnerPage,
  SidebarPage,
  SortablePage,
  StatusbarPage,
  TabStripPage,
  TextareaPage,
  TitlebarPage,
  ToastPage
} from './pages/components'
import { GridPage } from './pages/grid'

const NAV: { group: string; pages: { id: string; title: string; Component: ComponentType }[] }[] = [
  {
    group: 'Foundations',
    pages: [
      { id: 'overview', title: 'Overview', Component: Overview },
      { id: 'color', title: 'Color', Component: Color },
      { id: 'typography', title: 'Typography', Component: Typography },
      { id: 'layout', title: 'Layout & density', Component: Layout }
    ]
  },
  {
    group: 'Components',
    pages: [
      { id: 'button', title: 'Button', Component: ButtonPage },
      { id: 'input', title: 'Input', Component: InputPage },
      { id: 'textarea', title: 'Textarea', Component: TextareaPage },
      { id: 'inline-edit', title: 'Inline edit', Component: InlineEditPage },
      { id: 'field', title: 'Field & segmented control', Component: FieldPage },
      { id: 'kbd', title: 'Kbd', Component: KbdPage },
      { id: 'spinner', title: 'Spinner', Component: SpinnerPage },
      { id: 'badge', title: 'Badge & side markers', Component: BadgePage },
      { id: 'sidebar', title: 'Sidebar', Component: SidebarPage },
      { id: 'tab-strip', title: 'Tab strip', Component: TabStripPage },
      { id: 'sortable', title: 'Sortable', Component: SortablePage },
      { id: 'titlebar', title: 'Titlebar', Component: TitlebarPage },
      { id: 'statusbar', title: 'Statusbar & zoom', Component: StatusbarPage },
      { id: 'context-menu', title: 'Context menu', Component: ContextMenuPage },
      { id: 'dropdown-menu', title: 'Dropdown menu', Component: DropdownMenuPage },
      { id: 'command', title: 'Command palette', Component: CommandPage },
      { id: 'dialog', title: 'Dialog', Component: DialogPage },
      { id: 'toast', title: 'Toast', Component: ToastPage },
      { id: 'floating-note', title: 'Floating note', Component: FloatingNotePage }
    ]
  },
  { group: 'Patterns', pages: [{ id: 'grid', title: 'Flow grid', Component: GridPage }] }
]
const PAGES = NAV.flatMap((g) => g.pages)

const pageFromHash = () => PAGES.find((p) => `#/${p.id}` === location.hash) ?? PAGES[0]

function loadTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem('autopilot-ui-docs:theme') === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export function App() {
  const [page, setPage] = useState(pageFromHash)
  const [theme, setTheme] = useState(loadTheme)

  useEffect(() => {
    const onHash = () => {
      setPage(pageFromHash())
      document.getElementById('main')?.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Layout effect so the class flips before token readouts measure in their (passive) effects.
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    try {
      localStorage.setItem('autopilot-ui-docs:theme', theme)
    } catch {
      // per-browser convenience only
    }
  }, [theme])

  // Same feel as the app: ⌘J flips the theme, ⌘↑/⌘↓ walk the pages.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return
      const i = PAGES.indexOf(pageFromHash())
      if (e.key === 'j') {
        e.preventDefault()
        setTheme((t) => (t === 'dark' ? 'light' : 'dark'))
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const next = PAGES[(i + (e.key === 'ArrowDown' ? 1 : PAGES.length - 1)) % PAGES.length]
        location.hash = `#/${next.id}`
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const { Component } = page

  return (
    <ThemeContext.Provider value={theme}>
      <div className="flex h-full">
        <Sidebar>
          <SidebarHeader className="gap-2 font-semibold">
            Autopilot UI
            <span className="font-normal text-muted-foreground">0.1</span>
          </SidebarHeader>
          <SidebarContent className="pb-4">
            {NAV.map((g) => (
              <div key={g.group} className="flex flex-col gap-px">
                <SidebarGroupLabel>{g.group}</SidebarGroupLabel>
                {g.pages.map((p) => (
                  <SidebarItem key={p.id} active={p.id === page.id} onClick={() => (location.hash = `#/${p.id}`)}>
                    {p.title}
                  </SidebarItem>
                ))}
              </div>
            ))}
          </SidebarContent>
          <div className="flex items-center gap-1 p-3 text-2xs text-muted-foreground">
            <Kbd>⌘↑</Kbd>
            <Kbd>⌘↓</Kbd> pages · <Kbd>⌘J</Kbd> theme
          </div>
        </Sidebar>
        <div className="flex min-w-0 flex-1 flex-col">
          <Titlebar>
            <TitlebarTitle>{page.title}</TitlebarTitle>
            <Button
              variant="ghost"
              size="icon-sm"
              className="ml-auto"
              aria-label="Toggle theme"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
            </Button>
          </Titlebar>
          <main id="main" className="min-h-0 flex-1 overflow-y-auto">
            <Component />
          </main>
        </div>
      </div>
    </ThemeContext.Provider>
  )
}
