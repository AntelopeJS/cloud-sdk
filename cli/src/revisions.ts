import type { RevisionSummary } from "@antelopejs/cloud-sdk";
import { format, message } from "./i18n.js";
import { result } from "./output.js";
import { serviceByName } from "./project.js";
import { linkedContext } from "./session.js";
import type { GlobalOptions, Runtime } from "./types.js";

const SHORT_COMMIT_LENGTH = 7;

/** One revision of a service: `id` is what `rollback` takes. */
export interface RevisionRow {
  id: string;
  number: number;
  createdAt: string;
  /** The commit built; null for an image pulled by reference or an upload. */
  commit: string | null;
  isCurrent: boolean;
  canRollback: boolean;
}

function rowOf(revision: RevisionSummary): RevisionRow {
  return {
    id: revision.id,
    number: revision.number,
    createdAt: revision.createdAt,
    commit: revision.build?.commit ?? null,
    isCurrent: revision.isDesired,
    canRollback: revision.canRollback,
  };
}

function rollbackText(row: RevisionRow, lang: string | undefined): string {
  if (row.isCurrent) return message("revisionCurrent", lang);
  if (row.canRollback) return message("revisionAvailable", lang);
  return "-";
}

/**
 * The revisions of a service, newest first, with the ids `rollback` takes:
 * on stdout as a table, or as one `revisions` record with `--json`.
 */
export async function revisions(
  runtime: Runtime,
  options: GlobalOptions,
  serviceName: string,
): Promise<void> {
  const { config, api } = await linkedContext(runtime, options);
  const service = serviceByName(
    await api.readProject(config.project),
    serviceName,
  );
  const history = await api.deploymentHistory(service.id);
  const rows = history.revisions.map(rowOf);
  const lang = options.lang;
  result(
    runtime,
    options,
    "revisions",
    { service: serviceName, revisions: rows },
    () => {
      if (rows.length === 0) {
        runtime.ui.message(
          "info",
          format("noRevisions", lang, { service: serviceName }),
        );
        return;
      }
      runtime.ui.table(rows, [
        { header: message("columnRevision", lang), value: (row) => row.id },
        {
          header: message("columnNumber", lang),
          value: (row) => String(row.number),
        },
        {
          header: message("columnCreated", lang),
          value: (row) => row.createdAt,
        },
        {
          header: message("columnCommit", lang),
          value: (row) => row.commit?.slice(0, SHORT_COMMIT_LENGTH) ?? "-",
        },
        {
          header: message("columnRollback", lang),
          value: (row) => rollbackText(row, lang),
        },
      ]);
    },
  );
}
