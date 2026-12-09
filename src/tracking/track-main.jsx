import React from 'react'
import ReactDOM from 'react-dom/client'
import TrackingPedido from './TrackingPedido'
import RifaEnlace from './RifaEnlace'
import './tracking.css'

// 9-dic-2026: /track?rifa=<token> → enlace para llenar cupones de la rifa sin pedido web
const rifaToken = new URLSearchParams(location.search).get('rifa')

ReactDOM.createRoot(document.getElementById('track-root')).render(
  <React.StrictMode>
    {rifaToken ? <RifaEnlace token={rifaToken} /> : <TrackingPedido />}
  </React.StrictMode>
)
