/** Panel and row classes shared by ContextMenu and DropdownMenu, so the two menus match. */
export const menuPanel =
  'z-50 min-w-[10rem] overflow-x-hidden overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg'
export const menuItem =
  "relative flex h-7 cursor-pointer items-center gap-2 rounded-sm px-2 outline-none select-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-7 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground"
