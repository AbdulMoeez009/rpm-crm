# RPM CRM / RPM NEXUS

RPM CRM's screens and workflows have been migrated to the React/Next.js app in `web/`. The legacy implementation remains in place as a fallback.

## Next.js app

From `web/`, run `npm install` once and then `npm run dev`. The app uses the Firebase web SDK for Authentication and Firestore. Local public Firebase client settings live in the ignored `.env.local`; use `.env.local.example` as the variable reference.

The Next.js app includes approval-aware authentication and counterparts for all legacy workspace screens: dashboard, leads, pipeline, follow-ups, revenue, clients, Company Brain, Intelligence Radar, investigation reports, external research, tasks, Human Action Desk, team administration, and settings. It also includes workspace search, notifications, a command palette, CSV lead import/export, client onboarding and reports, and file storage.

Investigation requests enter Node.js Next API routes in `web/app/api/`; those routes forward the Firebase ID token to approved-user Cloud Functions. Provider keys remain server-side.

## Production deployment status

The current `firebase.json` still publishes the repository root as static Firebase Hosting, so `firebase deploy --only hosting` continues to serve the legacy fallback; it does not deploy the Next.js application. The Next.js app uses server-side API routes and must be deployed to a Next.js-capable host (Firebase App Hosting is the documented Firebase option) before it can replace the production site. The production hosting target has not been switched.

## Legacy preview

The original static app remains available from the repository root with `python -m http.server 8000 --bind 127.0.0.1` as a fallback.

## Local preview

Open `http://127.0.0.1:8000/` for the legacy preview.

## Investigation workflows

The app includes Company Brain, the Intelligence Radar and review queue, investigation reports, external research requests, and the Human Action Desk. Browser-side CRM modules remain in `js/`.

External business discovery uses Gemini Google Search Grounding, while PageSpeed Insights supplies measured website/SEO scores and Gemini prepares the human-readable brief. Optional Google Places enrichment and deployment instructions are in [functions/README.md](functions/README.md). Provider credentials must be stored as Firebase secrets, never in frontend files.