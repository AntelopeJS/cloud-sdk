import type { ProblemTexts } from "./problem-text.js";

/** A variable `env set` cannot set as it is given. */
export const VARIABLES_EN: ProblemTexts = {
  invalid_variable_assignment: {
    title: 'Invalid variable "{detail}"',
    reason: "A variable is given as KEY=value, with a value that is not empty.",
    fixes: ["Pass it as NEXT_PUBLIC_SITE_URL=https://shop.example"],
  },
  variable_value_missing: {
    title: "No value for {detail}",
    reason:
      "With the name alone, the value is read from standard input, or asked for at a terminal.",
    fixes: [
      "Send it in: ajs-cloud env set <service> {detail} < value.txt",
      "Or give it on the command line, as {detail}=value",
    ],
  },
};
