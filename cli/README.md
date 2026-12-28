# `@antelopejs/cloud` CLI

`ajs cloud` deploys a folder to AntelopeJS Cloud and operates it: log in once,
run `ajs cloud deploy`, and get a public URL.

## Install

Node.js 24 or later is required. The CLI prints through the output module
of AntelopeJS core (`@antelopejs/core/cli`), a peer dependency that npm and
pnpm install with it.

```sh
npm install -g @antelopejs/cloud
# or
pnpm add -g @antelopejs/cloud

ajs cloud --version
```

`ajs cloud` is a plugin of the `ajs` command of `@antelopejs/core`: `ajs`
runs the `ajs-cloud` binary this package installs, which it finds in the
nearest `node_modules/.bin`, then on the `PATH`. A machine without the `ajs`
command gets it with `npm install -g @antelopejs/core`. The binary can also
be run by its own name.

To run it without installing, `npx` fetches the latest version on each call.
Always give npx the scoped package name:

```sh
npx @antelopejs/cloud login
npx @antelopejs/cloud deploy
```

The hints the CLI prints name the command the way it was run: `ajs cloud …`,
or `npx @antelopejs/cloud …` when npx runs it.

The package also exports a Commander command factory, for a program that
mounts the command itself:

```ts
import { mountCloudCommand } from "@antelopejs/cloud/command";
import { Command } from "commander";

mountCloudCommand(new Command("ajs"));
```

## Quick start

```sh
ajs cloud login         # approve the login in your browser
cd my-app
ajs cloud deploy        # first deploy: creates the project and its service
ajs cloud status
ajs cloud logs web
```

## Commands

| Command | What it does |
|---|---|
| `login` | Logs in with your browser (device flow), saves the session and names the workspace you approved it for |
| `logout` | Revokes the saved token on the platform and forgets the session saved on this machine |
| `whoami` | Shows the workspace, API and console you are logged in to, and checks the session is still accepted |
| `deploy [service]` | Deploys the linked services, or creates the project on a first deploy |
| `link <project>` | Links this folder to an existing project |
| `env list [service]` | Lists the variables of the services, with their value, `(secret)` or the service a wired one follows, and whether the builds get them |
| `env set <service> <KEY[=value]>` | Sets a variable, its value read from standard input or asked for when only the name is given: a secret by default, a visible value with `--plain`, one the builds also get with `--build-time` |
| `env unset <service> <KEY>` | Removes a variable |
| `services maintenance-window show <service>` | Shows the maintenance window of a managed database, its next opening and whether you may change it |
| `services maintenance-window set <service>` | Chooses the window: `--day`, `--start`, `--hours` and `--zone` |
| `services maintenance-window reset <service>` | Goes back to the platform's default window |
| `status` | Shows each service's state, any deployment in progress, and its URL |
| `open [service]` | Opens the project in the console, or a service's public URL |
| `logs <service>` | Prints the service's recent logs (last hour); `-f` follows them |
| `revisions <service>` | Lists the service's revisions: the id `rollback` takes, the number, the date, the commit, and which ones `rollback` accepts |
| `rollback <service> [revision]` | Rolls a service back to its previous revision, or to the given one |

`ajs cloud --help` and `ajs cloud <command> --help` list every option, with
examples.

```sh
ajs cloud link my-project --service api=apps/api --service app=apps/app
ajs cloud link my-project --service web=. --service frontend=. --dockerfile frontend=frontend.Dockerfile  # two services of one folder
ajs cloud link my-project --service web=apps/web --root web=apps/web --shared web=packages/ui  # a repository service built from one folder of a monorepo
ajs cloud deploy        # all services from the project root
ajs cloud deploy api    # one named service
cd apps/app && ajs cloud deploy # inferred from the configured path
ajs cloud logs api -f
ajs cloud open [api]
ajs cloud revisions api
ajs cloud rollback api [revision-id]
```

`--root <service>=<folder>` and `--shared <service>=<path>` configure a
service that AntelopeJS Cloud builds from a GitHub repository: the folder of
the repository it builds from, and the paths outside that folder a push
rebuilds it for, such as a shared package or the lockfile. `link` sets them on
the service through the API before it writes the project file, and refuses a
path that is not a plain relative path inside the repository before any
request. They do not apply to a service `deploy` uploads, which builds the
folder `--service` maps: the API refuses them for it.

### First deploy

In a folder that is not linked yet, `ajs cloud deploy` creates what it needs
instead of failing:

1. It checks that your workspace can deploy. A new workspace takes about a
   minute to be prepared: `deploy` waits for it (up to three minutes) with a
   message, and explains a workspace that needs attention. Nothing is created
   before the workspace is ready.
