import {
  type CloudApi,
  CloudApiError,
  InvalidApiResponseError,
} from "@antelopejs/cloud-sdk";
import { CliError } from "./errors.js";
import { isRecord, isString } from "./guards.js";
import { type MessageKey, message } from "./i18n.js";
import { isNetworkFailure, isServerFault } from "./network.js";
import { result } from "./output.js";
import { printableLines } from "./printable.js";
import { serviceByName } from "./project.js";
import { linkedContext } from "./session.js";
import type { GlobalOptions, LogsOptions, Runtime } from "./types.js";

const MAX_LOG_RECONNECT_DELAY_MS = 5_000;
const INITIAL_LOG_RECONNECT_DELAY_MS = 250;

/**
 * Every live stream slot is taken. Refusing a follow that was already live,
 * it is usually the slot that follow held on a replica that just stopped,
 * given back moments later: waited out from one second to thirty, each wait
 * drawn from the backoff's second half so the follows one replica dropped do
 * not all come back at once. Refusing a follow that never opened, it is the
 * answer.
 */
const TOO_MANY_REQUESTS_STATUS = 429;
const INITIAL_REFUSAL_DELAY_MS = 1_000;
const MAX_REFUSAL_DELAY_MS = 30_000;

const FINAL_LINE_BREAK = /\r?\n$/;
const CONTINUATION = "  ";

export interface LogData {
  at: string;
  level: string;
  message: string;
  instance: string | null;
}

/** What one read of the log stream is for, and how far it got. */
interface LogRead {
  runtime: Runtime;
  options: GlobalOptions;
  api: CloudApi;
  serviceId: string;
  serviceName: string;
  follow: boolean;
  /** The last line printed: kept when the stream breaks, so the next read resumes after it. */
  cursor?: string;
  /** The wait before the next reconnect: it grows until a line is printed. */
  reconnectDelay: number;
  /** Called each time the API accepts the read. */
  onOpen: () => void;
}

/** How a follow finds its way back: whether it was live, and a refusal's backoff. */
interface Reconnection {
  wasLive: boolean;
  refusalDelay: number | null;
}

function nextDelay(delay: number): number {
  return Math.min(delay * 2, MAX_LOG_RECONNECT_DELAY_MS);
}

/** A refusal a live follow waits out: every stream slot taken, or an API restarting. */
function isPassingRefusal(cause: unknown): boolean {
  return (
    isServerFault(cause) ||
    (cause instanceof CloudApiError &&
      cause.status === TOO_MANY_REQUESTS_STATUS)
  );
}

/** The wait before retrying a refused reconnect, drawn from its backoff's second half. */
function refusalWait(reconnection: Reconnection): number {
  const backoff =
    reconnection.refusalDelay === null
      ? INITIAL_REFUSAL_DELAY_MS
      : Math.min(reconnection.refusalDelay * 2, MAX_REFUSAL_DELAY_MS);
  reconnection.refusalDelay = backoff;
  return backoff / 2 + Math.random() * (backoff / 2);
}

/**
 * Prints the service's recent logs, or — with `--follow` — tails them,
 * reconnecting from the last cursor whenever the stream drops.
 */
export async function logs(
  runtime: Runtime,
  options: GlobalOptions,
  serviceName: string,
  logsOptions: LogsOptions = {},
): Promise<void> {
  const { config, api } = await linkedContext(runtime, options);
  const service = serviceByName(
    await api.readProject(config.project),
    serviceName,
  );
  const reconnection: Reconnection = { wasLive: false, refusalDelay: null };
  const read: LogRead = {
    runtime,
    options,
    api,
    serviceId: service.id,
    serviceName,
    follow: logsOptions.follow === true,
    reconnectDelay: INITIAL_LOG_RECONNECT_DELAY_MS,
    onOpen: () => {
      reconnection.wasLive = true;
      reconnection.refusalDelay = null;
    },
  };
  while (true) {
    let didEnd: boolean | null;
    try {
      didEnd = await retryableLogStream(read);
    } catch (error) {
      if (!read.follow || !(reconnection.wasLive && isPassingRefusal(error)))
        throw error;
      await runtime.sleep(refusalWait(reconnection));
      continue;
    }
    read.reconnectDelay = nextDelay(read.reconnectDelay);
    if (didEnd === null) continue;
    if (didEnd || !read.follow) return;
    await runtime.sleep(read.reconnectDelay);
  }
}

/** Whether the logs ended, or null when a follow lost its connection and is worth another read. */
async function retryableLogStream(read: LogRead): Promise<boolean | null> {
  try {
    return await streamLogsOnce(read);
  } catch (error) {
    const isFatal =
      !read.follow ||
      error instanceof CloudApiError ||
      error instanceof InvalidApiResponseError ||
      (error instanceof CliError && !isNetworkFailure(error));
    if (isFatal) throw error;
    await read.runtime.sleep(read.reconnectDelay);
    return null;
  }
}

/** Log events that close the stream, and what a person is told then. */
const CLOSING_LOG_EVENTS = new Map<string, MessageKey | null>([
  ["end", null],
  ["not_deployed", "logsNotDeployed"],
]);

/** Prints one stream of logs. Whether the logs ended, rather than the stream alone. */
async function streamLogsOnce(read: LogRead): Promise<boolean> {
  const { runtime, options } = read;
  const request = {
    follow: read.follow,
    lastEventId: read.cursor,
    onOpen: read.onOpen,
  };
  let count = 0;
  for await (const event of read.api.logs(read.serviceId, request)) {
    if (event.event === "error")
      throw new CliError("log_stream_error", JSON.stringify(event.data));
    if (CLOSING_LOG_EVENTS.has(event.event)) {
      const key = CLOSING_LOG_EVENTS.get(event.event);
      const notice = key ?? (count === 0 && !read.follow ? "logsEmpty" : null);
      if (notice && !options.json)
        runtime.ui.message("info", message(notice, options.lang));
      return true;
    }
    if (event.event !== "log") continue;
    const log = event.data;
    if (!isLogData(log)) throw new CliError("invalid_log_event");
    read.cursor = event.id ?? read.cursor;
    read.reconnectDelay = INITIAL_LOG_RECONNECT_DELAY_MS;
    count += 1;
    result(
      runtime,
      options,
      "log",
      { service: read.serviceName, ...log, cursor: event.id ?? null },
      () => printLog(runtime, log),
    );
  }
  return false;
}

/**
 * One entry a line, as its time, its level and its message. The other lines of
 * a message are indented under it, so that none reads as an entry.
 */
function printLog(runtime: Runtime, log: LogData): void {
  const [first, ...others] = printableLines(
    log.message.replace(FINAL_LINE_BREAK, ""),
  );
  runtime.ui.value(`${log.at} ${log.level} ${first}`);
  for (const line of others) runtime.ui.value(`${CONTINUATION}${line}`);
}

function isLogData(value: unknown): value is LogData {
  return (
    isRecord(value) &&
    isString(value.at) &&
    isString(value.level) &&
    isString(value.message) &&
    (isString(value.instance) || value.instance === null)
  );
}
