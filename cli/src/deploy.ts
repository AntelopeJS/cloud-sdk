import { resolve } from "node:path";
import {
  type CloudApi,
  CloudApiError,
  InvalidApiResponseError,
  type SourceLabels,
  type SseEvent,
} from "@antelopejs/cloud-sdk";
import { cloudApi } from "./api.js";
import {
  createSourceArchive,
  type UploadNotice,
  uploadNotice,
} from "./archive.js";
import {
  assertLinkInside,
  locateProjectRoot,
  readProjectConfig,
} from "./config.js";
import { consoleUrl } from "./console-urls.js";
import { failureSentence } from "./error-messages.js";
import { CliError } from "./errors.js";
import { createFirstDeployment } from "./first-deploy.js";
import { format, message } from "./i18n.js";
import { asInvoked } from "./invocation.js";
import { isServerFault } from "./network.js";
import { feedback, record } from "./output.js";
import { DeployProgress, progressData, TERMINAL_STATUSES } from "./progress.js";
import {
  backendsFirst,
  type Project,
  productionEnvironment,
  publicUrl,
  resolveServiceRoot,
  type Service,
  selectedServiceNames,
  serviceByName,
} from "./project.js";
import { linkedContext, session } from "./session.js";
import type {
  Credentials,
  DeployOptions,
  GlobalOptions,
  ProjectConfig,
  Runtime,
} from "./types.js";
import {
  folderNameOf,
  keepsUploadLabels,
  uploadMessageOf,
} from "./upload-labels.js";
import { timeoutOf } from "./validation.js";
import { ensureWorkspaceReady } from "./workspace.js";

/** Progress streams in a row that may close without telling anything, or on a message too long to read. */
const MAX_SILENT_STREAMS = 3;
const STREAM_RECONNECT_DELAY_MS = 1_000;
const SUCCEEDED = "succeeded";
const FAILED = "failed";
const HINT_GAP = 2;
const YES_FLAG = "--yes";
const UPLOADS_BUSY = "cloud.errors.builds.uploads_busy";
/** The longest wait a busy platform gets before the one more upload. */
const BUSY_WAIT_MAX_S = 60;
const SECOND_MS = 1000;

/** What `deploy` works on once the folder is linked and the workspace ready. */
interface DeployRun {
  runtime: Runtime;
  options: GlobalOptions;
  api: CloudApi;
  credentials: Credentials;
  root: string;
  config: ProjectConfig;
  project: Project;
  timeoutMs: number;
  /**
   * What each upload says of itself: `--message`, and its folder's name.
   * Null when the API would not keep them: the uploads go without them.
   */
  labels: { message: string | undefined } | null;
}

/** One deployment being followed. */
interface Followed {
  service: Service;
  deploymentId: string;
  progress: DeployProgress;
}

interface DeployedService {
  name: string;
  url: string | null;
}

/** The console page of a deployment; null for a session that has no console. */
function deploymentPage(run: DeployRun, followed: Followed): string | null {
  const origin = run.credentials.consoleUrl;
  if (origin === null) return null;
  return consoleUrl(origin, "deployment", {
    project: run.config.project,
    service: followed.service.id,
    deployment: followed.deploymentId,
  });
}

/**
 * Ctrl+C stops the CLI, not the deployment: say so, and how to find it
 * again, instead of exiting silently.
 */
function detach(run: DeployRun, followed: Followed): void {
  followed.progress.stop();
  const name = followed.service.name;
  const url = deploymentPage(run, followed);
  if (run.options.json) {
    record(run.runtime, "deploy_detached", {
      service: name,
      deploymentId: followed.deploymentId,
      url,
    });
    return;
  }
  const lang = run.options.lang;
  const hints: [string, string][] = [
    [asInvoked("ajs-cloud status"), message("detachedStatus", lang)],
    [asInvoked(`ajs-cloud logs ${name} -f`), message("detachedLogs", lang)],
  ];
  const width =
    Math.max(...hints.map(([command]) => command.length)) + HINT_GAP;
  run.runtime.ui.message("warn", message("detached", lang), {
    details: [
      ...hints.map(([command, hint]) => `${command.padEnd(width)}${hint}`),
      ...(url === null ? [] : [`${message("detachedConsole", lang)} ${url}`]),
    ],
  });
}

/**
 * Reads one progress stream until the deployment ends or the stream closes.
 * The status is null when the stream closed first — the server closes it on
 * its own restarts and on revoked access — or when a restarting server could
 * not open it. A stream cut at a message too long to read counts as silent:
 * the next one may start with that message again.
 */
