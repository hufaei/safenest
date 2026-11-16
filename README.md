# SafeNest

SafeNest is an English web app in development for families supporting older adults and adults with limited mobility. The intended flow is local photo review, a cloud plan from confirmed generic hazards, then family collaboration. See the [product design](docs/项目设计.md).

Only the private **P0 integration lab** is implemented. P0 is closed with a bounded v1 contract, reviewed bathroom/hallway samples, one Spark free cloud plan, and server rejection of missing/invalid App Check tokens. The author accepted skipping fresh offline evidence after the model switch. Sample review found factual errors and omissions; model findings require human review and are not a safety assessment. P1 has not started. The [P0 evidence record](docs/P0验证记录.md) records the checks, limits and accepted exception.

## Run the private lab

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

- `/local.html`: user-triggered SDK preparation, a synthetic image probe, then authorized JPEG/PNG input. Every inference uses Firebase AI Logic `ONLY_ON_DEVICE`; the document's CSP blocks cloud model connections.
- `/cloud.html`: manually confirmed generic enum input, exact dynamic payload preview and one explicit `ONLY_IN_CLOUD` plan request. There is no photo input or automatic model retry.

The debug provider runs only on the private Vite development server on `localhost` or `127.0.0.1`. You can generate a debug token yourself through **Security → App Check → Apps → Manage debug tokens** and save it once in ignored `.env.development.local`:

```dotenv
SAFENEST_APPCHECK_DEBUG_TOKEN=your-console-generated-debug-token
```

This is a non-`VITE_` variable. Vite supplies it only to private development code; build and preview receive an empty value. Restart the dev server and reload the page after editing it. Later starts read the saved value automatically, with no repeated entry. Do not send the token in chat or screenshots. Without this setting, Firebase generates and stores a token in the current browser; that alternative only needs to be registered once. Existing issued App Check tokens may remain cached until expiry when the debug setting changes: a cached success cannot prove the new secret is registered. Verify a changed secret in a fresh browser context or after the previous token expires; clearing site data also removes local browser state, so do not do that during a photo run.

**Check App Check token** displays only the check time and token expiry, or a safe error code/HTTP status; a successful check may reuse a cached token. Auto refresh is deliberately disabled for this controlled P0 run. Both lab documents allow the SDK's exact App Check exchange origin, `content-firebaseappcheck.googleapis.com`; the local page continues to block cloud model origins.

End users will not enter development tokens. Before release, P4 must configure the production reCAPTCHA Enterprise provider, which obtains App Check credentials automatically. It supports Spark; the no-billing Essentials allowance is 10,000 assessments per organization per calendar month, shared across accounts/sites. Beyond that allowance, a no-billing project returns quota errors rather than charging. See [Firebase setup](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) and [billing rules](https://docs.cloud.google.com/recaptcha/docs/billing-information). This production configuration has not been performed.

The page must remain loaded for offline trials. Preparation, page reload, offline cold start and cloud planning are outside the offline promise. A token check alone does not prove server enforcement. The [P0 record](docs/P0验证记录.md) documents the completed server checks and the author's accepted exception for fresh offline evidence.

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
- [cloud.ts](src/cloud.ts): fixed cloud model and structured plan boundary.
- Probe components: local workflow state and lab UI; no Auth, Firestore, Storage, backend or deployment integration.

The **P0 v1 contract** retains six hazard categories and bounded local/cloud outputs. `POSSIBLE_SLIP`, `POOR_LIGHTING` and `SUPPORT_CHECK` require `NEEDS_CHECK`; contradictory certainty is rejected, never rewritten. `VISIBLE` describes an apparent feature, not a confirmed hazard. Steps and level changes are outside the automatic categories, and empty findings do not mean the room is safe. The [P0 record](docs/P0验证记录.md#p0-v1-数据协议与资源上限) explains the frozen engineering limits and sample review. These limits bound accepted data; the two samples do not establish model accuracy or capacity at every limit. Real household photographs and observation text must not be copied into evidence files; this trial retains screenshots of the reusable public-domain samples only.

Firebase 13.3.0 restricts its Node Firestore gRPC dependency to an older vulnerable range. A scoped npm override pins that dependency to patched `@grpc/grpc-js` 1.14.7; the installed Firebase AI Logic version remains unchanged. The current `npm audit` result is zero known vulnerabilities. See the [P0 record](docs/P0验证记录.md) for the original finding, fix and validation limits. Revisit the override when Firebase updates its dependency range; real Firestore workflows still require P3 verification.
