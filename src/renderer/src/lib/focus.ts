/** Focus the grid's editor, which keeps the keyboard on the flow. */
export const focusGrid = (): void => {
  document.querySelector<HTMLElement>('[data-grid-editor]')?.focus()
}

/**
 * A dialog's `onCloseAutoFocus`: send focus back to the grid, or the start screen with no flow
 * open, rather than the element focused before the dialog opened, which may have unmounted (a
 * flow switch, a closed panel).
 */
export const returnFocusToGrid = (e: Event): void => {
  e.preventDefault()
  document.querySelector<HTMLElement>('[data-grid-editor], [data-start-screen]')?.focus()
}
