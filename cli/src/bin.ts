#!/usr/bin/env node
import {
  type CliProblem,
  CANCELLED_EXIT_CODE,
  CancelledError,
  FAILURE_EXIT_CODE,
  formatUsageErrors,
  getProcessUi,
  isVerboseRun,
  runWithErrorBoundary,
  SUCCESS_EXIT_CODE,
  USAGE_EXIT_CODE,
} from "@antelopejs/core/cli";
import type { Command } from "commander";
import { createCloudCommand } from "./command.js";
import {
  describeFailure,
  errorCode,
  errorStatus,
  problemOfAny,
  problemSentence,
} from "./error-messages.js";
import { isNumber, isRecord, isString } from "./guards.js";
import { ENVIRONMENT_TOPIC, formatEnvironmentHelp } from "./help.js";
import { commandName } from "./invocation.js";
import { printableJson, printableUi } from "./printable.js";
import type { GlobalOptions } from "./types.js";

interface JsonError {
  code: string;
  message: string;
  status: number | null;
}

interface ExitingError {
  code?: string;
  exitCode?: number;
}

/** What Commander and the core errors say about how the run exits. */
function exitingOf(cause: unknown): ExitingError {
  if (!isRecord(cause)) return {};
  return {
    code: isString(cause.code) ? cause.code : undefined,
    exitCode: isNumber(cause.exitCode) ? cause.exitCode : undefined,
  };
}

const OUTPUT_VERSION = 1;
const COMMANDER_PREFIX = "commander.";
const JSON_FLAGS = ["--json", "-j"];
/** `-j` in a group of short flags, as `-yj`: only after flags that take no value. */
const GROUPED_JSON_FLAG = /^-[fqvy]*j/;
const LANG_FLAG = "--lang";
const LANG_ASSIGNMENT = `${LANG_FLAG}=`;
const VERBOSE_FLAG = "--verbose";
/** Only this spelling takes channels, as in `ajs`: `--verbose=api`. */
const VERBOSE_ASSIGNMENT = `${VERBOSE_FLAG}=`;
const ALL_CHANNELS = "*";
const END_OF_OPTIONS = "--";
/** Commander's exits that are answers, not failures: help and version. */
const ANSWER_CODES = new Set([
  "commander.help",
  "commander.helpDisplayed",
  "commander.version",
]);

/** The options of the command line, without the operands after `--`. */
function optionArguments(args: string[]): string[] {
  const end = args.indexOf(END_OF_OPTIONS);
  return end === -1 ? args : args.slice(0, end);
}

/**
 * Spells a bare `--verbose` as `--verbose=*`, so that it never takes the
 * next argument as its channels: `ajs-cloud --verbose deploy` runs `deploy`.
 */
function normalizeVerboseArguments(args: string[]): string[] {
  const optionCount = optionArguments(args).length;
  return args.map((arg, index) =>
    index < optionCount && arg === VERBOSE_FLAG
      ? `${VERBOSE_ASSIGNMENT}${ALL_CHANNELS}`
      : arg,
  );
}

/** The language asked for, read before Commander could parse it. */
function requestedLanguage(args: string[]): string | undefined {
  const index = args.indexOf(LANG_FLAG);
  if (index >= 0) return args[index + 1];
  return args
    .find((value) => value.startsWith(LANG_ASSIGNMENT))
    ?.slice(LANG_ASSIGNMENT.length);
}

/**
 * Refuses a `help <name>` that names no command: Commander would answer it
 * with the whole root help, as an error.
 */
function assertHelpSubject(program: Command, subject: string): void {
  const known = [...program.commands.map((command) => command.name()), "help"];
  if (known.includes(subject)) return;
  program.error(`error: unknown command '${subject}'`, {
    code: "commander.unknownCommand",
  });
}

/**
 * Ends the run quietly once whoever reads stdout stops reading, as `head`
 * does in `ajs-cloud logs web | head`.
 */
function exitOnBrokenPipe(): void {
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
    process.exit(SUCCESS_EXIT_CODE);
  });
}

const args = normalizeVerboseArguments(process.argv.slice(2));
const isJson = optionArguments(args).some(
  (arg) => JSON_FLAGS.includes(arg) || GROUPED_JSON_FLAG.test(arg),
);
const program = createCloudCommand().name(commandName());

function language(): string | undefined {
  return (
    program.opts<GlobalOptions>().lang ??
    requestedLanguage(args) ??
    process.env.LANG
  );
}

/**
 * With `--json`, a failure is one JSON record on stderr, so that a script
 * reads it the way it reads the results: by its stable code.
 */
function reportJsonFailure(cause: unknown): void {
  const problem = problemOfAny(cause, language());
  const value: JsonError = {
    code: errorCode(cause),
    message: problemSentence(problem),
    status: errorStatus(cause),
  };
  const line = JSON.stringify({
    version: OUTPUT_VERSION,
    type: "error",
    error: value,
  });
  process.stderr.write(`${printableJson(line)}\n`);
  process.exitCode = failureExitCode(cause, problem);
}

function failureExitCode(cause: unknown, problem: CliProblem): number {
  if (isUsageError(cause)) return USAGE_EXIT_CODE;
  if (cause instanceof CancelledError) return CANCELLED_EXIT_CODE;
  return exitingOf(cause).exitCode ?? problem.exitCode ?? FAILURE_EXIT_CODE;
}

/** A Commander error: the command line is wrong, nothing was attempted. */
function isUsageError(cause: unknown): boolean {
  return exitingOf(cause).code?.startsWith(COMMANDER_PREFIX) ?? false;
}

function isAnswer(cause: unknown): boolean {
  return ANSWER_CODES.has(exitingOf(cause).code ?? "");
}

/**
 * With `--json`, Commander's own errors keep their code for the JSON record
 * (`commander.unknownCommand`); otherwise they are told like any problem.
 */
function configureUsageErrors(command: Command): void {
  if (!isJson) {
    formatUsageErrors(command);
    return;
  }
  command.exitOverride().configureOutput({ outputError: () => undefined });
  command.commands.forEach(configureUsageErrors);
}

/** Answers a bare run and `help <name>`, whatever flags surround them, or runs the command. */
async function runCommandLine(): Promise<void> {
  const { operands, unknown } = program.parseOptions(args);
  const [first, subject] = operands;
  if (first === undefined && unknown.length === 0) {
    program.outputHelp();
    return;
  }
  if (first === "help" && subject === ENVIRONMENT_TOPIC) {
    getProcessUi().value(formatEnvironmentHelp());
    return;
  }
  if (first === "help" && subject !== undefined)
    assertHelpSubject(program, subject);
  await program.parseAsync(args, { from: "user" });
}

async function main(): Promise<void> {
  exitOnBrokenPipe();
  configureUsageErrors(program);
  try {
    await runCommandLine();
  } catch (error) {
    if (!isJson || isAnswer(error)) throw error;
    reportJsonFailure(error);
  }
}

await runWithErrorBoundary(main, {
  ui: printableUi(getProcessUi()),
  verbose: isVerboseRun(),
  translate: (error) => describeFailure(error, language()),
});
