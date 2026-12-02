import type { ProblemTexts } from "./problem-text.js";

/** Refusals of an upload: the API's, and the CLI's own of its `--message`. */
export const UPLOAD_EN: ProblemTexts = {
  "api.monorepoUploadUnsupported": {
    title: "This folder is the root of a monorepo",
    reason: "It does not say which app to build and start.",
    fixes: [
      "Map the service to the app's own folder: ajs-cloud link <project> --service <name>=apps/web",
      "Or add a Dockerfile at the root of this folder that builds and starts the app",
    ],
  },
  "api.workspaceDependenciesUploadUnsupported": {
    title: "This app installs packages of its repository: {dependencies}",
    reason: "An upload of the app's folder alone cannot resolve them.",
    fixes: [
      "Map the service to the repository's root folder, with a Dockerfile that installs from there and starts this app: ajs-cloud link <project> --service <name>=. --dockerfile <name>=<path>",
    ],
  },
  "api.expandedUploadTooLarge": {
    title:
      "Once expanded, this folder holds more than {limit} or {files} files",
    reason: "That is the most one source may hold.",
    fixes: [
      "List what the build does not need in a .cloudignore, such as build output or test data",
    ],
  },
  "api.uploadsBusy": {
    title: "The platform is busy preparing other uploads",
    reason: "Nothing was deployed.",
    fixes: ["Run ajs-cloud deploy again in a minute"],
  },
  "api.uploadStalled": {
    title: "The upload stopped sending data for 30 seconds",
    reason: "The platform dropped it. Nothing was deployed.",
    fixes: ["Check the network connection, then run ajs-cloud deploy again"],
  },
  "api.deployRight": {
    title: "Your role does not allow deploying this service",
    reason: "You can see its project, but deploying needs the deploy right.",
    fixes: [
      "Ask an owner or administrator of the workspace for a role that deploys on this project",
    ],
  },
  invalid_upload_message: {
    title: "Invalid --message",
    reason:
      "Describe this version in one line of at most 200 characters, without control characters.",
    fixes: ['Pass it as -m "Fix the footer links"'],
  },
};
