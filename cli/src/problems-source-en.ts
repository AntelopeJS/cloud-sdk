import type { ProblemText, ProblemTexts } from "./problem-text.js";

const CLOUDIGNORE_FIX =
  "List what the build does not need in a .cloudignore, such as build output or test data";
const UPGRADE_FIX = "Or upgrade the plan in the console";
const ARCHIVE_TOO_LARGE: ProblemText = {
  title: "The archive exceeds 95 MiB",
  fixes: [CLOUDIGNORE_FIX],
};

/** A folder over the bounds of an upload, found before or after it is sent. */
export const SOURCE_EN: ProblemTexts = {
  dockerfile_left_out: {
    title: 'The upload leaves out the Dockerfile "{detail}"',
    reason:
      "It is a .env file, sits in .git, node_modules or .antelope, or is listed in .cloudignore.",
    fixes: [
      "Name another Dockerfile: ajs-cloud link <project> --service <name>=<path> --dockerfile <name>=<path>",
      "Or take it back with a ! line at the end of .cloudignore, such as !frontend.Dockerfile",
    ],
  },
  dockerfile_missing: {
    title: 'No Dockerfile "{detail}" in the service folder',
    reason: "The project link .antelope/cloud.json names it.",
    fixes: [
      "Name another Dockerfile: ajs-cloud link <project> --service <name>=<path> --dockerfile <name>=<path>",
    ],
  },
  service_path_missing: {
    title: 'No folder "{detail}" in the project',
    reason: "The project link .antelope/cloud.json names it.",
    fixes: [
      "Give the folder the service is in now: ajs-cloud link <project> --service <name>=<path>",
    ],
  },
  service_path_left_out: {
    title: 'The upload leaves out the service folder "{detail}"',
    reason:
      "It is, or sits in, a .git, node_modules or .antelope folder, which no upload holds.",
    fixes: [
      "Give the folder of the app's source, such as apps/api: ajs-cloud link <project> --service <name>=<path>",
    ],
  },
  source_too_many_files: {
    title: "Too many files: the folder holds {detail}",
    reason: "A source holds at most 100,000 files.",
    fixes: [CLOUDIGNORE_FIX],
  },
  source_too_large: {
    title: "Folder too large: its files add up to {detail}",
    reason: "A source expands to at most 1 GiB.",
    fixes: [CLOUDIGNORE_FIX],
  },
  source_archive_too_large: {
    ...ARCHIVE_TOO_LARGE,
    reason: "Compressed, the folder weighs {detail}.",
  },
  "api.archiveTooLarge": {
    title: "The upload is larger than the API accepts",
    fixes: [CLOUDIGNORE_FIX],
  },
  "api.uploadLimit": {
    title: "This upload is larger than the plan allows",
    fixes: [CLOUDIGNORE_FIX, UPGRADE_FIX],
  },
  "api.uploadOverLimit": {
    title: "This upload is larger than {limit}, the most one deploy may send",
    fixes: [CLOUDIGNORE_FIX, UPGRADE_FIX],
  },
  "api.invalidUpload": {
    title: "The API could not read the upload",
    reason: "Nothing was deployed.",
    fixes: [
      "Run ajs-cloud deploy again",
      "If it fails again, check that no proxy between this machine and the API rewrites the request",
    ],
  },
};
