import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import TerritoryTeacherApp from "./territory/TerritoryTeacherApp";

const params = new URLSearchParams(window.location.search);
const isClassic = params.get("mode") === "classic" || window.location.pathname.includes("/classic");

if (isClassic) {
  void Promise.all([import("./styles.css"), import("./theme.css")]);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>{isClassic ? <App /> : <TerritoryTeacherApp />}</StrictMode>
);
