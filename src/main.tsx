import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./fuentes.css";
import "./theme.css";
import { aplicarTema } from "./hooks/useTema";

aplicarTema();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
