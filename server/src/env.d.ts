// Prompts are imported as text; Vite inlines them when it bundles the Worker.
declare module '*.md?raw' {
  const text: string
  export default text
}
