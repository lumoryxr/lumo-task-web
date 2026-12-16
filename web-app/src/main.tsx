import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "@/App";
import { captureAttribution } from "@/utils/attribution";
import { purgeRetiredStorage } from "@/lib/retiredStorage";
import { registerServiceWorker } from "@/lib/registerServiceWorker";
import { signOutIfIdle } from "@/lib/idleSession";
import "@/index.css";

// Record which channel this visitor arrived from (share-card QR, a post, …)
// before the app mounts, so the tag is captured even if the first render
// redirects. Runs ahead of the router: with HashRouter the tag sits in
// `location.search`, ahead of the `#/route`, and is stripped once stored.
captureAttribution();

// Clear data left by removed features (e.g. the imported calendar).
purgeRetiredStorage();

// Offline support on the web (never in the desktop app).
registerServiceWorker();

// Unused for over a day: end the session before anything renders or loads,
// so the app opens on the login page (which explains why).
signOutIfIdle();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>
);
