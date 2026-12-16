/** Focus the grid's editor, which keeps the keyboard on the flow. */
export const focusGrid = (): void => {
  document.querySelector<HTMLElement>('[data-grid-editor]')?.focus()
}

/**
 * A dialog's `onCloseAutoFocus`: send focus back to the grid rather than the element focused
 * before the dialog opened, which may have unmounted (a flow switch, a closed panel). With no
 * flow open there's no grid, so that element gets it.
 */
export const returnFocusToGrid = (e: Event): void => {
  if (!document.querySelector('[data-grid-editor]')) return
  e.preventDefault()
  focusGrid()
}
