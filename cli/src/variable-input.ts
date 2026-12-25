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

const SUBMIT_KEYS = new Set(["return", "enter"]);
const CANCEL_KEYS = new Set(["c", "d"]);

/**
 * Asks for one line at a terminal without showing what is typed: the question
 * is written to `output`, the answer never is. Backspace takes back one
 * character, Ctrl+U all of them.
 *
 * @throws CancelledError on Ctrl+C or Ctrl+D
 */
export async function hiddenAnswer(
  question: string,
  input: KeyInput,
  output: NodeJS.WritableStream,
): Promise<string> {
  const typed: string[] = [];
  let onKey = (_text: string | undefined, _key: Key): void => undefined;
  emitKeypressEvents(input);
  input.setRawMode?.(true);
  output.write(`${question}: `);
  try {
    return await new Promise<string>((resolve, reject) => {
      onKey = (text, key) => {
        if (SUBMIT_KEYS.has(key.name ?? "")) resolve(typed.join(""));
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
    output.write("\n");
  }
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
