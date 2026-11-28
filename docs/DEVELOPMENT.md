# SafeNest developer guide

Follow [Run locally](../README.md#run-locally) to install dependencies, register a Firebase Web app, and configure `.env.local`. Keep the same loopback hostname, port, and Chrome profile throughout a manual test run.

## Local pages

| Path | What it exercises |
| --- | --- |
| `/check.html` | Room check, human review, and the optional cloud plan and Family Board flow |
| `/local.html` | SDK preparation, a synthetic image probe, and one local JPEG or PNG check |
| `/cloud.html` | Preview and confirmation of one cloud request using room and item categories |

Photo review state lives in the current tab. Keep it open when testing an offline photo check and wait until model preparation completes before disconnecting. The [P0 validation record](P0验证记录.md) covers the offline evidence and its limits.

## Configure App Check and cloud planning

Keep `VITE_P0_CLOUD_ENABLED=false` until you have enabled Firebase AI Logic with the Gemini Developer API in your own project and reviewed service eligibility, billing, and quota. For live cloud planning on loopback, set `VITE_P0_CLOUD_ENABLED=true` in `.env.local` and register a development App Check token. Keep Gemini API secrets, service account credentials, and App Check debug tokens out of `VITE_` configuration and source control.

The debug provider runs only on the private Vite development server on `localhost` or `127.0.0.1`. You can generate a debug token yourself through **Security → App Check → Apps → Manage debug tokens** and save it once in ignored `.env.development.local`:

```dotenv
SAFENEST_APPCHECK_DEBUG_TOKEN=your-console-generated-debug-token
```

Vite reads this variable only on the loopback dev server. Restart the server and reload the page after editing it. If you leave the variable unset, Firebase generates a token in the current browser that you can register once. Use a fresh browser profile when verifying a replacement token because an already issued credential can remain cached until expiry.

The **Check App Check token** probe reports check time and expiry or a safe error code. It can reuse a cached credential and automatic refresh is disabled. Run the [server enforcement checks](#verify-local-changes) to test how the backend handles missing and invalid credentials.

Hosted builds use reCAPTCHA Enterprise on a separate Firebase Hosting origin. The plan and board request a short-lived App Check credential from that origin. Photo checks initialize the on-device model directly. [Deployment setup](#deploy-with-github-actions).

## Try Family Board locally

Use Node 24.12.0 and Java 21 or newer. From the repository root, start the Auth and Firestore emulators:

```sh
npm run emulators:start
```

In a second terminal, start the development server:

```sh
VITE_P3_EMULATOR=true npm run dev
```

Use the same loopback origin throughout. With a plan ready in `/check.html`, select **Preview what would be shared** and **Publish to Family Board**. After confirmation, select **Open Family Board** in the preview’s action area. On the board, select **Invite family** and **Copy invite link**. Open the invite in a separate browser profile to join and claim a task. Keep the stable board link and use the original profile to manage access. Clearing the original profile's site data can lose the creator's anonymous identity.

The Family Board connects to `demo-safenest` on loopback and the emulators clear their data when stopped. The manual flow still needs a cloud plan. `npm run test:board` substitutes model responses and exercises actual localhost Auth and Firestore requests with the emulators. [Family Board design](开发设计.md#p3-家属协同).

## Verify local changes

Run from the repository root after `nvm use`:

```sh
npm test
npm run typecheck
npm run test:browser
npm run test:hosted
npm run test:sdk
npm run build
```

Browser tests use the locally installed Google Chrome. They execute the real Firebase SDK with controlled model and service responses. `test:hosted` builds into `output/hosted-test-dist` and serves the app and verifier on distinct loopback origins. It checks browser isolation, the confirmed cloud payload, App Check on hosted Auth and Firestore requests, and the behavior when verification fails. Real Nano, free-tier and server enforcement require separate validation. `test:sdk` downloads two versioned official gstatic SDK files into memory, verifies their hashes, then intercepts every evaluated SDK network fetch.

Stop any running emulators before running the P3 gates. Each command starts its own local demo services:

```sh
npm run test:rules
npm run test:board
```

`test:rules` exercises published data, authorization, retry and cleanup against the Firestore emulator. `test:board` exercises publication and collaboration in separate Chrome contexts. A real phone and a real Spark project remain separate acceptance checks.

After manual cloud setup and enabling the local cloud gate, keep `npm run dev` running and execute:

```sh
npm run verify:enforcement
```

This sends two non-sensitive Firebase SDK probes in separate clean browser contexts: missing App Check and a deliberately invalid token. Each negative check requires one actual model HTTP response, the expected token state, HTTP 401/403 and an explicit token-rejection error. A request to enable enforcement, a deactivated project, an unknown error, client failure or blocked network remains unverified. The conservative classifier may need a reviewed update for other server errors. Baseline enforcement also requires console confirmation and a normal valid-token positive request. Sanitized results go to ignored `output/p0-enforcement.json`. This command makes real service requests once enabled. On 2026-11-16 both cases received explicit App Check HTTP 401 rejections on the owner's Spark project; console baseline and a valid-token `in_cloud` positive request also passed.

`npm run build` checks types and writes the static Hosting files to ignored `dist/`. The hosted entry point is `/check.html`. The P0 probe routes are served by the local development server.

## Deploy with GitHub Actions

[SafeNest CI/CD](../.github/workflows/safenest.yml) verifies pull requests and pushes to `main` and `codex/p4-hosting-ci`. To deploy preview branch pushes after verification, sync the branch with the workflow on `main` and set the repository variable `FIREBASE_PREVIEW_BRANCH_DEPLOY` to `true`. The preview job checks that the target is a secondary Hosting site in the selected Firebase project. Manual deployment from `main` is a separate workflow trigger.

1. In the target Spark project, provision the default Hosting site, a separate preview Hosting site and a Firestore database. Enable anonymous Authentication, verify Firebase AI Logic eligibility and quota, and apply the checked-in Firestore rules before testing. Each Hosting site provides two included domains. The product uses `SITE_ID.web.app` and the verifier uses `SITE_ID.firebaseapp.com`. Register the Firebase Web app with a score-based reCAPTCHA Enterprise key and allow each verifier hostname on that key. Verify App Check on the preview and enforce it for Firebase AI Logic and Cloud Firestore before public release. [Hosting sites](https://firebase.google.com/docs/hosting/multisites) · [App Check setup](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) · [App Check enforcement](https://firebase.google.com/docs/app-check/enable-enforcement)
2. Add `FIREBASE_WEB_API_KEY` as an Actions repository secret so GitHub masks it in deployment logs. Define Actions repository variables `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_APP_ID`, and `RECAPTCHA_ENTERPRISE_SITE_KEY` for that app. Set `FIREBASE_HOSTING_SITE_ID` and `FIREBASE_PREVIEW_SITE_ID` to the two distinct Hosting site IDs shown in Firebase. The workflow derives the app and verifier origins from the selected site ID.
3. Set the Actions variables `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_DEPLOY_SERVICE_ACCOUNT` for keyless authentication. For branch preview deployment, restrict the provider to the numeric repository and owner IDs, `refs/heads/codex/p4-hosting-ci`, the `push` event, and this workflow's exact `workflow_ref`. Grant the federated identity Workload Identity User on the preview deployer service account. Configure separate trust for future deployments from `main`. [Google Cloud federation setup](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)
4. Grant the deployer Firebase Hosting Admin and API Keys Viewer. Live rules deployment also needs Firebase Rules Admin, Service Usage Consumer and `datastore.databases.getMetadata` on the target project. [Hosting IAM roles](https://firebase.google.com/docs/projects/iam/roles-predefined-product#firebase-hosting-roles)
5. In **Actions → SafeNest CI/CD → Run workflow**, choose `preview` to deploy to the separate Hosting site, or choose `live` to deploy Firestore rules and the public product site. Both sites have stable public URLs and use the configured Firebase backend. Use public sample photos and synthetic tasks for acceptance. The hosted desktop needs compatible Chrome for local photo review. Invited family members can use the Board without the on-device model.

The Spark preview was validated on November 19, 2026 with real desktop Chrome and a phone, from local photo review through synchronized Board tasks. The preview was first deployed through the Firebase CLI and subsequently redeployed through GitHub Actions using short-lived OIDC credentials. [Hosted preview record](开发设计.md#托管预览实测) · [Verified GitHub Actions run](https://github.com/hufaei/safenest/actions/runs/44502900696)
