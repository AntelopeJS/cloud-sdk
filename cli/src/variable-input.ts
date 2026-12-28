import { emitKeypressEvents, type Key } from "node:readline";
import { text } from "node:stream/consumers";
import { CancelledError } from "@antelopejs/core/cli";
import { CliError } from "./errors.js";
import { format } from "./i18n.js";
import type { GlobalOptions, Runtime } from "./types.js";

const FINAL_LINE_BREAK = /\r?\n$/;

/** Where keys come from: a terminal, set to hand each key over as it is typed. */
type KeyInput = NodeJS.ReadableStream & {
  setRawMode?: (isRaw: boolean) => void;
};

/** Asks the terminal to mark where a paste starts and ends, as keys of their own. */
const MARK_PASTES = "\u001B[?2004h";
const STOP_MARKING_PASTES = "\u001B[?2004l";
const PASTE_START = "paste-start";
const PASTE_END = "paste-end";
/** A terminal sends the line breaks of a paste as the Enter key. */
const TYPED_LINE_BREAKS = /\r\n?/g;

const SUBMIT_KEYS = new Set(["return", "enter"]);
const CANCEL_KEYS = new Set(["c", "d"]);

/**
 * Asks for a value at a terminal without showing what is typed: the question
 * is written to `output`, the answer never is. Backspace takes back one
 * character, Ctrl+U all of them. Enter ends it, but a paste keeps its lines,
 * its final line break aside.
 *
 * @throws CancelledError on Ctrl+C or Ctrl+D
 */
export async function hiddenAnswer(
  question: string,
  input: KeyInput,
  output: NodeJS.WritableStream,
): Promise<string> {
  const typed: string[] = [];
  let isPasting = false;
  let onKey = (_text: string | undefined, _key: Key): void => undefined;
  emitKeypressEvents(input);
  input.setRawMode?.(true);
  output.write(`${MARK_PASTES}${question}: `);
  try {
    return await new Promise<string>((resolve, reject) => {
      onKey = (text, key) => {
        if (key.name === PASTE_START || key.name === PASTE_END)
          isPasting = key.name === PASTE_START;
        else if (SUBMIT_KEYS.has(key.name ?? "") && !isPasting)
          resolve(valueOf(typed));
        else if (key.name === "backspace") typed.pop();
        else if (key.ctrl && key.name === "u") typed.length = 0;
        else if (key.ctrl && CANCEL_KEYS.has(key.name ?? ""))
          reject(new CancelledError());
        else if (text !== undefined && !key.ctrl && !key.meta) typed.push(text);
      };
      input.on("keypress", onKey);
      input.resume();
    });
  } finally {
    input.off("keypress", onKey);
    input.setRawMode?.(false);
    input.pause();
    output.write(`${STOP_MARKING_PASTES}\n`);
  }
}

function valueOf(typed: string[]): string {
  return typed
    .join("")
    .replace(TYPED_LINE_BREAKS, "\n")
    .replace(FINAL_LINE_BREAK, "");
}

/** What standard input holds, or what a person types when it is a terminal; empty when nobody may be asked. */
async function readValue(
  runtime: Runtime,
  options: GlobalOptions,
  key: string,
): Promise<string> {
  if (!process.stdin.isTTY)
    return (await text(process.stdin)).replace(FINAL_LINE_BREAK, "");
  if (options.yes || !runtime.isInteractive) return "";
  const question = format("promptVariable", options.lang, { key });
  return hiddenAnswer(question, process.stdin, process.stderr);
}

/**
 * The `KEY=value` of `env set`, its value read from standard input or asked
 * for when the argument is the name alone, which keeps it off the command
 * line.
 *
 * @throws CliError `variable_value_missing` when no value comes
 */
export async function fullAssignment(
  runtime: Runtime,
  options: GlobalOptions,
  argument: string,
): Promise<string> {
  if (argument.includes("=")) return argument;
  const value = await readValue(runtime, options, argument);
  if (value === "") throw new CliError("variable_value_missing", argument);
  return `${argument}=${value}`;
}
