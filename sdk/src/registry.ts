import type { Client } from "openapi-fetch";
import type { components, paths } from "./generated/cloud-api.js";
import { dataOf } from "./result.js";

/** The workspace's image registry: what it holds, its quota and what its plan allows. */
export type RegistryUsage = components["schemas"]["RegistryUsage"];
/** What freeing the registry's space deleted. */
export type RegistryCleanup = components["schemas"]["RegistryCleanup"];

type CloudClient = Client<paths>;

/**
 * The workspace's image registry, where every build stores its image and its
 * build cache. The platform deletes what no deployment uses on its own; these
 * calls read the registry against the plan and run that cleanup at once. Both
 * need `cloud.usage.read` over every project of the workspace, and answer 404
 * `cloud.errors.registry_storage.not_available` where the API does not offer
 * them yet.
 */
export class RegistryStorageApi {
  constructor(private readonly client: CloudClient) {}

  /** What the registry holds, its quota, and what the plan allows, in bytes. */
  async read(): Promise<RegistryUsage> {
    return dataOf(await this.client.GET("/api/cloud/registry-storage/"));
  }

  /**
   * Deletes now what the platform deletes once an hour: failed, cancelled
   * and replaced builds' images, images older than a service's three
   * rollback targets, and replaced build caches. The running image, the one
   * being deployed and the rollback targets stay.
   */
  async freeSpace(): Promise<RegistryCleanup> {
    return dataOf(
      await this.client.POST("/api/cloud/registry-storage/free-space"),
    );
  }
}
