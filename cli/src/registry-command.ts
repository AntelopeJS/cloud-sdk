import { Command } from "commander";
import { actions, globals, withInvokedExamples } from "./command-kit.js";
import type { Runtime } from "./types.js";

function showCommand(runtime: Runtime): Command {
  return new Command("show")
    .summary("Show what the image registry holds against the plan")
    .description(
      "Show what the workspace's image registry holds, its quota, and what the plan allows. Every build stores its image there; a build is refused once it is full.",
    )
    .action(async (_, self: Command) => {
      const options = globals(self);
      await (await actions(options)).registryShow(runtime, options);
    });
}

function freeCommand(runtime: Runtime): Command {
  return new Command("free")
    .summary("Delete the images no deployment uses")
    .description(
      "Delete now what the platform deletes once an hour: the images of failed, cancelled and replaced builds, the images older than a service's three rollback targets, and the build caches a newer build replaced. The image a service runs, the one being deployed and the last three it can roll back to always stay.",
    )
    .action(async (_, self: Command) => {
      const options = globals(self);
      await (await actions(options)).registryFree(runtime, options);
    });
}

/** `registry`: the workspace's image registry. */
export function registryCommand(runtime: Runtime): Command {
  const command = new Command("registry")
    .summary("Read and free the workspace's image registry")
    .description(
      "Read and free the image registry where every build of the workspace stores its image and its build cache.",
    )
    .addCommand(showCommand(runtime))
    .addCommand(freeCommand(runtime));
  return withInvokedExamples(command, [
    { description: "Show the registry", command: "ajs-cloud registry show" },
    {
      description: "Free it after a build was refused for a full registry",
      command: "ajs-cloud registry free",
    },
  ]);
}
