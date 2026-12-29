import type { ProblemTexts } from "./problem-text.js";

const DEPLOY_AGAIN = "Run ajs-cloud deploy again";
const OTHER_REVISION =
  "Run ajs-cloud revisions <service> to see the revisions rollback accepts";

/** Refusals of a deployment or a rollback, some recorded as why it failed. */
export const DEPLOYMENT_EN: ProblemTexts = {
  "api.unknownService": {
    title: "The platform finds no such service for you",
    reason:
      "It no longer exists, or your role does not allow this operation on it.",
    fixes: [
      "Run ajs-cloud status to list the project's services",
      "Or ask an administrator of the workspace for the right to change it",
    ],
  },
  "api.libraryPackage": {
    title: "{name} is a package published for other projects, not an app",
    reason: "It has nothing to start.",
    fixes: [
      "Deploy the folder of the app that uses it",
      "Or add a Dockerfile, or a start script to package.json",
    ],
  },
  "api.missingPort": {
    title: "The service has no port",
    reason: "The platform needs the port the app listens on to deploy it.",
    fixes: ["Set its port in the console, then run ajs-cloud deploy again"],
  },
  "api.notAnUploadSource": {
    title: "This service takes no upload",
    reason: "It deploys from its repository or its image.",
    fixes: ["Deploy it from the console, or change its source there"],
  },
  "api.buildQuotaExhausted": {
    title: "The monthly build allowance is used up",
    reason:
      "New builds wait for the next cycle or an upgrade; running services keep running.",
    fixes: ["Upgrade the plan in the console"],
  },
  "api.appNameTaken": {
    title: "The platform already has an app with this name",
    fixes: ["Give the service or the project another name"],
  },
  "api.infraRejected": {
    title: "The platform cannot run this deployment as it is",
    reason:
      "Its image, the plan or a setting of the service does not allow it.",
    fixes: ["Check the service in the console"],
  },
  "api.buildRefused": {
    title: "The build platform refused this build",
    fixes: [DEPLOY_AGAIN, "Or contact support if it keeps happening"],
  },
  "api.buildTimedOut": {
    title: "The build platform stayed unreachable for 15 minutes",
    reason: "The build was abandoned: deploy again.",
    fixes: [DEPLOY_AGAIN],
  },
  "api.buildLost": {
    title: "The build platform lost track of this build",
    reason: "Its result is unknown and nothing was deployed: deploy again.",
    fixes: [DEPLOY_AGAIN],
  },
  "api.buildInterrupted": {
    title: "The platform was interrupted before it started this build",
    reason: "Nothing was deployed: deploy again.",
    fixes: [DEPLOY_AGAIN],
  },
  "api.changeInterrupted": {
    title: "The platform was interrupted during this change",
    reason:
      "It may not have been applied: check the version and the settings of the service, then try again.",
  },
  "api.imageNotDeployed": {
    title: "The build succeeded, but the platform could not deploy its image",
    reason: "Your code is not the cause: deploy again.",
    fixes: [DEPLOY_AGAIN],
  },
  "api.revisionNotFound": {
    title: "The service has no such revision",
    fixes: [OTHER_REVISION],
  },
  "api.revisionIsCurrent": {
    title: "The service already runs this revision, or is moving to it",
    fixes: [OTHER_REVISION],
  },
  "api.revisionNotReplayable": {
    title: "This revision cannot be deployed again",
    reason: "The platform did not record its image version or its port.",
    fixes: [OTHER_REVISION],
  },
  "api.variableValueTooLong": {
    title: "The value of {key} is too long",
    fixes: ["Give it a shorter value"],
  },
};
