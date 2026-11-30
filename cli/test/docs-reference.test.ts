import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { describe, test } from "node:test";
import type { Command } from "commander";
import { createCloudCommand } from "../src/command.js";
import { formatEnvironmentHelp } from "../src/help.js";
import { readCommandReference } from "./helpers/command-reference.js";
import { testRuntime } from "./runtime.js";

const SECTION_HEADING = "## ";
const COMMAND_HEADING = /^`ajs cloud (.+)`$/;
const GLOBAL_SECTION = "Global options";
const ENVIRONMENT_SECTION = "Environment variables";
/** Wide enough that no variable of the topic wraps to a second line. */
const UNWRAPPED_WIDTH = 1000;
const VARIABLE_LINE = /^ {2}([A-Z][A-Z0-9_]*) /;

/** One command of the real tree, as its section must name it. */
interface CommandEntry {
  path: string;
  arguments: string[];
  flags: string[];
}

/** Every spelling of every option, the negated `--no-*` ones included. */
function flagsOf(command: Command): string[] {
  return command.options.flatMap((option) =>
    [option.short, option.long].filter((flag) => flag !== undefined),
  );
}

function argumentsOf(command: Command): string[] {
  return command.registeredArguments.map((argument) =>
    argument.required ? `<${argument.name()}>` : `[${argument.name()}]`,
  );
}

function commandsUnder(command: Command, prefix: string[]): CommandEntry[] {
  return command.commands.flatMap((child) => {
    const path = [...prefix, child.name()];
    return [
      {
        path: path.join(" "),
        arguments: argumentsOf(child),
        flags: flagsOf(child),
      },
      ...commandsUnder(child, path),
    ];
  });
}

/**
 * The page's `##` sections: a command section keyed by its path, as in
 * "## `ajs cloud env set`", any other by its heading.
 */
function sectionsOf(markdown: string): Map<string, string> {
  const sections = new Map<string, string>();
  for (const chunk of markdown.split(`\n${SECTION_HEADING}`).slice(1)) {
    const [heading = "", ...body] = chunk.split("\n");
    sections.set(
      COMMAND_HEADING.exec(heading)?.[1] ?? heading,
      body.join("\n"),
    );
  }
  return sections;
}

function isMentioned(text: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`).test(text);
}

function unmentioned(section: string | undefined, tokens: string[]): string[] {
  return tokens.filter((token) => !isMentioned(section ?? "", token));
}

const cloud = createCloudCommand(testRuntime(process.cwd(), tmpdir()).runtime);
const commands = commandsUnder(cloud, []);
const reference = readCommandReference();
const sections = sectionsOf(reference);

describe("the command reference page", () => {
  test("fails when a command has no section, or a section names a command the CLI dropped", () => {
    const documented = reference
      .split("\n")
      .filter((line) => line.startsWith(SECTION_HEADING))
      .flatMap(
        (line) =>
          COMMAND_HEADING.exec(line.slice(SECTION_HEADING.length))?.[1] ?? [],
      );
    assert.deepEqual(
      documented.sort(),
      commands.map((command) => command.path).sort(),
    );
  });

  test("fails when a command section leaves out one of its arguments or options", () => {
    const missing = commands.flatMap((command) =>
      unmentioned(sections.get(command.path), [
        ...command.arguments,
        ...command.flags,
      ]).map((token) => `${command.path}: ${token}`),
    );
    assert.deepEqual(missing, []);
  });

  test("fails when the global options section leaves out an option of the root command", () => {
    assert.deepEqual(
      unmentioned(sections.get(GLOBAL_SECTION), flagsOf(cloud)),
      [],
    );
  });

  test("fails when the environment section leaves out a variable of `help environment`", () => {
    const variables = formatEnvironmentHelp(UNWRAPPED_WIDTH)
      .split("\n")
      .flatMap((line) => VARIABLE_LINE.exec(line)?.[1] ?? []);
    assert.ok(variables.length > 0);
    assert.deepEqual(
      unmentioned(sections.get(ENVIRONMENT_SECTION), variables),
      [],
    );
  });
});
