# Changelog


## v0.4.1

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.4.0...cloud-cli-v0.4.1)

### 🔥 Performance

- **cli:** Read the project and the features together in deploy ([#107](https://github.com/AntelopeJS/cloud-sdk/pull/107))
- **cli:** Feed gzip blocks of 64 KiB when packing the source ([#108](https://github.com/AntelopeJS/cloud-sdk/pull/108))

### 🩹 Fixes

- Keep logs and deploys followed through broken connections, roll back in the right direction, and name failures ([#103](https://github.com/AntelopeJS/cloud-sdk/pull/103))
- **cli:** Keep logins and saved sessions working, and refuse env unset without a name ([#104](https://github.com/AntelopeJS/cloud-sdk/pull/104))
- **cli:** Say in words why the platform refused, and give advice that can be followed ([#115](https://github.com/AntelopeJS/cloud-sdk/pull/115))
- Let check:hosts run with a deleted file, lint the scripts and repair changelog links ([#116](https://github.com/AntelopeJS/cloud-sdk/pull/116))
- **cli:** Keep every line of a pasted value, and check the folder an upload packs ([#114](https://github.com/AntelopeJS/cloud-sdk/pull/114))
- **cli:** Fail a deploy of no service and a status that could not be read ([#111](https://github.com/AntelopeJS/cloud-sdk/pull/111))
- **sdk:** Refuse an accepted answer that is not JSON, and never take a sentence for a code ([#112](https://github.com/AntelopeJS/cloud-sdk/pull/112))
- **cli:** Read help topics, link defaults and an empty endpoint variable as the docs say ([#113](https://github.com/AntelopeJS/cloud-sdk/pull/113))
- **cli:** Correct session, upload and address handling ([#118](https://github.com/AntelopeJS/cloud-sdk/pull/118))

### 📖 Documentation

- **changelog:** Add the upgrade notes of cloud 0.4.0 ([#102](https://github.com/AntelopeJS/cloud-sdk/pull/102))

### 📦 Build

- Compile each package once per check, typecheck with TypeScript 7 ([#106](https://github.com/AntelopeJS/cloud-sdk/pull/106))

### ✅ Tests

- Remove tests that protect nothing and make the suite faster ([#117](https://github.com/AntelopeJS/cloud-sdk/pull/117))

### ❤️ Contributors

- Antony Rizzitelli

## v0.4.0

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.3.0...cloud-cli-v0.4.0)

### ⚠️ Upgrade notes

- `@antelopejs/cloud` 0.4 needs `@antelopejs/core` ~1.27.
- In a checkout that several people share, run `deploy` from the linked folder when a colleague created the link.
- A `.antelope` folder or a `cloud.json` that is a symbolic link to a place outside the project is refused. Replace it with a real one.
- A Dockerfile that `.cloudignore` lists and `--dockerfile` names needs a `!` line in `.cloudignore`.
- A service folder inside `node_modules`, `.git` or `.antelope` is refused. Give the folder of the app's source.
- `logs` prints messages without the app's colors, and indents the extra lines of a message.
- `env set <service> <KEY>` was a usage error. It now asks for the value at a terminal, and reads standard input elsewhere.

### 🩹 Fixes

- **deps:** Update dependency @antelopejs/core to ~1.26.0 ([#90](https://github.com/AntelopeJS/cloud-sdk/pull/90))
- **cli:** Keep project files, uploads and output predictable ([#100](https://github.com/AntelopeJS/cloud-sdk/pull/100))
- **deps:** Accept @antelopejs/core 1.27 ([#101](https://github.com/AntelopeJS/cloud-sdk/pull/101))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/core to v1.26.1 ([#92](https://github.com/AntelopeJS/cloud-sdk/pull/92))
- **deps:** Update antelopejs packages ([#97](https://github.com/AntelopeJS/cloud-sdk/pull/97))
- **deps:** Update dependency @antelopejs/tooling-configs to ~0.12.0 ([#98](https://github.com/AntelopeJS/cloud-sdk/pull/98))
- **deps:** Update antelopejs packages ([#99](https://github.com/AntelopeJS/cloud-sdk/pull/99))

### ❤️ Contributors

- Antony Rizzitelli

## v0.3.0

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.2.5...cloud-cli-v0.3.0)

### 🚀 Enhancements

- Require Node.js 22.12 or later ([#87](https://github.com/AntelopeJS/cloud-sdk/pull/87))

### ❤️ Contributors

- Antony Rizzitelli

## v0.2.5

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.2.4...cloud-cli-v0.2.5)

### 🚀 Enhancements

- **cli:** Describe a folder version with deploy -m ([#77](https://github.com/AntelopeJS/cloud-sdk/pull/77))

### 🩹 Fixes

- **lint:** Satisfy the next tooling-configs rules ([#69](https://github.com/AntelopeJS/cloud-sdk/pull/69))
- **cli:** Leave .env files and registry tokens out of the upload ([#72](https://github.com/AntelopeJS/cloud-sdk/pull/72))
- **cli:** Compress the folder and check the limits before uploading ([#70](https://github.com/AntelopeJS/cloud-sdk/pull/70))
- **cli:** Upload links that stay inside the folder ([#71](https://github.com/AntelopeJS/cloud-sdk/pull/71))
- **cli:** Say how to relink a folder whose link is gone ([#73](https://github.com/AntelopeJS/cloud-sdk/pull/73))
- **cli:** Print the deploy plan before refusing and before each upload ([#75](https://github.com/AntelopeJS/cloud-sdk/pull/75))
- **cli:** Explain the upload refusals of the current API ([#78](https://github.com/AntelopeJS/cloud-sdk/pull/78))
- **cli:** Revoke the token on the server at logout ([#76](https://github.com/AntelopeJS/cloud-sdk/pull/76))
- **cli:** Drain the SSE test stream without a meaningless void ([#83](https://github.com/AntelopeJS/cloud-sdk/pull/83))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/core to v1.25.2 ([#67](https://github.com/AntelopeJS/cloud-sdk/pull/67))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.19 ([#68](https://github.com/AntelopeJS/cloud-sdk/pull/68))
- **deps:** Update dependency @antelopejs/core to v1.25.3 ([#79](https://github.com/AntelopeJS/cloud-sdk/pull/79))
- **deps:** Update antelopejs tooling configs ([#80](https://github.com/AntelopeJS/cloud-sdk/pull/80))
- **deps:** Update dependency @antelopejs/core to v1.25.5 ([#84](https://github.com/AntelopeJS/cloud-sdk/pull/84))
- **deps:** Update dependency @antelopejs/tooling-configs to ~0.11.0 ([#85](https://github.com/AntelopeJS/cloud-sdk/pull/85))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

## v0.2.4

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.2.3...cloud-cli-v0.2.4)

### 🚀 Enhancements

- **cli:** Authenticate from ANTELOPE_CLOUD_TOKEN or --token ([#64](https://github.com/AntelopeJS/cloud-sdk/pull/64))
- **cli:** List a service's revisions for rollback ([#66](https://github.com/AntelopeJS/cloud-sdk/pull/66))

### 📖 Documentation

- **cli:** Document every ajs cloud command for the cloud site ([#60](https://github.com/AntelopeJS/cloud-sdk/pull/60))

### 🏡 Chore

- Add contributing guide, editorconfig, npmrc and package homepages ([#61](https://github.com/AntelopeJS/cloud-sdk/pull/61))
- **deps:** Update @antelopejs/tooling-configs to 0.10.18 and fix its lint rules ([#62](https://github.com/AntelopeJS/cloud-sdk/pull/62))

### ❤️ Contributors

- Antony Rizzitelli

## v0.2.3

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.2.2...cloud-cli-v0.2.3)

### 🚀 Enhancements

- **sdk:** Read and choose the maintenance window of a managed database in the spec, the SDK and the CLI (ANT-810) ([#50](https://github.com/AntelopeJS/cloud-sdk/pull/50))

### 🩹 Fixes

- **deps:** Move the @antelopejs/core peer and devDependency to ~1.25.0 ([#58](https://github.com/AntelopeJS/cloud-sdk/pull/58))

### 📦 Build

- **deps:** Move CI runners to free GitHub runners for public repos (tooling-configs 0.10.15) ([#51](https://github.com/AntelopeJS/cloud-sdk/pull/51))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/core to v1.24.12 ([#54](https://github.com/AntelopeJS/cloud-sdk/pull/54))
- **deps:** Update dependency @types/node to ^22.20.7 ([#57](https://github.com/AntelopeJS/cloud-sdk/pull/57))

### ❤️ Contributors

- dada-sudo
- Antony Rizzitelli

## v0.2.2

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.2.1...cloud-cli-v0.2.2)

### 🚀 Enhancements

- **sdk:** Name the root folder and shared paths of a repository service in the spec, the SDK and the CLI (ANT-745) ([#47](https://github.com/AntelopeJS/cloud-sdk/pull/47))
- **sdk:** Name the build-time mark of a variable in the spec, the SDK and an env command of the CLI (ANT-746) ([#49](https://github.com/AntelopeJS/cloud-sdk/pull/49))

### 📦 Build

- **deps:** Move @antelopejs/tooling-configs to 0.10.14 and sync ([#48](https://github.com/AntelopeJS/cloud-sdk/pull/48))

### 🏡 Chore

- **deps:** Move to tooling-configs 0.10.7 and pnpm 10.34.9 with a 24h release age ([#41](https://github.com/AntelopeJS/cloud-sdk/pull/41))
- **deps:** Update antelopejs tooling configs ([#42](https://github.com/AntelopeJS/cloud-sdk/pull/42))
- **deps:** Update dependency @antelopejs/core to v1.24.8 ([#37](https://github.com/AntelopeJS/cloud-sdk/pull/37))
- **ci:** Bring CI to the org conventions with tooling-configs 0.10.12 and a verification skill ([#44](https://github.com/AntelopeJS/cloud-sdk/pull/44))
- **deps:** Update dependency @antelopejs/core to v1.24.9 ([#45](https://github.com/AntelopeJS/cloud-sdk/pull/45))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

## v0.2.1

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.2.0...cloud-cli-v0.2.1)

### 🩹 Fixes

- **cli:** Depend on the workspace sdk as workspace:^ ([#34](https://github.com/AntelopeJS/cloud-sdk/pull/34))

### 📦 Build

- Move to @antelopejs/tooling-configs 0.8 and the three-tier CI ([#24](https://github.com/AntelopeJS/cloud-sdk/pull/24), [#25](https://github.com/AntelopeJS/cloud-sdk/pull/25))

### 🤖 CI

- Move to trunk-based CI on main with the merge queue ([#28](https://github.com/AntelopeJS/cloud-sdk/pull/28))
- Re-sync the AntelopeJS pack for the release app ([#32](https://github.com/AntelopeJS/cloud-sdk/pull/32))
- Stop forwarding the retired RELEASE_GITHUB_TOKEN ([#33](https://github.com/AntelopeJS/cloud-sdk/pull/33))

### ❤️ Contributors

- Antony Rizzitelli

## v0.2.0

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.1.2...cloud-cli-v0.2.0)

### 🩹 Fixes

- **release:** Resync the cli README in the sdk release commit ([#19](https://github.com/AntelopeJS/cloud-sdk/pull/19))
- **cli:** Accept @antelopejs/core 1.24 ([#22](https://github.com/AntelopeJS/cloud-sdk/pull/22))

### 🤖 CI

- Opt out of Windows jobs in ci-node.yml ([#20](https://github.com/AntelopeJS/cloud-sdk/pull/20))
- Run the Windows jobs again ([#21](https://github.com/AntelopeJS/cloud-sdk/pull/21))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.1.2

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.1.1...cloud-cli-v0.1.2)

### 🚀 Enhancements

- **sdk:** List a project's deployments and what each revision built ([#2](https://github.com/AntelopeJS/cloud-sdk/pull/2))
- **sdk:** Create a project from a repository and wait out a refused stream ([#4](https://github.com/AntelopeJS/cloud-sdk/pull/4))
- **cli:** Name the command `ajs cloud` in hints, help and docs ([#7](https://github.com/AntelopeJS/cloud-sdk/pull/7))
- **sdk:** Send an Idempotency-Key with a project create ([#9](https://github.com/AntelopeJS/cloud-sdk/pull/9))
- **sdk:** Set a service's port and exposure, and follow a published value ([#10](https://github.com/AntelopeJS/cloud-sdk/pull/10))
- **sdk:** Read the log of a build ([#11](https://github.com/AntelopeJS/cloud-sdk/pull/11))
- **sdk:** Create a service built from a repository, with the Dockerfile that builds it ([#12](https://github.com/AntelopeJS/cloud-sdk/pull/12))

### 🩹 Fixes

- **cli:** Keep a service's Dockerfile inside its folder, and bound the SSE frame buffer ([#6](https://github.com/AntelopeJS/cloud-sdk/pull/6))
- **checks:** Run check:generated from checks:prepare ([#8](https://github.com/AntelopeJS/cloud-sdk/pull/8))
- **license:** Ship the Apache-2.0 LICENSE in both npm tarballs ([#16](https://github.com/AntelopeJS/cloud-sdk/pull/16))

### 💅 Refactors

- Bring suppressions and lint debt to zero ([#15](https://github.com/AntelopeJS/cloud-sdk/pull/15))

### 📖 Documentation

- **readme:** Adopt the AntelopeJS framework README style ([#13](https://github.com/AntelopeJS/cloud-sdk/pull/13))
- **license:** Add the Apache-2.0 LICENSE and link the README to it ([#14](https://github.com/AntelopeJS/cloud-sdk/pull/14))
- **cli:** Sync the compatibility table to cloud-sdk 0.1.6 ([#18](https://github.com/AntelopeJS/cloud-sdk/pull/18))

### 📦 Build

- **deps:** Move to tooling-configs 0.6.0 and cap the @antelopejs ranges ([#17](https://github.com/AntelopeJS/cloud-sdk/pull/17))

### 🏡 Chore

- **release:** @antelopejs/cloud-sdk v0.1.2 ([e9cb5c6](https://github.com/AntelopeJS/cloud-sdk/commit/e9cb5c6))
- Onboard the AntelopeJS guardrail pack with antelopejs-sync --init ([#5](https://github.com/AntelopeJS/cloud-sdk/pull/5))
- **release:** @antelopejs/cloud-sdk v0.1.3 ([2453e7e](https://github.com/AntelopeJS/cloud-sdk/commit/2453e7e))
- **release:** @antelopejs/cloud-sdk v0.1.4 ([044d239](https://github.com/AntelopeJS/cloud-sdk/commit/044d239))
- **release:** @antelopejs/cloud-sdk v0.1.5 ([42feee2](https://github.com/AntelopeJS/cloud-sdk/commit/42feee2))
- **release:** @antelopejs/cloud-sdk v0.1.6 ([d924878](https://github.com/AntelopeJS/cloud-sdk/commit/d924878))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))
- Dada-sudo <damir@altab.be>

## v0.1.1

[compare changes](https://github.com/AntelopeJS/cloud-sdk/compare/cloud-cli-v0.1.0...cloud-cli-v0.1.1)

### 🏡 Chore

- **release:** Sync sdk and cli to the published 0.1.0 ([#3](https://github.com/AntelopeJS/cloud-sdk/pull/3))
- **release:** @antelopejs/cloud-sdk v0.1.1 ([a2b61d2](https://github.com/AntelopeJS/cloud-sdk/commit/a2b61d2))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