2. It proposes a project named after the folder, the region (asked only when
   the platform offers several), a production service named `web` (or the
   `[service]` argument) and its port — read from a Dockerfile `EXPOSE`, an
   explicit `--port`/`PORT=` in the `start`, `serve` or `preview` script, or a
   known framework default, else `3000`. The platform passes the service's
   port to the app as `PORT`.
3. It prints the plan — project, region, `production` environment, service,
   source (an upload of the folder) and the monthly cost ceiling when the
   service already exists — and asks for confirmation.
4. It creates the project and a public upload service, writes
   `.antelope/cloud.json` exactly as `link` does, then uploads and follows the
   deployment like any later `deploy`.

The upload leaves out `.git`, `node_modules` and `.antelope` folders, `.env`
and `.env.*` files except `.env.example`, `.env.sample` and `.env.template`,
and what the folder's `.cloudignore` lists; a `!` line there takes an env file
back. An `.npmrc` or `.yarnrc.yml` is sent without the lines that set a
registry token, its other settings kept: add the registry in the workspace's
Private npm registries settings instead. `deploy` names the env files and the
registry files it changed before uploading. A `--dockerfile` that names a file
the upload leaves out stops the deploy: a `!` line in `.cloudignore` takes the
Dockerfile back.

A folder deploys when its root holds a `Dockerfile`, an `antelope.config.*`
(AntelopeJS project) or a `package.json` (Node app started by its `start`
script). `deploy` refuses any other folder before creating anything; the API
then decides, and explains a refusal — a missing `start` script, a monorepo,
an unsupported Node.js version, a source too large — with its fix.

`deploy` sends the folder as a gzipped tar archive. It checks the limits the
console checks before it sends anything: at most 100,000 files, 1 GiB for the
files together and 95 MiB for the compressed archive. Over one, it names the
limit and sends nothing; list what the build does not need in a
`.cloudignore`.

When a project with that name is already visible, `deploy` offers to deploy to
it (creating the service there if it is missing) or proposes the next free
name. A name held by a project outside your scope is answered the same way.
The cost ceiling of a new service is printed right after it is created: rates
are read from the service, so there is none to show before it exists.

`--yes` (CI) never prompts: it uses the defaults and `--project`, `--region`,
`--port` when given, and stops without creating anything when the default name
is taken, invalid, or not allowed. Without `--yes` and without a terminal to
ask on, `deploy` prints the plan `--yes` would run, then stops at once, before
any write, with exit code 2 and names the flags to pass. It names a workspace
still being prepared rather than waiting for it. A service the plan marks
`existing: the upload replaces what runs there` would be replaced:

```sh
ajs cloud deploy --yes --project my-app --port 8080
```

A project named with `--project` that already exists is deployed to as-is.
To deploy to an existing project with a custom service layout, use `link`
first.

A folder that lost its `.antelope/cloud.json` (deleted with the `.antelope`
cache folder, for example) is linked again with
`ajs cloud link <project> --service web=.`, naming the service it deployed to;
`deploy --yes` prints that command when the project name is taken.

A folder inside a linked one deploys with that link: the service whose path
holds it. Name `--project` there to deploy the folder as its own service
instead. The first deploy creates the service and links the folder, and later
deploys from it use its own link. Leave the folder out of the parent's upload
with a `.cloudignore`:

```sh
cd frontend && ajs cloud deploy frontend --yes --project my-app --port 3000
```

From a folder below the linked one, the link must be yours or the machine
administrator's, or the whole project must have one owner. Otherwise the CLI
stops and names the linked folder: run the command from there, or name
`--project` to deploy the current folder on its own. The CLI does not follow an
`.antelope` folder or a `cloud.json` that is a symbolic link leading outside
the project folder.

A symbolic link that stays inside the folder is uploaded as a link. A file of
the folder that an `.npmrc` or `.yarnrc.yml` links to is sent without its
registry tokens, and what a left out env file links to is left out too, unless
a `!` line in `.cloudignore` takes either back. `deploy` stops before sending anything on a link that
leads outside the folder and names it: list it in a `.cloudignore`, or replace
it with a copy of what it points to.

### Variables

`env` reads and sets the variables of the linked project's services, in its
production environment. `env set` creates a secret unless `--plain` is given,
and keeps the kind of a variable the service already holds; the next
deployment reads the change.

```sh
ajs cloud env list                                   # every service
ajs cloud env set api STRIPE_KEY                     # a secret, asked for without being shown
ajs cloud env set api STRIPE_KEY < stripe-key.txt    # the same, from a file or a pipe
ajs cloud env set api STRIPE_KEY=sk_test_...         # the value on the command line
ajs cloud env set api LOG_LEVEL=info --plain         # a visible value
ajs cloud env unset api LOG_LEVEL
```

