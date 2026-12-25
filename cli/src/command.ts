import { createRequire } from "node:module";
import {
  formatExamples,
  type HelpExample,
  helpTextWidth,
  unbreakable,
  wrapText,
} from "@antelopejs/core/cli";
import { Command, Option } from "commander";
import {
  actions,
  globals,
  invoked,
  withInvokedExamples,
} from "./command-kit.js";
import { DEFAULT_DEPLOY_TIMEOUT_MINUTES } from "./constants.js";
import { isRecord, isString } from "./guards.js";
import { applyCloudHelp, ENVIRONMENT_TOPIC } from "./help.js";
import { language } from "./i18n.js";
import { asInvoked } from "./invocation.js";
import { printableRuntime } from "./printable.js";
import { defaultRuntime } from "./runtime.js";
import { servicesCommand } from "./services-command.js";
import type {
  DeployOptions,
  EnvSetOptions,
  LinkOptions,
  LogsOptions,
  Runtime,
} from "./types.js";
import {
  validateDeployArguments,
  validateEnvArguments,
  validateLinkOptions,
} from "./validation.js";

const DESCRIPTION = "Deploy and operate AntelopeJS Cloud projects";

interface PackageManifest {
  version: string;
}

function isPackageManifest(value: unknown): value is PackageManifest {
  return isRecord(value) && isString(value.version);
}

/** Read through the package's own name, so it works from any build folder. */
function packageVersion(): string {
  const require = createRequire(import.meta.url);
  const manifest: unknown = require("@antelopejs/cloud/package.json");
  if (!isPackageManifest(manifest)) {
    throw new Error("@antelopejs/cloud/package.json has no version");
  }
  return manifest.version;
}

function invokedExamples(examples: HelpExample[], width: number): string {
  return formatExamples(invoked(examples), width);
}

const ROOT_EXAMPLES: HelpExample[] = [
  { description: "Log in once, with your browser", command: "ajs-cloud login" },
  {
    description:
      "Deploy the current folder; the first deploy creates the project",
    command: "ajs-cloud deploy",
  },
  {
    description: "Deploy from CI, without any prompt",
    command: "ajs-cloud deploy --yes --project my-app --port 8080",
  },
  {
    description: "Follow the logs of a service",
    command: "ajs-cloud logs web -f",
  },
];

function describeHelpFooter(width: number): string {
  const pointer =
    `Run ${unbreakable(asInvoked("ajs-cloud <command> --help"))} for its options and examples, and ` +
    `${unbreakable(asInvoked(`ajs-cloud help ${ENVIRONMENT_TOPIC}`))} for the variables read from the environment.`;
  return [
    "",
    invokedExamples(ROOT_EXAMPLES, width),
    "",
    ...wrapText(pointer, width),
  ].join("\n");
}

function loginCommand(runtime: Runtime): Command {
  const command = new Command("login")
    .summary("Log in with your browser")
    .description(
      "Log in with your browser and save the session on this machine. The page to approve is printed, and opened unless --no-browser is given or nobody is at the terminal.",
    )
    .action(async (_, self: Command) => {
      const options = globals(self);
      await (await actions(options)).login(runtime, options);
    });
  return withInvokedExamples(command, [
    { description: "Log in to AntelopeJS Cloud", command: "ajs-cloud login" },
    {
      description: "Log in to another endpoint",
      command: "ajs-cloud login --api-url https://api.example.test",
    },
  ]);
}

function logoutCommand(runtime: Runtime): Command {
  return new Command("logout")
    .summary("Forget the saved session")
    .description("Forget the session saved on this machine.")
    .action(async (_, self: Command) => {
      const options = globals(self);
      await (await actions(options)).logout(runtime, options);
    });
}

function whoamiCommand(runtime: Runtime): Command {
  return new Command("whoami")
    .summary("Show the workspace you are logged in to")
    .description(
      "Show the workspace, API and console you are logged in to, and check that the platform still accepts the session.",
    )
    .action(async (_, self: Command) => {
      const options = globals(self);
      await (await actions(options)).whoami(runtime, options);
    });
}

