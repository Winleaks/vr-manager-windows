import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'

export function StartupConfirmation() {
  React.useEffect(() => { void window.desktopApi.system.rendererReady(); }, []);
  return null;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <StartupConfirmation />
  </React.StrictMode>,
)
