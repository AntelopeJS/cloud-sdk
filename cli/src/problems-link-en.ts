import type { ProblemTexts } from "./problem-text.js";

/** A project link the CLI does not work from: it leads out of its folder, names no service, or is someone else's. */
export const LINK_EN: ProblemTexts = {
  project_link_outside: {
    title: "The project link {detail} leads outside the project folder",
    reason:
      "The CLI reads and writes the link of a project inside its folder only.",
    fixes: [
      "Replace it with a real .antelope folder and file, then run ajs-cloud link <project>",
    ],
  },
  project_link_empty: {
    title: "The project link .antelope/cloud.json names no service",
    reason: "There is nothing to deploy.",
    fixes: ["Run ajs-cloud link <project> --service <name>=<path>"],
  },
  project_link_foreign: {
    title: "Another user of this machine linked {detail} to a project",
    reason:
      "From a folder below it, the CLI works with a link of your own only.",
    fixes: [
      "If that project is yours to use, run the command from {detail}",
      "To deploy this folder on its own, run ajs-cloud deploy --project <name>",
    ],
  },
};