function deployCommand(runtime: Runtime): Command {
  const command = new Command("deploy")
    .argument(
      "[service]",
      "Service to deploy (default: the services of this folder)",
    )
    .summary("Deploy this folder")
    .description(
      "Upload the linked services and follow their deployment until they are live. In a folder that is not linked yet, create the project and its service first, after showing the plan.",
    )
    .option(
      "--project <name>",
      "Project to create, or to deploy to, when the folder has no link of its own: in a folder inside a linked one, deploy it as its own service",
    )
    .option("--region <region>", "Region of a project created by deploy")
    .option(
      "--port <port>",
      "Port the app listens on, for a service created by deploy",
    )
    .option(
      "--timeout <minutes>",
      `Stop following a deployment after this long (default: ${DEFAULT_DEPLOY_TIMEOUT_MINUTES})`,
    )
    .option(
      "-m, --message <text>",
      "One line on what this version changes, shown in the deployment history (200 characters at most)",
    )
    .action(
      async (
        service: string | undefined,
        deployOptions: DeployOptions,
        self: Command,
      ) => {
        const options = globals(self);
        validateDeployArguments(service, deployOptions);
        await (
          await actions(options)
        ).deploy(runtime, options, service, deployOptions);
      },
    );
  return withInvokedExamples(command, [
    {
      description: "Deploy every service of the linked folder",
      command: "ajs-cloud deploy",
    },
    { description: "Deploy one service", command: "ajs-cloud deploy api" },
    {
      description: "First deploy from CI: no prompt, explicit names",
      command: "ajs-cloud deploy --yes --project my-app --port 8080",
    },
  ]);
}

function linkCommand(runtime: Runtime): Command {
  const command = new Command("link")
    .argument("<project>", "Name of the project to link")
    .summary("Link this folder to an existing project")
    .description(
      "Link this folder to an existing project, so deploy, status and logs work on it. Without --service, the api and app services of a starter are mapped to apps/api and apps/app.",
    )
    .option(
      "--service <name=path>",
      "Map a service to a source folder; repeat it for each service",
      collect,
      [],
    )
    .option(
      "--dockerfile <name=path>",
      "Build a service with this Dockerfile, relative to its folder, instead of the folder's own",
      collect,
      [],
    )
    .option(
      "--root <name=folder>",
      "Build a repository service from this folder of its repository, instead of the repository root; set on the service when the folder is linked",
      collect,
      [],
    )
    .option(
      "--shared <name=path>",
      "Rebuild a repository service built from a folder when a push touches this path too, such as a shared package or the lockfile; repeat it for each path",
      collect,
      [],
    )
    .action(
      async (project: string, linkOptions: LinkOptions, self: Command) => {
        const options = globals(self);
        validateLinkOptions(linkOptions);
        await (
          await actions(options)
        ).link(runtime, options, project, linkOptions);
      },
    );
  return withInvokedExamples(command, [
    {
      description: "Link a monorepo with two services",
      command:
        "ajs-cloud link my-project --service api=apps/api --service app=apps/app",
    },
    {
      description: "Build two services from the same folder",
      command:
        "ajs-cloud link my-project --service web=. --service frontend=. --dockerfile frontend=frontend.Dockerfile",
    },
    {
      description:
        "Build a repository service from one folder of a monorepo, rebuilt when a shared package changes",
      command:
        "ajs-cloud link my-project --service web=apps/web --root web=apps/web --shared web=packages/ui",
    },
  ]);
}

function envListCommand(runtime: Runtime): Command {
  return new Command("list")
    .argument(
      "[service]",
      "Service whose variables to list (default: every service)",
    )
    .summary("List the variables")
    .description(
      "List the variables of the linked project's services: the value of a visible one, (secret) for a secret, the service a wired one follows, and whether the builds get it too.",
    )
    .action(async (service: string | undefined, _, self: Command) => {
      const options = globals(self);
      validateEnvArguments(service);
      await (await actions(options)).envList(runtime, options, service);
    });
}

