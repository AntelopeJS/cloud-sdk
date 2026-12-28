import type { components } from "@antelopejs/cloud-sdk";
import {
  CloudApiError,
  InvalidApiResponseError,
} from "@antelopejs/cloud-sdk/errors";
import {
  type CliProblem,
  CliError as CoreCliError,
  USAGE_EXIT_CODE,
} from "@antelopejs/core/cli";
import { CliError } from "./errors.js";
import { isRecord, isString } from "./guards.js";
import { language } from "./i18n.js";
import { asInvoked } from "./invocation.js";
import { isFetchFailure, NETWORK_ERROR, networkCause } from "./network.js";
import { PROBLEM_TEXTS, type ProblemText } from "./problems.js";

type DeploymentFailure = NonNullable<
  components["schemas"]["DeploymentDetail"]["failure"]
>;

/** A `{name}` a problem text is filled at: `{detail}`, or a refusal's value. */
const PLACEHOLDER_PATTERN = /\{(\w+)\}/g;
const FALLBACK_CODE = "cli_error";
/** The SDK's code of a refusal that names none: its message is what the API said. */
const UNNAMED_REFUSAL = "api_error";
const USAGE_ERROR_CODE = "usage_error";
/** Codes of the failures the core output module raises, by error name. */
const CORE_ERROR_CODES = new Map([
  ["NeedsInputError", "needs_input"],
  ["CancelledError", "cancelled"],
]);
const UNAUTHORIZED_STATUS = 401;
const FORBIDDEN_STATUS = 403;
const CONFLICT_STATUS = 409;
const PAYLOAD_TOO_LARGE_STATUS = 413;
const TOO_MANY_REQUESTS_STATUS = 429;
const SERVER_ERROR_STATUS = 500;
const QUOTA_ERROR_PREFIX = "cloud.errors.limits.";
const MISSING_CAPABILITY = "cloud.errors.access.missing_capability";
const DEPLOY_ACTION = "deploy";

/**
 * Failures of the command line itself: nothing was attempted, and the run
 * exits with the usage code, as a mistyped option does.
 */
const USAGE_CODES = new Set([
  "invalid_api_url",
  "invalid_timeout",
  "invalid_upload_message",
  "invalid_port",
  "invalid_project_slug",
  "invalid_service_name",
  "invalid_service_path",
  "invalid_service_dockerfile",
  "invalid_variable_assignment",
  "variable_value_missing",
  "variable_name_missing",
  "invalid_build_time_name",
  "invalid_build_time_value",
  "invalid_service_root",
  "invalid_service_shared_path",
  "invalid_maintenance_day",
  "invalid_maintenance_start",
  "invalid_maintenance_hours",
  "invalid_maintenance_zone",
  "service_path_left_out",
  "service_path_outside_project",
  "unknown_region",
]);

