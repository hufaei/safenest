# SafeNest

SafeNest helps families support older adults and people with limited mobility at home. Check a room photo, decide what needs a closer look, and share a short action plan with the people who can help.

[Try SafeNest](https://safenest-hybrid-62eff.web.app/check.html)

## Try the walkthrough

1. Open SafeNest in a supported desktop Chrome browser. Choose **Try an example** and select the bathroom or hallway photo. First-use model setup can take time.
2. Select **Check this photo**, then review the suggestions. Use **Keep**, **Not relevant**, or **Check later**, or add something the model missed. Confirm findings in person before acting.
3. Open **View my summary** and choose **Review cloud input**. The plan request uses room types, item categories, and temporary item references after you confirm. Photos stay on your device.
4. Preview the tasks you want to share and publish them to **Family Board**. Create an invite and open it in Chrome on another device to join, claim a task, and mark it done.

Firebase AI Logic runs the photo check on-device in Chrome and generates the improvement plan in the cloud after confirmation. Family Board uses Firebase Authentication and Firestore to synchronize the tasks you publish. Joining a board on a phone does not require the on-device photo model.

See the [product design](docs/项目设计.md) and [development design](docs/开发设计.md) for the full workflow. The [P0 validation record](docs/P0验证记录.md) covers hybrid inference and App Check, and the [P1 validation record](docs/P1验证记录.md) covers local model failures, recovery, and sample limitations.

## Run locally

Use Node **24.12.0** (pinned in `.nvmrc`); the installed Firebase AI package requires Node 24.12.0 or newer. With nvm installed:

```sh
cd safenest
nvm install
nvm use
npm ci
```

From this repository root, copy `.env.example` to `.env.local` if the latter does not already exist. Fill in the three Firebase Web configuration fields from your own project's registered Web app. Keep `VITE_P0_CLOUD_ENABLED=false` until the project, eligibility, no-billing status, free-tier verification and model quota have been reviewed. Do not put Gemini secrets, service accounts or App Check debug tokens in any `VITE_` variable.

```sh
npm run dev
```

Open [the room check on localhost](http://127.0.0.1:5173/check.html). Use the same origin and Chrome profile throughout manual testing. This workflow uses no Firebase/gcloud CLI identity or default project.

- `/check.html`: start a room check, wait for local preparation, add a photo or example, then review with **Keep / Not relevant / Check later**. Add a missed item, check another room or select **View my summary**. With the cloud gate enabled, select up to six kept items when needed, choose **Review cloud input**, then **Confirm and generate plan**. Use **Cancel plan request** to leave generation and keep the room review. Work lives in this tab and may be lost on reload or leaving. Photo input stays locked until the synthetic image probe passes.
- `/local.html`: the preserved P0 probe: user-triggered SDK preparation, a synthetic image probe, then authorized JPEG/PNG input. Every inference uses Firebase AI Logic `ONLY_ON_DEVICE`; the document's CSP blocks cloud model connections.
- `/cloud.html`: manually confirmed generic enum input, exact dynamic payload preview and one explicit `ONLY_IN_CLOUD` plan request. There is no photo input or automatic model retry.

The debug provider runs only on the private Vite development server on `localhost` or `127.0.0.1`. You can generate a debug token yourself through **Security → App Check → Apps → Manage debug tokens** and save it once in ignored `.env.development.local`:

```dotenv
SAFENEST_APPCHECK_DEBUG_TOKEN=your-console-generated-debug-token
```

This is a non-`VITE_` variable. Vite supplies it only to private development code; build and preview receive an empty value. Restart the dev server and reload the page after editing it. Later starts read the saved value automatically, with no repeated entry. Do not send the token in chat or screenshots. Without this setting, Firebase generates and stores a token in the current browser; that alternative only needs to be registered once. Existing issued App Check tokens may remain cached until expiry when the debug setting changes: a cached success cannot prove the new secret is registered. Verify a changed secret in a fresh browser context or after the previous token expires; clearing site data also removes local browser state, so do not do that during a photo run.

**Check App Check token** displays only the check time and token expiry, or a safe error code/HTTP status; a successful check may reuse a cached token. Auto refresh is deliberately disabled for this controlled P0 run. Both lab documents allow the SDK's exact App Check exchange origin, `content-firebaseappcheck.googleapis.com`; the local page continues to block cloud model origins.

The cloud plan uses the private development token on localhost. A hosted build loads reCAPTCHA Enterprise in a separate Firebase Hosting origin. The plan and Board documents request a short-lived App Check credential from that origin. Photo checks initialize the on-device model directly. See [Deploy with GitHub Actions](#deploy-with-github-actions).

The page must remain loaded for offline trials. Preparation, page reload, offline cold start and cloud planning are outside the offline promise. A token check alone does not prove server enforcement. The [P0 record](docs/P0验证记录.md) documents the completed server checks and the author's accepted exception for fresh offline evidence.

## Try Family Board locally

Use Node 24.12.0 and Java 21 or newer. From the repository root, start the Auth and Firestore emulators:

```sh
npm run emulators:start
```

In a second terminal, start the private preview:

```sh
VITE_P3_EMULATOR=true npm run dev
```

Use the same loopback origin throughout. With a plan ready in `/check.html`, select **Preview what would be shared** and **Publish to Family Board**. After confirmation, select **Open Family Board** in the preview’s action area. On the board, select **Invite family** and **Copy invite link**. Open the invite in a separate browser profile to join and claim a task. Keep the stable board link and use the original profile to manage access. Clearing the original profile's site data can lose the creator's anonymous identity.

The Family Board connects to `demo-safenest` on loopback. The emulators clear their test data when stopped. The P2 model setup above still governs manual plan generation. The automated Family Board test substitutes model responses and exercises actual localhost Auth and Firestore requests. Use that test to run the full workflow without a real Firebase project. See the [P3 design](docs/开发设计.md#p3-家属协同).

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

[SafeNest CI/CD](.github/workflows/safenest.yml) verifies pull requests and pushes to `main` and `codex/p4-hosting-ci`. Set the repository variable `FIREBASE_PREVIEW_BRANCH_DEPLOY` to `true` to deploy pushes on `codex/p4-hosting-ci` to the preview after verification. The preview job checks that the target is a secondary Hosting site in the selected Firebase project. Manual deployment from `main` is a separate workflow trigger.

1. In the target Spark project, provision the default Hosting site, a separate preview Hosting site and a Firestore database. Enable anonymous Authentication, verify Firebase AI Logic eligibility and quota, and apply the checked-in Firestore rules before testing. Each Hosting site provides two included domains. The product uses `SITE_ID.web.app` and the verifier uses `SITE_ID.firebaseapp.com`. Register the Firebase Web app with a score-based reCAPTCHA Enterprise key and allow each verifier hostname on that key. Verify App Check on the preview and enforce it for Firebase AI Logic and Cloud Firestore before public release. [Hosting sites](https://firebase.google.com/docs/hosting/multisites) · [App Check setup](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) · [App Check enforcement](https://firebase.google.com/docs/app-check/enable-enforcement)
2. Add `FIREBASE_WEB_API_KEY` as an Actions repository secret so GitHub masks it in deployment logs. Define Actions repository variables `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_APP_ID`, and `RECAPTCHA_ENTERPRISE_SITE_KEY` for that app. Set `FIREBASE_HOSTING_SITE_ID` and `FIREBASE_PREVIEW_SITE_ID` to the two distinct Hosting site IDs shown in Firebase. The workflow derives the app and verifier origins from the selected site ID.
3. Set the Actions variables `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_DEPLOY_SERVICE_ACCOUNT` for keyless authentication. For branch preview deployment, restrict the provider to the numeric repository and owner IDs, `refs/heads/codex/p4-hosting-ci`, the `push` event, and this workflow's exact `workflow_ref`. Grant the federated identity Workload Identity User on the preview deployer service account. Configure separate trust for future deployments from `main`. [Google Cloud federation setup](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)
4. Grant the deployer Firebase Hosting Admin and API Keys Viewer. Live rules deployment also needs Firebase Rules Admin, Service Usage Consumer and `datastore.databases.getMetadata` on the target project. [Hosting IAM roles](https://firebase.google.com/docs/projects/iam/roles-predefined-product#firebase-hosting-roles)
5. In **Actions → SafeNest CI/CD → Run workflow**, choose `preview` to deploy to the separate Hosting site, or choose `live` to deploy Firestore rules and the public product site. Both sites have stable public URLs and use the configured Firebase backend. Use public sample photos and synthetic tasks for acceptance. The hosted desktop needs compatible Chrome for local photo review. Invited family members can use the Board without the on-device model.

The Spark preview was validated on November 19, 2026 with real desktop Chrome and a phone, from local photo review through synchronized Board tasks. The preview was first deployed through the Firebase CLI and subsequently redeployed through GitHub Actions using short-lived OIDC credentials. [Hosted preview record](docs/开发设计.md#托管预览实测) · [Verified GitHub Actions run](https://github.com/hufaei/safenest/actions/runs/44502900696)

## Code and limits

The stack is Vite, React, TypeScript, Tailwind and Firebase AI Logic. Direct versions are exact in [package.json](package.json), with transitive versions in `package-lock.json`.

- [contracts.ts](src/contracts.ts): trial schemas, strict runtime validation, fresh cloud projection and source checks; no React/Firebase imports.
- [device.ts](src/device.ts), [image.ts](src/image.ts): local SDK boundary and bounded JPEG preprocessing.
- [local-check.ts](src/local-check.ts): P1 room/review state, one-at-a-time inference, stale-response protection and photo URL lifecycle; no React or Firebase imports.
- [LocalCheck.tsx](src/LocalCheck.tsx): P1 photo review and local summary. Failed rechecks preserve the previous review; a successful recheck replaces model suggestions for fresh review and retains manual items. Valid replacements require confirmation before discarding that room's review.
- [improvement-plan.ts](src/improvement-plan.ts): P2 confirmation, draft invalidation and local ranking. Inspection edits invalidate consent and drafts. Preference changes reorder equal-priority actions locally and close the sharing preview.
- [plan-transport.ts](src/plan-transport.ts), [plan-frame.ts](src/plan-frame.ts): the review document blocks direct cloud model connections via CSP. A dedicated same-origin frame receives the confirmed enum payload after validation and handles the cloud call.
- [board-contract.ts](src/board-contract.ts), [board-entry.tsx](src/board-entry.tsx): preview and publication share one bounded task projection. A separate same-origin document handles Auth and Firestore, so the photo review document keeps its existing network policy.
- [board-repository.ts](src/board-repository.ts), [firestore.rules](firestore.rules): server-confirmed changes, generation-scoped access and resumable cleanup.
- [local-diagnostics.ts](src/local-diagnostics.ts): fixed local failure codes, known field positions and bounded counters. In private development, expand **Development preview: latest failed attempt** to distinguish browser preparation, the synthetic probe and the photo check. Diagnostics exclude raw responses and exception messages; production builds hide these details.
- [cloud.ts](src/cloud.ts): fixed cloud model and structured plan boundary.
- Probe components: preserved P0 lab UI; no Auth, Firestore, Storage, backend or deployment integration.

The two user-approved public-domain example photos are bundled as static assets, with [author, source and license records](public/examples/ATTRIBUTION.md). They use the same preprocessing and live inference path as selected photos. Manual additions use the existing categories and are marked as user-added. Each model response and each cloud request is limited to six items. The local review can contain more. The cloud request contains a temporary reference, room type and category for each selected item. Photos, observation text, local identifiers and preferences stay in the review document.

The **P0 v1 contract** retains six hazard categories and bounded local/cloud outputs. `POSSIBLE_SLIP`, `POOR_LIGHTING` and `SUPPORT_CHECK` require `NEEDS_CHECK`; contradictory certainty is rejected, never rewritten. `VISIBLE` describes an apparent feature, not a confirmed hazard. Steps and level changes are outside the automatic categories, and empty findings do not mean the room is safe. The [P0 record](docs/P0验证记录.md#p0-v1-数据协议与资源上限) explains the frozen engineering limits and sample review. These limits bound accepted data; the two samples do not establish model accuracy or capacity at every limit. Real household photographs and observation text must not be copied into evidence files; this trial retains screenshots of the reusable public-domain samples only.

Firebase 13.3.0 restricts its Node Firestore gRPC dependency to an older vulnerable range. A scoped npm override pins that dependency to patched `@grpc/grpc-js` 1.14.7. The Firebase AI Logic version stays pinned. The P0 record contains the original finding and historical audit result. P3 exercised the override with the Firestore emulator. See the [P0 record](docs/P0验证记录.md).

## License

SafeNest source code is available under the [Apache License 2.0](LICENSE). See the [photo attribution record](public/examples/ATTRIBUTION.md) for the bundled example photos.
