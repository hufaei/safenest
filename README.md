<p align="center"><img src="docs/assets/safenest-mark.svg" width="72" height="72" alt=""></p>
<h1 align="center">SafeNest</h1>

<p align="center">Check room photos on-device and share a plan to make home easier to navigate for an older adult or someone with limited mobility.</p>

<p align="center">
  <a href="https://safenest-hybrid-62eff.web.app/check.html"><img src="https://img.shields.io/badge/Live%20demo-285540" alt="Open the live demo"></a>
  <a href="https://github.com/hufaei/safenest/actions/workflows/safenest.yml"><img src="https://github.com/hufaei/safenest/actions/workflows/safenest.yml/badge.svg?branch=main" alt="SafeNest CI/CD status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-57665c" alt="Apache License 2.0"></a>
</p>

<p align="center"><a href="#try-safenest">Walkthrough</a> · <a href="#run-locally">Run locally</a> · <a href="#documentation">Documentation</a></p>

## Try SafeNest

Use desktop Chrome with Gemini Nano for the room check. Family members can open a board invite on their phones without preparing a model.

1. Open the [live app](https://safenest-hybrid-62eff.web.app/check.html) and select **Try an example**. Choose the bundled bathroom or hallway photo. If Chrome needs to download Gemini Nano, **Getting this browser ready** shows the preparation status and a download percentage when Chrome reports one.
2. Select **Check this photo**. Compare each suggestion with the image. Choose **Keep**, **Not relevant**, or **Check later**. You can also add an observation the model missed.
3. Select **View my summary**, then **Review cloud input**. Review the room and item categories and confirm to generate an ordered plan.
4. Select **Preview what would be shared** and review the task list before publishing it to **Family Board**. Open the board, select **Invite family**, and open the invite on another device. Claim a task and mark it done to see the original board update.

<details>
<summary>Set up Gemini Nano or troubleshoot the photo check</summary>

Use an up-to-date desktop Chrome on a computer that meets the built-in AI requirements. If the photo check is unavailable, follow Firebase’s setup for `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and restart Chrome if you change the flag. The first model download can take several minutes. [Chrome requirements](https://developer.chrome.com/docs/ai/prompt-api#review_the_hardware_requirements) · [Firebase browser setup](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started#step_1_set_up_chrome_and_the_prompt_api_for_on-device_inference).

</details>

## How the hybrid workflow works

| Step | Where it runs | Data it receives |
| --- | --- | --- |
| Check the room | Gemini Nano in Chrome through Firebase AI Logic, `ONLY_ON_DEVICE` | The room photo and a structured check prompt |
| Draft the plan | Gemini 3.5 Flash-Lite through Firebase AI Logic, `ONLY_IN_CLOUD` | The room types, item categories, and temporary references you confirm |
| Share tasks | Firebase Authentication and Cloud Firestore, with App Check | The task details and source categories you publish, plus board membership and progress |

The photo stays in the local review, including when the browser can’t run the model. Notes and household preferences stay local as well. Generating a plan and publishing to Family Board each require a separate confirmation.

The photo check covers selected cues in bathrooms and hallways and can miss hazards or flag harmless details. Confirm observations in person before acting. The [validation records](#documentation) describe what was tested and where the examples fell short.

## Run locally

Use Node.js **24.12.0** with `nvm`. For real inference, register a Web app in your Firebase project and enable Firebase AI Logic with the Gemini Developer API. [Firebase Web setup](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started#step_2_set_up_a_firebase_project_and_connect_your_app_to_firebase).

```sh
git clone https://github.com/hufaei/safenest.git
cd safenest
nvm install
nvm use
npm ci
cp .env.example .env.local
```

Fill `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, and `VITE_FIREBASE_API_KEY` in `.env.local` from your registered Firebase Web app. Start with the cloud plan disabled. The [developer guide](docs/DEVELOPMENT.md#configure-app-check-and-cloud-planning) covers enabling cloud planning with App Check.

```sh
npm run dev
```

Open the [local room check](http://127.0.0.1:5173/check.html) in desktop Chrome. `npm test` and `npm run build` can run without a Firebase project. For a local Family Board walkthrough with controlled model responses, run `npm run test:board` with Chrome and Java 21 or newer. [Full verification commands](docs/DEVELOPMENT.md#verify-local-changes).

## Repository map

| Path | Contents |
| --- | --- |
| [`src/`](src/) | React views, TypeScript validation, and the Firebase AI Logic and Firestore integrations |
| [`public/examples/`](public/examples/) | Bathroom and hallway examples used by the live app |
| [`firestore.rules`](firestore.rules) | Server-side permissions for invites, board membership, and tasks |
| [`tests/`](tests/) | Browser workflows and Firestore rules tests |
| [`.github/workflows/safenest.yml`](.github/workflows/safenest.yml) | Verification and Firebase Hosting deployment |

## Documentation

| Guide | What it covers |
| --- | --- |
| [Developer guide](docs/DEVELOPMENT.md) | Environment setup, App Check, emulators, and Hosting |
| [Product design](docs/项目设计.md) | Who SafeNest is for, the workflow, and project scope |
| [Engineering design](docs/开发设计.md) | Data contracts, browser isolation, and board permissions |
| [AI Logic validation](docs/P0验证记录.md) | Model and App Check evidence, sample limits, and offline findings |
| [Room check validation](docs/P1验证记录.md) | Real Chrome runs, setup failures, and review of model suggestions |

We tested the full workflow on a hosted preview with desktop Chrome and a phone, from a room photo through synchronized task completion. [Hosted preview results](docs/开发设计.md#托管预览实测).

SafeNest was built for the [Firebase Hybrid AI Hackathon](https://firebasehybridaihackathon.devpost.com/).

## License

Source code is available under the [Apache License 2.0](LICENSE). The bundled public-domain photos have separate [attribution and source records](public/examples/ATTRIBUTION.md).