`--build-time` also hands a visible value to the service's builds as a Docker
build argument, for a value the framework bakes into the bundle
(`NEXT_PUBLIC_*`, `VITE_*`); changing it rebuilds the service. **A build-time
variable is public:** its value is written into the image, where anyone who can
pull it reads it, so a secret can never be one. The name is upper case
(`^[A-Z_][A-Z0-9_]*$`) and not one the build reserves (`BUILD_COMMAND`,
`NODE_ENV`, `ANTELOPEJS_LAUNCH_ENV`, `BUILD_DATE`, `VCS_REF`, `VERSION`,
`BUILDKIT_*` and the proxy names); the value is one line of at most 1024
characters. The CLI refuses a name or a value the API would, before any
request. `--no-build-time` takes a variable back to runtime only, and `env
list` shows `build and runtime` or `runtime` for each one.

```sh
ajs cloud env set web NEXT_PUBLIC_SITE_URL=https://shop.example --build-time
ajs cloud env set web NEXT_PUBLIC_SITE_URL=https://shop.example --no-build-time
```

### Maintenance windows

The platform applies the updates it holds back for a managed database (engine
releases, security fixes) inside the database's maintenance window only: one
weekly slot of 1 to 4 hours, read in a time zone. A database whose owner chose
none runs the platform's default, Sunday 02:00 to 05:00 in `Europe/Brussels`;
an update that waited 14 days is applied at the next opening whatever the
database's health. `services maintenance-window` reads and chooses it, for a
database of the linked project's production environment.

```sh
ajs cloud services maintenance-window show postgres
ajs cloud services maintenance-window set postgres --day tuesday --start 1 --hours 2 --zone Europe/Paris
ajs cloud services maintenance-window reset postgres
```

`show` prints the window, whether it is the default, its next opening on the
window's own clock, and whether you may change it. `set` takes all four
options: a day (`monday` to `sunday`), a start hour from 0 to 23, a duration
from 1 to 4 hours and an IANA time zone; a value outside them is a usage error
(exit code 2) before any request. Only the workspace owner chooses, on a paid
plan; the API refuses a member and a workspace on Free, and the CLI says so.
Choosing a window redeploys nothing. With `--json`, the three commands emit
`maintenance_window`, `maintenance_window_set` and `maintenance_window_reset`.

### Following a deployment

`deploy` names the folder and its `project/environment/service`, then prints
each phase with the elapsed time — `uploading`, `queued` (with
the queue position), `building` (with the build step), `rolling out`, `live` —
and ends with the total time and the public URL:

```
ℹ Deploying /home/me/my-app to my-app/production/web
ℹ web: uploading · 0s
ℹ web: queued · 0s
ℹ web: building · 12s
ℹ web: rolling out · 1m 04s
ℹ web: live · 1m 31s
Deployed web · 1m 31s

Next steps
  ajs cloud status       check where it is
  ajs cloud logs web -f  read the service logs
https://my-app.antelopejs.io
```

The progress and the summary go to stderr; the public URL is the result, on
stdout, so `URL=$(ajs cloud deploy -q)` captures it.

A new service's address is `<project>-<service>.antelopejs.io`, without
repeating what the project name already says: a service named `web`, `app` or
`www` gets `<project>.antelopejs.io`, and `shop` + `shop-admin` gives
`shop-admin.antelopejs.io`. A pull request preview is
`pr-<number>--<service address>.antelopejs.io`. Addresses are kept once given,
and longer ones are shortened to 40 characters with a stable suffix.

`live` is printed when the deployment succeeds, not when its build does: once
built, the new version stays `rolling out` while the platform applies and
health-checks it.

On a terminal a spinner on stderr shows the current phase. When stderr is not a
terminal (CI logs, a pipe), the output is plain lines with no control codes,
and a quiet phase is reported every 30 seconds
(`web: still building · 2m 30s`).

- **Message:** `-m "Fix the footer links"` describes the version in the
  console's deployment history: one line of at most 200 characters. Each
  upload also sends the name of its folder. A platform that does not record
  them yet gets the folder without them, and `deploy` says the message was
  not recorded.
- **Timeout:** `deploy` stops following a deployment after 20 minutes
  (`--timeout <minutes>` to change it). The deployment itself keeps running:
  the command prints its console page and exits with an error.
- **Ctrl+C** stops the CLI, not the deployment, and exits with code 130. The
  CLI says so and prints how to follow it: `ajs cloud status`,
  `ajs cloud logs <service> -f`, and the deployment's console page.
- `status` shows a deployment still on its way, for example
  `web  deploying (queued, position in queue: 1)` while it builds, or
  `web  deploying (rolling out)` once it is built.

## Output, languages and errors

`ajs cloud` follows the output contract of `ajs` and its plugins:

