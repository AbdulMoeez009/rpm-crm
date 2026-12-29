# RPM CRM Cloud Functions

These callable functions keep provider credentials server-side and require an authenticated, approved RPM CRM user.

## Providers

- Gemini Google Search Grounding discovers businesses and retains cited source URLs for saved external research requests.
- Google Places API (New) optionally enriches a business profile during website audits.
- Google PageSpeed Insights measures mobile performance, technical SEO, and accessibility for public websites.
- Gemini prepares a concise summary, account brief, and meeting plan from the supplied CRM context and measured data. It does not create unsupported ranking claims or evidence.

The report findings are generated from PageSpeed measurements. Search ranking position is not measured by this workflow.

## Configure

1. Use the existing Firebase project `rpm-crm-ed0ea` and enable Cloud Functions, PageSpeed Insights API, and the Gemini API in Google Cloud. Enable Places API (New) only if optional business-profile enrichment is wanted.
2. Install Firebase CLI and authenticate locally.
3. Set each key using the Firebase CLI. The CLI will prompt for the value; enter secrets directly in the terminal, never in source files or chat:

   - `firebase functions:secrets:set PAGESPEED_API_KEY`
   - `firebase functions:secrets:set GEMINI_API_KEY`
   - Optional: `firebase functions:secrets:set GOOGLE_PLACES_API_KEY`

4. Install and deploy:

   - `npm --prefix functions install`
   - `firebase deploy --only functions --project rpm-crm-ed0ea`

Next.js API routes in `web/app/api/` accept Firebase ID-token-authenticated requests and forward them to callable functions in `us-central1`. The callable layer verifies approved status and ownership. Configure provider keys with API restrictions and billing limits before production use.

## Firestore access

The callable functions validate Firebase authentication, approved status, and client/request ownership before doing provider work. They write generated reports using the Admin SDK. The browser still reads reports and external research records directly, so the deployed Firestore rules must explicitly authorize the intended reads and request creation/updates. No Firestore rules are included or deployed by this Functions-only scaffold because the existing CRM rules are not present in this repository; deploying replacement rules without reviewing them could lock out existing CRM data.

## Local verification

Run `npm --prefix functions run check` to syntax-check the Functions entry point. Provider calls cannot be exercised until the secrets are configured and the functions are deployed or run in an authenticated Firebase emulator.
