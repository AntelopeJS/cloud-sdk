/**
 * Longest DNS label. Project slugs and service names are labels, the same rule
 * the API validates them against.
 */
const MAX_DNS_LABEL_LENGTH = 63;
const MIN_PROJECT_SLUG_LENGTH = 2;
const FIRST_SLUG_SUGGESTION = 2;
const MAX_SLUG_SUGGESTIONS = 50;
const MIN_PORT = 1;
const MAX_PORT = 65_535;

const DIACRITICS = /[̀-ͯ]/g;
const NON_SLUG_CHARS = /[^a-z0-9-]+/g;
const DASH_RUNS = /-{2,}/g;
const EDGE_DASHES = /^-+|-+$/g;
const SLUG_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/**
 * Normalises a free-form name into the API's slug alphabet: a lowercase
 * RFC 1123 label, accents folded rather than dropped.
 *
 * @param value Free-form name, such as a folder name
 */
export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(DIACRITICS, "")
    .toLowerCase()
    .replace(NON_SLUG_CHARS, "-")
    .replace(DASH_RUNS, "-")
    .replace(EDGE_DASHES, "")
    .slice(0, MAX_DNS_LABEL_LENGTH)
    .replace(EDGE_DASHES, "");
}

function isValidLabel(value: string): boolean {
  return value.length <= MAX_DNS_LABEL_LENGTH && SLUG_PATTERN.test(value);
}

/** Whether the API would store this project slug as-is. */
export function isValidProjectSlug(slug: string): boolean {
  return slug.length >= MIN_PROJECT_SLUG_LENGTH && isValidLabel(slug);
}

/** Whether the API would store this service name as-is. */
export function isValidServiceName(name: string): boolean {
  return isValidLabel(name);
}

/** Whether a value is a TCP port a service may listen on. */
export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= MIN_PORT && port <= MAX_PORT;
}

/**
 * First free slug derived from the one asked for, the same `-2`, `-3`…
 * sequence the console suggests.
 *
 * @param desired Slug the user asked for
 * @param taken Slugs already visible in the workspace
 */
export function suggestProjectSlug(
  desired: string,
  taken: ReadonlySet<string>,
): string {
  const candidates = Array.from({ length: MAX_SLUG_SUGGESTIONS }, (_, index) =>
    withSuffix(desired, `${FIRST_SLUG_SUGGESTION + index}`),
  );
  return candidates.find((candidate) => !taken.has(candidate)) ?? desired;
}

function withSuffix(base: string, suffix: string): string {
  const room = MAX_DNS_LABEL_LENGTH - suffix.length - 1;
  return `${slugify(base.slice(0, room))}-${suffix}`;
}
