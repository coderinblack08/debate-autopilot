import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Root from './Root'
import { installBrowserApi } from './lib/browserApi'
import './index.css'

installBrowserApi()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>
)
