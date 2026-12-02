import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import './styles.css'
import './game-lobby.css'
import './game-practice.css'

createRoot(document.getElementById('root')!).render(<App />)
