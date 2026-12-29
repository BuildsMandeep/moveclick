import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Hud } from './overlay/Hud'
import './styles/app.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Hud />
  </StrictMode>
)
