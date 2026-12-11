import React from "react"
import ReactDOM from "react-dom/client"
import { Provider } from "./components/ui/provider"
import { GameStudioApp } from "./GameStudioApp"
import { MapsAuthGate } from "./components/studio/MapsAuthGate"
import { isMapsMode } from "./studio/studioMode"

const app = isMapsMode() ? (
  <MapsAuthGate>
    <GameStudioApp />
  </MapsAuthGate>
) : (
  <GameStudioApp />
)

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Provider>{app}</Provider>
  </React.StrictMode>,
)
