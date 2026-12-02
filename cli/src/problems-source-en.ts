import type { ProblemText, ProblemTexts } from "./problem-text.js";

const CLOUDIGNORE_FIX =
  "List what the build does not need in a .cloudignore, such as build output or test data";
const ARCHIVE_TOO_LARGE: ProblemText = {
  title: "The archive exceeds 95 MiB",
  fixes: [CLOUDIGNORE_FIX],
};

/** A folder over the bounds of an upload, found before or after it is sent. */
export const SOURCE_EN: ProblemTexts = {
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
  "api.archiveTooLarge": ARCHIVE_TOO_LARGE,
  "api.uploadLimit": {
    title: "This upload is larger than the plan allows",
    fixes: [CLOUDIGNORE_FIX, "Or upgrade the plan in the console"],
  },
};
