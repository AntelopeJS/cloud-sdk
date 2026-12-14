import type { RegistryCleanup, RegistryUsage } from "@antelopejs/cloud-sdk";
import { cloudApi } from "./api.js";
import { sizeOf } from "./archive.js";
import { format, message } from "./i18n.js";
import { result } from "./output.js";
import { session } from "./session.js";
import { withTask } from "./tasks.js";
import type { GlobalOptions, Runtime } from "./types.js";

/** Share of the quota past which the platform cleans the registry, and the CLI warns. */
const NEARLY_FULL_RATIO = 0.8;
const PERCENT = 100;

function percentOf(usage: RegistryUsage): number {
  return usage.hardBytes > 0
    ? Math.round((usage.usedBytes / usage.hardBytes) * PERCENT)
    : 0;
}

function freedText(cleanup: RegistryCleanup, lang?: string): string {
  if (cleanup.deletedImages + cleanup.deletedCaches === 0)
    return message("registryNothingFreed", lang);
  const freed =
    cleanup.usedBytesBefore !== null && cleanup.usedBytesAfter !== null
      ? Math.max(0, cleanup.usedBytesBefore - cleanup.usedBytesAfter)
      : 0;
  return format("registryFreed", lang, {
    freed: sizeOf(freed),
    images: String(cleanup.deletedImages),
    caches: String(cleanup.deletedCaches),
  });
}

/**
 * The workspace's image registry: on stdout, what it holds against its quota
 * and what the plan allows, with a warning from 80%; with `--json`, one
 * `registry` record.
 */
export async function registryShow(
  runtime: Runtime,
  options: GlobalOptions,
): Promise<void> {
  const usage = await cloudApi(
    await session(runtime, options),
  ).registryStorage.read();
  const lang = options.lang;
  result(runtime, options, "registry", usage, () => {
    runtime.ui.details([
      {
        label: message("registryUsed", lang),
        value: format("registryUsedValue", lang, {
          used: sizeOf(usage.usedBytes),
          hard: sizeOf(usage.hardBytes),
          percent: String(percentOf(usage)),
        }),
      },
      {
        label: message("registryAllowance", lang),
        value: sizeOf(usage.allowanceBytes),
      },
    ]);
    if (usage.usedBytes >= usage.hardBytes * NEARLY_FULL_RATIO)
      runtime.ui.message("warn", message("registryNearlyFull", lang));
  });
}

/**
 * Deletes now what the platform deletes once an hour: failed, cancelled and
 * replaced builds' images, images past a service's rollback targets and
 * replaced build caches. With `--json`, one `registry_freed` record.
 */
export async function registryFree(
  runtime: Runtime,
  options: GlobalOptions,
): Promise<void> {
  const api = cloudApi(await session(runtime, options));
  const lang = options.lang;
  const cleanup = await withTask(runtime, options, {
    label: message("freeingRegistry", lang),
    work: () => api.registryStorage.freeSpace(),
    done: (freed: RegistryCleanup) => freedText(freed, lang),
  });
  result(runtime, options, "registry_freed", cleanup, () => undefined);
}
