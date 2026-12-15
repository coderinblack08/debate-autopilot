/** Pick a real file from disk in the browser preview, or null if the picker is cancelled. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    // Attached (hidden) while it's open, so browsers and test drivers treat it as the page's own picker.
    const input = Object.assign(document.createElement('input'), { type: 'file', accept, hidden: true })
    const done = (file: File | null) => {
      input.remove()
      resolve(file)
    }
    input.onchange = () => done(input.files?.[0] ?? null)
    input.oncancel = () => done(null)
    document.body.append(input)
    input.click()
  })
}
