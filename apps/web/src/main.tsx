import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

// React would write a caught error with its text to the console; the text can hold what the user
// entered. In production only its kind is written.
const quiet = { onCaughtError: (error: unknown) => console.error("Could not draw:", error instanceof Error ? error.name : "error") };

createRoot(root, import.meta.env.PROD ? quiet : {}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
