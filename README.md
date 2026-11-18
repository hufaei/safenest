# SafeNest

SafeNest is an English web app in development for families supporting older adults and adults with limited mobility. The intended flow is local photo review, a cloud plan from confirmed generic hazards, then family collaboration. See the [product design](docs/项目设计.md).

The private preview at `/check.html` supports **P1 local photo review**, **P2 improvement planning**, and an optional **P3 Family Board** backed by the local Firebase emulators. Review up to four bathroom or hallway rooms, then choose which kept items to use for a cloud plan. The draft lives in the current tab. Explicit publication copies the shared tasks to the board. See the [development design](docs/开发设计.md).

Real local checks have both succeeded and failed. Model output stability and real-human first use remain open acceptance items. See the [P1 validation record](docs/P1验证记录.md) for sample errors, recovery evidence and limits.

P0 is closed with a bounded v1 contract, reviewed bathroom/hallway samples, one Spark free cloud plan, and server rejection of missing/invalid App Check tokens. The author accepted skipping fresh offline evidence after the model switch. Sample review found factual errors and omissions; model findings require human review and are not a safety assessment. The [P0 evidence record](docs/P0验证记录.md) records those historical checks, limits and accepted exception.

## Run the private preview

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

Open [the lab on localhost](http://127.0.0.1:5173/). Use the same origin and Chrome profile throughout manual testing. This workflow uses no Firebase/gcloud CLI identity or default project.

- `/check.html`: start a room check, wait for local preparation, add a photo or example, then review with **Keep / Not relevant / Check later**. Add a missed item, check another room or select **View my summary**. With the cloud gate enabled, select up to six kept items when needed, choose **Review cloud input**, then **Confirm and generate plan**. Use **Cancel plan request** to leave generation and keep the room review. Work lives in this tab and may be lost on reload or leaving. Photo input stays locked until the synthetic image probe passes.
- `/local.html`: the preserved P0 probe: user-triggered SDK preparation, a synthetic image probe, then authorized JPEG/PNG input. Every inference uses Firebase AI Logic `ONLY_ON_DEVICE`; the document's CSP blocks cloud model connections.
- `/cloud.html`: manually confirmed generic enum input, exact dynamic payload preview and one explicit `ONLY_IN_CLOUD` plan request. There is no photo input or automatic model retry.

The debug provider runs only on the private Vite development server on `localhost` or `127.0.0.1`. You can generate a debug token yourself through **Security → App Check → Apps → Manage debug tokens** and save it once in ignored `.env.development.local`:

```dotenv
SAFENEST_APPCHECK_DEBUG_TOKEN=your-console-generated-debug-token
```

This is a non-`VITE_` variable. Vite supplies it only to private development code; build and preview receive an empty value. Restart the dev server and reload the page after editing it. Later starts read the saved value automatically, with no repeated entry. Do not send the token in chat or screenshots. Without this setting, Firebase generates and stores a token in the current browser; that alternative only needs to be registered once. Existing issued App Check tokens may remain cached until expiry when the debug setting changes: a cached success cannot prove the new secret is registered. Verify a changed secret in a fresh browser context or after the previous token expires; clearing site data also removes local browser state, so do not do that during a photo run.

**Check App Check token** displays only the check time and token expiry, or a safe error code/HTTP status; a successful check may reuse a cached token. Auto refresh is deliberately disabled for this controlled P0 run. Both lab documents allow the SDK's exact App Check exchange origin, `content-firebaseappcheck.googleapis.com`; the local page continues to block cloud model origins.

The product flow does not ask end users to enter development tokens; the developer still needs the private configuration above. Before release, P4 must configure the production reCAPTCHA Enterprise provider, which obtains App Check credentials automatically. It supports Spark; the no-billing Essentials allowance is 10,000 assessments per organization per calendar month, shared across accounts/sites. Beyond that allowance, a no-billing project returns quota errors rather than charging. See [Firebase setup](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) and [billing rules](https://docs.cloud.google.com/recaptcha/docs/billing-information). This production configuration has not been performed.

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
npm run test:sdk
npm run build
```

Browser tests use the locally installed Google Chrome. They execute the real Firebase SDK with controlled browser model/service substitutes, synthetic images and blocked/intercepted outbound requests. They are **not** real Nano, free-tier or server-enforcement evidence. `test:sdk` downloads two versioned official gstatic SDK files into memory, verifies their hashes, then intercepts every evaluated SDK network fetch.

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

`npm run build` checks types and builds static files in ignored `dist/`. The build deliberately cannot initialize the P0 debug provider; it is a build check, not a deployable production app. Deployment is not configured or authorized.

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

Firebase 13.3.0 restricts its Node Firestore gRPC dependency to an older vulnerable range. A scoped npm override pins that dependency to patched `@grpc/grpc-js` 1.14.7. The Firebase AI Logic version stays pinned. The P0 record contains the original finding and historical audit result. P3 exercised the override with the Firestore emulator. Firestore on a real Spark project remains to be verified. See the [P0 record](docs/P0验证记录.md).