/** API refusals the CLI can meet, told in the user's words. */
const API_PROBLEMS = new Map<string, string>([
  ["cloud.errors.projects.invalid_slug", "api.invalidSlug"],
  ["cloud.errors.projects.slug_taken", "api.slugTaken"],
  ["cloud.errors.limits.projects_per_workspace", "api.projectLimit"],
  ["cloud.errors.limits.services_per_environment", "api.serviceLimit"],
  ["cloud.errors.limits.hostnames_per_tenant", "api.hostnameLimit"],
  ["cloud.errors.settings.invalid_service_name", "api.invalidServiceName"],
  ["cloud.errors.settings.service_name_taken", "api.serviceNameTaken"],
  ["cloud.errors.settings.invalid_root_path", "api.invalidRootPath"],
  ["cloud.errors.settings.invalid_shared_paths", "api.invalidSharedPaths"],
  ["cloud.errors.settings.not_a_repository_source", "api.notARepositorySource"],
  ["cloud.errors.builds.unsupported_source_archive", "api.unreadableSource"],
  ["cloud.errors.builds.invalid_upload_message", "invalid_upload_message"],
  ["cloud.errors.builds.no_build_recipe", "api.unbuildable"],
  ["cloud.errors.builds.missing_start_script", "api.missingStartScript"],
  ["cloud.errors.builds.monorepo_unsupported", "api.monorepoUnsupported"],
  [
    "cloud.errors.builds.monorepo_unsupported_upload",
    "api.monorepoUploadUnsupported",
  ],
  [
    "cloud.errors.builds.workspace_dependencies_unsupported_upload",
    "api.workspaceDependenciesUploadUnsupported",
  ],
  ["cloud.errors.builds.source_too_large_upload", "api.expandedUploadTooLarge"],
  ["cloud.errors.builds.uploads_busy", "api.uploadsBusy"],
  ["cloud.errors.builds.upload_stalled", "api.uploadStalled"],
  [
    "cloud.errors.builds.node_version_unsupported",
    "api.nodeVersionUnsupported",
  ],
  ["cloud.errors.builds.source_too_large", "api.sourceTooLarge"],
  ["cloud.errors.builds.invalid_upload", "api.invalidUpload"],
  ["cloud.errors.limits.upload_bytes", "api.uploadLimit"],
  ["cloud.errors.builds.submodules_unsupported", "api.submodulesUnsupported"],
  ["cloud.errors.builds.lfs_unsupported", "api.lfsUnsupported"],
  ["cloud.errors.settings.plain_variable_limit", "api.plainVariableLimit"],
  ["cloud.errors.settings.plain_value_too_long", "api.plainValueTooLong"],
  ["cloud.errors.settings.entry.build_time_secret", "api.buildTimeSecret"],
  ["cloud.errors.settings.entry.build_time_name", "api.buildTimeName"],
  ["cloud.errors.settings.entry.build_time_value", "api.buildTimeValue"],
  ["cloud.errors.settings.build_time_limit", "api.buildTimeLimit"],
  ["cloud.errors.settings.unknown_variable", "api.unknownVariable"],
  ["cloud.errors.settings.entry.reference_key", "api.wiredVariable"],
  ["cloud.errors.settings.entry.invalid_key", "api.invalidVariableKey"],
  ["cloud.errors.settings.entry.empty_value", "api.emptyVariableValue"],
  [
    "cloud.errors.settings.invalid_maintenance_window",
    "api.invalidMaintenanceWindow",
  ],
  ["cloud.errors.settings.unknown_time_zone", "api.unknownTimeZone"],
  [
    "cloud.errors.settings.maintenance_window_owner_only",
    "api.maintenanceOwnerOnly",
  ],
  [
    "cloud.errors.settings.maintenance_window_plan_locked",
    "api.maintenancePlanLocked",
  ],
  ["cloud.errors.infra.unavailable", "api.infraUnavailable"],
  ["cloud.errors.workspace.not_ready", "api.workspaceNotReady"],
  ["cloud.errors.project.unknown_project", "api.projectGone"],
  ["cloud.errors.services.not_found", "api.serviceGone"],
  ["cloud.errors.deploy.deployment_in_progress", "api.deploymentInProgress"],
  ["cloud.errors.deploy.nothing_deployed", "api.nothingDeployed"],
  ["cloud.errors.deploy.blue_green_requires_tier", "api.plan"],
  ["cloud.errors.settings.drains_not_in_plan", "api.plan"],
  ["plan_required", "api.plan"],
  ["cloud.errors.settings.unknown_service", "api.unknownService"],
  ["cloud.errors.settings.entry.invalid_value", "api.variableValueTooLong"],
  ["cloud.errors.services.app_name_taken", "api.appNameTaken"],
  ["cloud.errors.infra.rejected", "api.infraRejected"],
  ["cloud.errors.builds.library_package", "api.libraryPackage"],
  ["cloud.errors.builds.missing_port", "api.missingPort"],
  ["cloud.errors.builds.not_upload_source", "api.notAnUploadSource"],
  ["cloud.errors.builds.quota_exhausted", "api.buildQuotaExhausted"],
  ["cloud.errors.builds.submit_rejected", "api.buildRefused"],
  ["cloud.errors.builds.submit_timed_out", "api.buildTimedOut"],
  ["cloud.errors.builds.workflow_missing", "api.buildLost"],
  ["cloud.errors.builds.settlement_failed", "api.imageNotDeployed"],
  ["cloud.errors.deploy.revision_not_found", "api.revisionNotFound"],
  ["cloud.errors.deploy.rollback_target_is_desired", "api.revisionIsCurrent"],
  ["cloud.errors.deploy.revision_not_replayable", "api.revisionNotReplayable"],
]);

/** Values a problem text is filled with, by placeholder name. */
type ProblemValues = Readonly<Record<string, string>>;

function fill(text: string, values: ProblemValues): string {
  return asInvoked(text).replace(
    PLACEHOLDER_PATTERN,
    (placeholder, name: string) =>
      Object.hasOwn(values, name) ? values[name] : placeholder,
  );
}

function problemOf(
  key: string,
  lang: string | undefined,
  values: ProblemValues = {},
): CliProblem {
  const texts = PROBLEM_TEXTS[language(lang)];
  const text: ProblemText = Object.hasOwn(texts, key)
    ? texts[key]
    : { title: key };
  const filled = { detail: "", ...values };
  return {
    title: fill(text.title, filled),
    reason: text.reason === undefined ? undefined : fill(text.reason, filled),
    fixes: text.fixes?.map((fix) => fill(fix, filled)),
  };
}

function isQuota(error: CloudApiError): boolean {
  return (
    error.status === TOO_MANY_REQUESTS_STATUS ||
    (error.status === CONFLICT_STATUS &&
      error.code.startsWith(QUOTA_ERROR_PREFIX))
  );
}