- **stdout carries results only**: tables (`status`), key/value lines
  (`whoami`), log lines, URLs (`open`, `deploy`), help and `--version`.
  Everything else (progress, warnings, errors, summaries, next steps) goes to
  stderr, so a result can be piped or captured.
- **Exit codes**: `0` success, `1` failure, `2` usage error (unknown command or
  option, invalid value, a question nobody can answer), `130` cancelled
  (Ctrl+C).
- **Errors** are printed once, as what failed, why, and how to fix it:

  ```
  ✖ You are not logged in
    → Run ajs cloud login, then run the command again
  ```

  `--verbose` adds the stack trace of the underlying failure.
- **Prompts** only appear on an interactive terminal. Without one (a pipe, CI),
  a command that would ask fails with exit code 2 and names the flags that
  answer it, such as `--yes`.
- **Global options**, before or after the command: `--json` (`-j`), `--yes`
  (`-y`), `--no-browser`, `--lang en|fr`, `--api-url`, `-q`/`--quiet` (results,
  warnings and errors only), `--verbose[=channels]` and `--no-color`. They read
  the same environment as `ajs`: `NO_COLOR`, `FORCE_COLOR`,
  `ANTELOPEJS_QUIET`, `ANTELOPEJS_VERBOSE` and `CI`. `ajs cloud help
  environment` lists them.
- **Languages**: the messages of the Cloud CLI are in English or French
  (`--lang`, else `LANG`). The texts shared with `ajs` (usage errors, help
  headings, the missing-flag error) stay in English.
- **`--json`** emits versioned JSON Lines on stdout
  (`{"version":1,"type":"deploy_event","data":{…}}`) and one JSON error on
  stderr (`{"version":1,"type":"error","error":{"code","message","status"}}`).
  Scripts should match on `type` and `error.code`: codes are stable, messages
  are not. The access token is never printed.
- **Text the CLI did not write**, such as a log line, a variable or a build
  step, is shown without colors, terminal codes or line breaks. `--json` keeps
  it whole: codes a terminal acts on are written as `\u` escapes.

`deploy --json` emits `deploy_started`, one `deploy_event` per progress event
from the API, then `deploy_succeeded` with `services`, `urls` and
`durationMs`. It can also emit `workspace_not_ready`/`workspace_ready`,
`deploy_files_left_out` (`service`, `envFiles`, `credentialFiles`),
`deploy_retrying` (a busy platform gets the upload once more, after at most
a minute), `deploy_failed`, `deploy_timeout` and `deploy_detached` (after
Ctrl+C).

## Sessions and endpoints

Credentials are stored with mode `0600` under the XDG config directory
(`~/.config/antelopejs/cloud.json`). The project mapping is stored in
`.antelope/cloud.json`. `logout` revokes the saved token on the platform, then
removes the session from this machine. When the platform does not confirm the
revocation, the session is still removed and the token stays valid until you
revoke it in the console, under Settings › Security.

`--api-url` takes precedence over `ANTELOPE_CLOUD_URL`. Login uses that endpoint
and binds the saved session to it. Other commands use the saved endpoint when
neither is set. If an override differs from the saved endpoint, they stop before
any API request with `api_url_mismatch`; run `ajs cloud login --api-url <url>`
to authenticate with the intended endpoint first. The CLI never moves the saved
token to the override endpoint.

Endpoint comparison normalizes URL host casing, default ports, and a trailing
slash, while preserving scheme and base path differences. For authenticated
commands, overrides must be HTTP(S) URLs without embedded credentials, query
strings, or fragments.

## Development

The API client is `@antelopejs/cloud-sdk`. The CLI depends on it as
`workspace:~`, so pnpm links `../sdk` in place of the published package, and
`pnpm run sdk` builds it.
`build` and `typecheck` run it first.

```sh
pnpm install     # from the repository root
pnpm run sdk     # before lint, which reads the SDK's types
pnpm test        # build, then node:test over test/
pnpm lint
pnpm typecheck
```

### Publishing

The package is published to the public npm registry as `@antelopejs/cloud`
(`publishConfig.access` is `public`) by the `Release` workflow, after the
`@antelopejs/cloud-sdk` version it depends on. The
[repository README](https://github.com/AntelopeJS/cloud-sdk#release) says how a
preview and a stable version are released.

`pnpm pack` shows what would be published: `dist/` (without source maps), this
README and `package.json`.

## Compatibility

<!-- antelopejs-docs-compat:start -->

| Package                 | Supported | Tested with |
| ----------------------- | --------- | ----------- |
| `@antelopejs/cloud-sdk` | `~0.3.1`  | `0.3.1`     |
| `@antelopejs/core`      | `~1.27.0` | `1.27.0`    |

<!-- antelopejs-docs-compat:end -->
