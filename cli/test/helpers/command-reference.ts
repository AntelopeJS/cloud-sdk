import { readFileSync } from "node:fs";

/** The command reference page, resolved from `cli/dist-test/test/helpers/`. */
const COMMAND_REFERENCE = new URL(
  "../../../../docs/2.reference/1.commands.md",
  import.meta.url,
);

/** The Markdown of the CLI's command reference page. */
export function readCommandReference(): string {
  return readFileSync(COMMAND_REFERENCE, "utf8");
}