function envSetCommand(runtime: Runtime): Command {
  return new Command("set")
    .argument("<service>", "Service the variable is set on")
    .argument("<KEY[=value]>", "The variable and its value")
    .summary("Set a variable")
    .description(
      "Set a variable of a service: created as a secret unless --plain is given, kept as it is when the service already holds it. With the name alone, the value is read from standard input, as in `STRIPE_KEY < stripe-key.txt`, or asked for at a terminal without being shown: it stays out of the shell history and the process list. The next deployment reads it. With --build-time, a visible value also reaches the service's builds as a Docker build argument, for a value the framework bakes into the bundle (NEXT_PUBLIC_*, VITE_*): that value is public, written into the image where anyone who can pull it reads it.",
    )
    .option(
      "--plain",
      "Create the variable with a value that can be read back, not as a secret",
    )
    .option(
      "--build-time",
      "Also hand the variable to the builds as a build argument: implies --plain, and the value is public",
    )
    .option("--no-build-time", "Stop handing the variable to the builds")
    .action(
      async (
        service: string,
        assignment: string,
        setOptions: EnvSetOptions,
        self: Command,
      ) => {
        const options = globals(self);
        validateEnvArguments(service, assignment, setOptions);
        await (
          await actions(options)
        ).envSet(runtime, options, service, assignment, setOptions);
      },
    );
}

function envUnsetCommand(runtime: Runtime): Command {
  return new Command("unset")
    .argument("<service>", "Service holding the variable")
    .argument("<KEY>", "The variable to remove")
    .summary("Remove a variable")
    .description(
      "Remove a variable of a service, a wired one included. The next deployment no longer has it.",
    )
    .action(async (service: string, key: string, _, self: Command) => {
      const options = globals(self);
      validateEnvArguments(service);
      await (await actions(options)).envUnset(runtime, options, service, key);
    });
}

function envCommand(runtime: Runtime): Command {
  const command = new Command("env")
    .summary("Read and set the variables of a service")
    .description(
      "Read and set the environment variables of the linked project's services, in its production environment. A value is a secret unless --plain says otherwise; a variable set with --build-time also reaches the builds, where its value is public.",
    )
    .addCommand(envListCommand(runtime))
    .addCommand(envSetCommand(runtime))
    .addCommand(envUnsetCommand(runtime));
  return withInvokedExamples(command, [
    {
      description: "List the variables of every service",
      command: "ajs-cloud env list",
    },
    {
      description: "Set a secret, asked for without being shown",
      command: "ajs-cloud env set api STRIPE_KEY",
    },
    {
      description: "Set a visible value",
      command: "ajs-cloud env set api LOG_LEVEL=info --plain",
    },
    {
      description: "Bake a public value into the builds of a Next.js app",
      command:
        "ajs-cloud env set web NEXT_PUBLIC_SITE_URL=https://shop.example --build-time",
    },
    {
      description: "Remove a variable",
      command: "ajs-cloud env unset api LOG_LEVEL",
    },
  ]);
}

function statusCommand(runtime: Runtime): Command {
  return new Command("status")
    .summary("Show the state of each service")
    .description(
      "Show the state of each service of the linked project, the deployment on its way if any, and its public URL.",
    )
    .action(async (_, self: Command) => {
      const options = globals(self);
      await (await actions(options)).status(runtime, options);
    });
}

function openCommand(runtime: Runtime): Command {
  return new Command("open")
    .argument("[service]", "Service whose public URL to open")
    .summary("Open the project in the console")
    .description(
      "Print the console page of the linked project, or the public URL of a service, and open it in the browser.",
    )
    .action(async (service: string | undefined, _, self: Command) => {
      const options = globals(self);
      await (await actions(options)).open(runtime, options, service);
    });
}

function logsCommand(runtime: Runtime): Command {
  const command = new Command("logs")
    .argument("<service>", "Service whose logs to print")
    .summary("Print the logs of a service")
    .description(
      "Print the logs of a service from the last hour, or keep streaming new lines with -f. Lines go to stdout, one per log entry.",
    )
    .option("-f, --follow", "Keep streaming new log lines")
    .action(
      async (service: string, logsOptions: LogsOptions, self: Command) => {
        const options = globals(self);
        await (
          await actions(options)
        ).logs(runtime, options, service, logsOptions);
      },
    );
  return withInvokedExamples(command, [
    { description: "The last hour of logs", command: "ajs-cloud logs web" },
    { description: "Follow new lines", command: "ajs-cloud logs web -f" },
  ]);
}

