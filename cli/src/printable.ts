import type {
  CliProblem,
  MessageOptions,
  Prompter,
  Question,
  TaskHandle,
  Ui,
} from "@antelopejs/core/cli";
import { isString } from "./guards.js";
import type { Runtime } from "./types.js";

/**
 * Control characters, line breaks included, and the bidirectional controls
 * that can make a line read otherwise than it is.
 */
const UNPRINTABLE = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;
/**
 * What a terminal acts on instead of showing: a string for it (a title, a
 * link, a clipboard) up to its end, a color or a move of the cursor, any
 * other escape.
 */
const TERMINAL_SEQUENCE = new RegExp(
  [
    String.raw`(?:\u001b[\]PX^_]|[\u0090\u0098\u009d-\u009f])[^\u0007\u001b\u0090-\u009f]*(?:\u0007|\u001b\\|\u009c)`,
    String.raw`(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]`,
    String.raw`\u001b[ -/]*[0-~]`,
  ].join("|"),
  "g",
);
const LINE_BREAK = /\r\n?|\n/g;
const TAB = "\t";
const HEXADECIMAL = 16;
const ESCAPE_DIGITS = 4;
const JSON_INDENTATION = 2;

/** Whether a text shows as it is: one line, with nothing a terminal acts on. */
export function isPrintable(text: string): boolean {
  return text.search(UNPRINTABLE) === -1;
}

/**
 * A text as one line a terminal only shows: a line break becomes a space, a
 * tab stays, every other control character goes, with the sequence it starts.
 */
export function printable(text: string): string {
  return text
    .replace(TERMINAL_SEQUENCE, "")
    .replace(LINE_BREAK, " ")
    .replace(UNPRINTABLE, (character) => (character === TAB ? TAB : ""));
}

/** The lines of a text, each one {@link printable}. */
export function printableLines(text: string): string[] {
  return text.split(/\r?\n/).map(printable);
}

/** A JSON text that a terminal only shows, and that reads back the same. */
export function printableJson(json: string): string {
  return json.replace(UNPRINTABLE, (character) => {
    if (character === "\n") return character;
    const code = character.charCodeAt(0).toString(HEXADECIMAL);
    return `\\u${code.padStart(ESCAPE_DIGITS, "0")}`;
  });
}

function optional(text: string | undefined): string | undefined {
  return text === undefined ? undefined : printable(text);
}

function printableOptions(
  options: MessageOptions | undefined,
): MessageOptions | undefined {
  return (
    options && {
      ...options,
      detail: optional(options.detail),
      details: options.details?.map(printable),
    }
  );
}

function printableProblem(problem: CliProblem): CliProblem {
  return {
    ...problem,
    title: printable(problem.title),
    reason: optional(problem.reason),
    fixes: problem.fixes?.map(printable),
    details: problem.details?.flatMap(printableLines),
  };
}

/** The same Ui, given {@link printable} texts only: the colors it adds itself stay. */
export function printableUi(ui: Ui): Ui {
  return {
    symbols: ui.symbols,
    palette: (channel) => ui.palette(channel),
    message: (level, text, options) =>
      ui.message(level, printable(text), printableOptions(options)),
    problem: (problem) => ui.problem(printableProblem(problem)),
    heading: (text) => ui.heading(printable(text)),
    summary: (block) =>
      ui.summary({
        ...block,
        headline: printable(block.headline),
        artifact: optional(block.artifact),
        nextSteps: block.nextSteps?.map((step) => ({
          command: printable(step.command),
          description: optional(step.description),
        })),
      }),
    details: (entries, channel) =>
      ui.details(
        entries.map(({ label, value }) => ({
          label: printable(label),
          value: printable(value),
        })),
        channel,
      ),
    list: (items) => ui.list(items.map(printable)),
    table: (rows, columns) =>
      ui.table(
        rows,
        columns.map((column) => ({
          header: column.header,
          value: (row) => printable(column.value(row)).replaceAll(TAB, " "),
        })),
      ),
    value: (text) => ui.value(printable(text)),
    json: (data) =>
      ui.value(printableJson(JSON.stringify(data, null, JSON_INDENTATION))),
  };
}

function printableTask(task: TaskHandle): TaskHandle {
  return {
    update: (label) => task.update(printable(label)),
    succeed: (label) => task.succeed(optional(label)),
    warn: (label) => task.warn(optional(label)),
    skip: (label) => task.skip(optional(label)),
    fail: (label) => task.fail(optional(label)),
    dismiss: () => task.dismiss(),
  };
}

function printableTasks(tasks: Runtime["tasks"]): Runtime["tasks"] {
  return {
    start: (label) => printableTask(tasks.start(printable(label))),
    run: (label, work, { done, failed }) =>
      tasks.run(printable(label), (task) => work(printableTask(task)), {
        done: (result) => printable(isString(done) ? done : done(result)),
        failed: optional(failed),
      }),
  };
}

function printablePrompter(prompter: Prompter): Prompter {
  const asked = <Asked extends Question<unknown>>(question: Asked): Asked => ({
    ...question,
    message: printable(question.message),
  });
  return {
    isInteractive: prompter.isInteractive,
    text: (question) =>
      prompter.text({
        ...asked(question),
        defaultAnswer: optional(question.defaultAnswer),
      }),
    confirm: (question) => prompter.confirm(asked(question)),
    select: (question) => prompter.select(asked(question)),
    multiselect: (question) => prompter.multiselect(asked(question)),
    requireAnswers: (flags) => prompter.requireAnswers(flags),
  };
}

/**
 * The runtime the commands speak through. What they show may come from the
 * API, a log or a teammate, so every text reaches the terminal
 * {@link printable}.
 */
export function printableRuntime(runtime: Runtime): Runtime {
  return {
    ...runtime,
    ui: printableUi(runtime.ui),
    tasks: printableTasks(runtime.tasks),
    prompter: (options) => printablePrompter(runtime.prompter(options)),
  };
}