/** A 403 naming the deploy right, which a member who sees the service lacks. */
function isMissingDeployRight(error: CloudApiError): boolean {
  return (
    error.code === MISSING_CAPABILITY &&
    Object.hasOwn(error.params, "permission") &&
    error.params.permission.endsWith(DEPLOY_ACTION)
  );
}

/** The problem key of an API refusal, from its code first, then its status. */
function apiProblemKey(error: CloudApiError): string {
  const known = API_PROBLEMS.get(error.code);
  if (known === "api.uploadLimit" && Object.hasOwn(error.params, "limit"))
    return "api.uploadOverLimit";
  if (known) return known;
  if (isMissingDeployRight(error)) return "api.deployRight";
  if (error.status === PAYLOAD_TOO_LARGE_STATUS) return "api.archiveTooLarge";
  if (error.status === UNAUTHORIZED_STATUS) return "api.sessionExpired";
  if (error.status === FORBIDDEN_STATUS) return "api.permission";
  if (isQuota(error)) return "api.quota";
  if (error.status >= SERVER_ERROR_STATUS) return "api.serverError";
  return "api.refused";
}

/**
 * An API refusal, its code, or the text it has instead, and its status kept
 * for support. A refusal's values, such as the Node.js versions the platform
 * builds, fill its text.
 */
export function describeApiError(
  error: CloudApiError,
  lang?: string,
): CliProblem {
  const said =
    error.code === UNNAMED_REFUSAL ? error.message.trim() : error.code;
  return {
    ...problemOf(apiProblemKey(error), lang, error.params),
    details: [`${said} (HTTP ${error.status})`],
  };
}

/** A raw network failure, from a request made outside the API client. */
function describeNetworkError(error: Error, lang?: string): CliProblem {
  const cause = networkCause(error);
  return {
    ...problemOf(NETWORK_ERROR, lang),
    reason: undefined,
    details: cause ? [cause] : undefined,
  };
}

function describeCliError(error: CliError, lang?: string): CliProblem {
  const problem = problemOf(error.code, lang, {
    ...error.values,
    detail: error.detail ?? "",
  });
  return {
    ...problem,
    details: error.details.length ? error.details : undefined,
    exitCode: USAGE_CODES.has(error.code) ? USAGE_EXIT_CODE : undefined,
  };
}

/**
 * The problem a person reads for any failure the Cloud CLI explains: its
 * own failures, API refusals, answers it cannot read and network failures.
 * Undefined for the rest, which the core error boundary describes.
 */
export function describeFailure(
  cause: unknown,
  lang?: string,
): CliProblem | undefined {
  if (cause instanceof CloudApiError) return describeApiError(cause, lang);
  if (cause instanceof CliError) return describeCliError(cause, lang);
  if (cause instanceof InvalidApiResponseError)
    return problemOf(cause.code, lang);
  if (isFetchFailure(cause)) return describeNetworkError(cause, lang);
  return undefined;
}

/** The problem of any failure, for `--json` output. */
export function problemOfAny(cause: unknown, lang?: string): CliProblem {
  if (cause instanceof CoreCliError) return cause.problem;
  const described = describeFailure(cause, lang);
  if (described) return described;
  return { title: cause instanceof Error ? cause.message : String(cause) };
}

/** The one line a problem is told in: its title, then its reason. */
export function problemSentence(problem: CliProblem): string {
  return [problem.title, problem.reason].filter(Boolean).join(". ");
}

/**
 * Why a deployment failed, from the failure the platform recorded: the
 * sentence of the refusal it names, or its key when it has no text.
 */
export function failureSentence(
  { key, params = {} }: DeploymentFailure,
  lang?: string,
): string {
  const known = API_PROBLEMS.get(key);
  if (known === undefined) return key;
  const values = Object.fromEntries(
    Object.entries(params).map(([name, value]) => [name, String(value)]),
  );
  return problemSentence(problemOf(known, lang, values));
}

/** The stable code scripts match on in `--json` mode. */
export function errorCode(cause: unknown): string {
  if (cause instanceof CloudApiError || cause instanceof CliError)
    return cause.code;
  if (isFetchFailure(cause)) return NETWORK_ERROR;
  const named = cause instanceof Error && CORE_ERROR_CODES.get(cause.name);
  if (named) return named;
  if (cause instanceof CoreCliError && cause.exitCode === USAGE_EXIT_CODE)
    return USAGE_ERROR_CODE;
  return isRecord(cause) && isString(cause.code) ? cause.code : FALLBACK_CODE;
}

/** The HTTP status of an API refusal, null for local failures. */
export function errorStatus(cause: unknown): number | null {
  return cause instanceof CloudApiError ? cause.status : null;
}