function revisionsCommand(runtime: Runtime): Command {
  const command = new Command("revisions")
    .argument("<service>", "Service whose revisions to list")
    .summary("List the revisions of a service")
    .description(
      "List the revisions of a service, newest first: the id rollback takes, the number, when it was created, the commit built, and whether it is the current one or one rollback accepts.",
    )
    .action(async (service: string, _, self: Command) => {
      const options = globals(self);
      await (await actions(options)).revisions(runtime, options, service);
    });
  return withInvokedExamples(command, [
    { description: "The revisions of web", command: "ajs-cloud revisions web" },
  ]);
}

function rollbackCommand(runtime: Runtime): Command {
  const command = new Command("rollback")
    .argument("<service>", "Service to roll back")
    .argument(
      "[revision]",
      "Revision id to roll back to, as revisions lists it (default: the previous one)",
    )
    .summary("Roll a service back to an earlier revision")
    .description(
      "Roll a service back to its previous revision, or to the given one, after a confirmation that --yes answers.",
    )
    .action(
      async (
        service: string,
        revision: string | undefined,
        _,
        self: Command,
      ) => {
        const options = globals(self);
        await (
          await actions(options)
        ).rollback(runtime, options, service, revision);
      },
    );
  return withInvokedExamples(command, [
    {
      description: "Back to the previous revision",
      command: "ajs-cloud rollback web",
    },
    {
      description: "Without the confirmation (CI)",
      command: "ajs-cloud rollback web --yes",
    },
    {
      description: "Back to a revision that revisions listed",
      command: "ajs-cloud rollback web <revision-id>",
    },
  ]);
}

/** Every command, in the order the help lists them. */
const COMMANDS = [
  loginCommand,
  logoutCommand,
  whoamiCommand,
  deployCommand,
  linkCommand,
  envCommand,
  servicesCommand,
  statusCommand,
  openCommand,
  logsCommand,
  revisionsCommand,
  rollbackCommand,
];

/**
 * Options shared with `ajs` itself. The core output module reads them from
 * the command line and the environment; they are declared so that Commander
 * accepts them before and after a command name.
 */
function addOutputOptions(cloud: Command): void {
  cloud
    .option(
      "-q, --quiet",
      "Print only results, warnings and errors (also ANTELOPEJS_QUIET=1)",
    )
    .option(
      "--verbose [=channels]",
      "Show stack traces and full output (also ANTELOPEJS_VERBOSE)",
    )
    .option("--no-color", "Disable colors (also NO_COLOR=1)");
}

export function createCloudCommand(
  runtime: Runtime = defaultRuntime(),
): Command {
  const version = packageVersion();
  const cloud = new Command("cloud")
    .summary(DESCRIPTION)
    .version(version, "-v, --version", "Print the version")
    .addOption(
      new Option("--api-url <url>", "Cloud API URL").env("ANTELOPE_CLOUD_URL"),
    )
    .addOption(
      new Option(
        "--token <token>",
        "Access token used instead of the saved session",
      ).env("ANTELOPE_CLOUD_TOKEN"),
    )
    .option(
      "-j, --json",
      "Print versioned JSON Lines on stdout instead of text",
    )
    .option("-y, --yes", "Accept the defaults and confirm: never prompt")
    .option("--no-browser", "Print links without opening them in a browser")
    .addOption(
      new Option("--lang <language>", "Language of the messages")
        .choices(["en", "fr"])
        .default(language(process.env.LANG), "from LANG"),
    );
  addOutputOptions(cloud);
  cloud
    .addHelpText(
      "before",
      () =>
        `${cloud.name()} ${version}${runtime.ui.symbols.separator}${DESCRIPTION}\n`,
    )
    .addHelpText("after", (context) =>
      describeHelpFooter(helpTextWidth(context)),
    );
  const shown = printableRuntime(runtime);
  for (const command of COMMANDS) cloud.addCommand(command(shown));
  applyCloudHelp(cloud);
  return cloud;
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

export function mountCloudCommand(
  program: Command,
  runtime?: Runtime,
): Command {
  return program.addCommand(createCloudCommand(runtime));
}