async function readProgress(
  run: DeployRun,
  followed: Followed,
  signal: AbortSignal,
): Promise<{ status: string | null; isSilent: boolean }> {
  let isSilent = true;
  try {
    for await (const event of run.api.progress(followed.deploymentId, signal)) {
      isSilent = false;
      showEvent(run, followed, event);
      const status = progressData(event).status;
      if (status && TERMINAL_STATUSES.has(status)) return { status, isSilent };
      if (event.event === "error") break;
    }
  } catch (error) {
    const isRefused = error instanceof CloudApiError && !isServerFault(error);
    if (signal.aborted || isRefused) throw error;
    if (error instanceof InvalidApiResponseError) isSilent = true;
  }
  return { status: null, isSilent };
}

function showEvent(run: DeployRun, followed: Followed, event: SseEvent): void {
  followed.progress.update(event);
  if (!run.options.json) return;
  record(run.runtime, "deploy_event", {
    service: followed.service.name,
    event,
  });
}

/**
 * Follows a deployment to its end, reopening a stream that closed early, and
 * stops waiting — not the deployment — once `timeoutMs` has passed.
 */
async function follow(run: DeployRun, followed: Followed): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), run.timeoutMs);
  try {
    let silentStreams = 0;
    while (true) {
      const read = await readProgress(run, followed, controller.signal);
      if (read.status) return read.status;
      silentStreams = read.isSilent ? silentStreams + 1 : 0;
      if (silentStreams > MAX_SILENT_STREAMS)
        throw new CliError("deployment_stream_ended", followed.service.name);
      await run.runtime.sleep(STREAM_RECONNECT_DELAY_MS);
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
    throw timedOut(run, followed);
  } finally {
    clearTimeout(timer);
  }
}

function timedOut(run: DeployRun, followed: Followed): CliError {
  const summary = followed.progress.summary();
  followed.progress.stop();
  const url = deploymentPage(run, followed);
  const service = followed.service.name;
  if (run.options.json)
    record(run.runtime, "deploy_timeout", {
      service,
      deploymentId: followed.deploymentId,
      url,
    });
  return new CliError("deployment_timeout", {
    detail: service,
    details: url === null ? [summary] : [summary, url],
  });
}

/** Why a deployment failed, as `--json` records it and as a person reads it. */
interface FailureReason {
  recorded: string;
  told: string;
}

/**
 * Why a deployment failed, when the platform recorded it: the deployment's
 * own failure, else why its build failed, with a hint to retry when the
 * platform failed rather than the source. Never fatal.
 */
async function failureOf(
  run: DeployRun,
  deploymentId: string,
): Promise<FailureReason | null> {
  try {
    const { lang } = run.options;
    const detail = await run.api.readDeployment(deploymentId);
    if (detail.failure?.key) {
      const told = failureSentence(detail.failure, lang);
      return { recorded: detail.failure.key, told };
    }
    const reason = detail.builds?.find(
      (build) => build.failureReason,
    )?.failureReason;
    if (!reason) return null;
    const retry = reason.platform
      ? ` (${message("platformFailure", lang)})`
      : "";
    const told = `${reason.summary}${retry}`;
    return { recorded: told, told };
  } catch {
    return null;
  }
}

async function reportFailure(
  run: DeployRun,
  followed: Followed,
  status: string,
): Promise<CliError> {
  const reason =
    status === FAILED ? await failureOf(run, followed.deploymentId) : null;
  const url = deploymentPage(run, followed);
  const service = followed.service.name;
  if (run.options.json)
    record(run.runtime, "deploy_failed", {
      service,
      deploymentId: followed.deploymentId,
      status,
      reason: reason?.recorded ?? null,
      url,
    });
  const because = reason
    ? [`${message("failureReason", run.options.lang)} ${reason.told}`]
    : [];
  return new CliError(`deployment_${status}`, {
    detail: service,
    details: url === null ? because : [...because, url],
  });
}

/**
 * Sends a service's archive. A platform busy preparing other uploads refused
 * it before reading it, so it is sent once more after the wait the API asks
 * for, a minute at most.
 */
