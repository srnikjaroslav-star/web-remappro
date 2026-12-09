import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { installMenuWheelScroll } from "./lib/menuWheel";
import "./index.css";

installMenuWheelScroll();

createRoot(document.getElementById("root")!).render(<App />);