async function sendArchive(
  run: DeployRun,
  service: Service,
  archive: Buffer,
  labels: SourceLabels,
) {
  try {
    return await run.api.deploy(service.id, archive, labels);
  } catch (error) {
    if (!(error instanceof CloudApiError && error.code === UPLOADS_BUSY))
      throw error;
    const seconds = Math.min(
      BUSY_WAIT_MAX_S,
      error.retryAfterS ?? BUSY_WAIT_MAX_S,
    );
    feedback(run.runtime, run.options, {
      type: "deploy_retrying",
      data: { service: service.name, retryInS: seconds },
      level: "warn",
      text: format("uploadsBusy", run.options.lang, {
        service: service.name,
        seconds: String(seconds),
      }),
    });
    await run.runtime.sleep(seconds * SECOND_MS);
    return run.api.deploy(service.id, archive, labels);
  }
}

function noticeText(
  { envFiles, credentialFiles }: UploadNotice,
  service: string,
  lang: string | undefined,
): string {
  const files = envFiles.join(", ");
  const credentials = credentialFiles.join(", ");
  if (files === "")
    return format("credentialsRemoved", lang, { files: credentials });
  if (credentials === "")
    return format("envFilesLeftOut", lang, { files, service });
  return format("envFilesLeftOutCredentialsRemoved", lang, {
    files,
    credentialFiles: credentials,
    service,
  });
}

/** Says, before the upload, which env files it leaves out and which registry files lose their credentials. */
async function warnUploadNotice(
  run: DeployRun,
  service: string,
  sourceRoot: string,
): Promise<void> {
  const notice = await uploadNotice(sourceRoot);
  if (notice.envFiles.length === 0 && notice.credentialFiles.length === 0)
    return;
  feedback(run.runtime, run.options, {
    type: "deploy_files_left_out",
    data: { service, ...notice },
    level: "warn",
    text: noticeText(notice, service, run.options.lang),
  });
}

async function uploadAndFollow(
  run: DeployRun,
  service: Service,
  progress: DeployProgress,
): Promise<void> {
  if (!Object.hasOwn(run.config.services, service.name))
    throw new CliError("unknown_service", service.name);
  const { path, dockerfile } = run.config.services[service.name];
  const sourceRoot = await resolveServiceRoot(run.root, path);
  await warnUploadNotice(run, service.name, sourceRoot);
  const archive = await createSourceArchive(sourceRoot, dockerfile);
  const labels =
    run.labels === null
      ? {}
      : { folderName: folderNameOf(sourceRoot), message: run.labels.message };
  const receipt = await sendArchive(run, service, archive, labels).catch(
    (error: unknown) => {
      if (error instanceof InvalidApiResponseError)
        throw new CliError(error.code, { cause: error });
      throw error;
    },
  );
  const followed: Followed = {
    service,
    deploymentId: receipt.deploymentId,
    progress,
  };
  const stopListening = run.runtime.onInterrupt(() => detach(run, followed));
  progress.update({ event: "state", data: { status: receipt.status } });
  try {
    const status = await follow(run, followed);
    if (status !== SUCCEEDED) throw await reportFailure(run, followed, status);
  } finally {
    stopListening();
  }
}

/** Says which folder goes where before its upload: project, environment, service. */
function announceUpload(run: DeployRun, serviceName: string): void {
  if (run.options.json) {
    record(run.runtime, "deploy_started", { service: serviceName });
    return;
  }
  if (!Object.hasOwn(run.config.services, serviceName)) return;
  const environment = productionEnvironment(run.project).name;
  run.runtime.ui.message(
    "info",
    format("deployingFolder", run.options.lang, {
      folder: resolve(run.root, run.config.services[serviceName].path),
      target: `${run.project.slug}/${environment}/${serviceName}`,
    }),
  );
}

async function deployOne(
  run: DeployRun,
  serviceName: string,
): Promise<DeployedService> {
  const service = serviceByName(run.project, serviceName);
  announceUpload(run, serviceName);
  const progress = new DeployProgress(
    run.runtime,
    run.options,
    serviceName,
    run.runtime.now(),
  );
  progress.start();
  try {
    await uploadAndFollow(run, service, progress);
  } finally {
    progress.stop();
  }
  return { name: serviceName, url: publicUrl(service) };
}

/** Codes of a link found that the CLI does not work from. */
const REFUSED_LINKS = new Set(["project_link_foreign", "project_link_outside"]);

/**
 * The nearest linked folder. A link the CLI refuses stops the command, unless
 * `--project` says the folder deploys without it.
 */
async function nearestLink(
  runtime: Runtime,
  deployOptions: DeployOptions,
): Promise<string | null> {
  try {
    return await locateProjectRoot(runtime.cwd);
  } catch (error) {
    const isRefused =
      error instanceof CliError && REFUSED_LINKS.has(error.code);
    if (isRefused && deployOptions.project) return null;
    throw error;
  }
}

/**
 * Whether `deploy` works from the nearest link. A folder below it that is
 * none of its services' own, named with `--project`, is deployed on its own
 * instead: the first deployment links it, and the nearest link is then its.
 */
async function deploysFromLink(
  runtime: Runtime,
  deployOptions: DeployOptions,
): Promise<boolean> {
  const root = await nearestLink(runtime, deployOptions);
  if (root === null) return false;
  const cwd = resolve(runtime.cwd);
  if (!deployOptions.project || root === cwd) return true;
  const { services } = await readProjectConfig(root);
  return Object.values(services).some(
    (service) => resolve(root, service.path) === cwd,
  );
}

/**
 * The link `deploy` works from: the folder's own, or — for a folder never
 * linked — the one a first deployment creates along with the project. Either
 * way the workspace must be able to build before anything is created or
 * uploaded.
 */
async function prepare(
  runtime: Runtime,
  options: GlobalOptions,
  deployOptions: DeployOptions,
  requested?: string,
) {
  const credentials = await session(runtime, options);
  const linked = (await deploysFromLink(runtime, deployOptions))
    ? await linkedContext(runtime, options, credentials)
    : null;
  if (linked) {
    await ensureWorkspaceReady(runtime, options, linked.api);
    return { ...linked, requested };
  }
  await assertLinkInside(runtime.cwd);
  const api = cloudApi(credentials);
  const prompter = runtime.prompter({
    command: asInvoked("ajs-cloud deploy"),
    acceptsDefaults: options.yes === true,
    defaultsFlag: YES_FLAG,
  });
  const created = await createFirstDeployment(
    { runtime, options, deployOptions, api, credentials, prompter },
    requested,
  );
  if (!created) return null;
  return { ...created, credentials, api, requested: created.service };
}

function succeeded(
  run: DeployRun,
  deployed: DeployedService[],
  durationMs: number,
): void {
  const names = deployed.map((service) => service.name);
  const urls = Object.fromEntries(
    deployed.map((item) => [item.name, item.url]),
  );
  if (run.options.json) {
    record(run.runtime, "deploy_succeeded", {
      services: names,
      urls,
      durationMs,
    });
    return;
  }
  const lang = run.options.lang;
  const [first] = names;
  run.runtime.ui.summary({
    headline: `${message("deployed", lang)} ${names.join(", ")}`,
    durationMs,
    nextSteps: [
      {
        command: asInvoked("ajs-cloud status"),
        description: message("detachedStatus", lang),
      },
      {
        command: asInvoked(`ajs-cloud logs ${first} -f`),
        description: message("detachedLogs", lang),
      },
    ],
  });
  deployed.forEach((item) => {
    if (item.url) run.runtime.ui.value(item.url);
  });
}

export async function deploy(
  runtime: Runtime,
  options: GlobalOptions,
  requested?: string,
  deployOptions: DeployOptions = {},
): Promise<void> {
  const timeoutMs = timeoutOf(deployOptions.timeout);
  const uploadMessage = uploadMessageOf(deployOptions.message);
  const target = await prepare(runtime, options, deployOptions, requested);
  if (!target) return;
  const startedAt = runtime.now();
  const projectRead = target.api.readProject(target.config.project);
  projectRead.catch(() => undefined);
  const keepsLabels = await keepsUploadLabels(target.api);
  if (uploadMessage && !keepsLabels)
    feedback(runtime, options, {
      type: "deploy_message_unrecorded",
      data: { message: uploadMessage },
      level: "warn",
      text: message("messageUnrecorded", options.lang),
    });
  const run: DeployRun = {
    runtime,
    options,
    timeoutMs,
    labels: keepsLabels ? { message: uploadMessage } : null,
    api: target.api,
    credentials: target.credentials,
    root: target.root,
    config: target.config,
    project: await projectRead,
  };
  const names = backendsFirst(
    run.project,
    selectedServiceNames(run.config, run.root, runtime.cwd, target.requested),
  );
  const deployed: DeployedService[] = [];
  for (const name of names) deployed.push(await deployOne(run, name));
  succeeded(run, deployed, runtime.now() - startedAt);
}
