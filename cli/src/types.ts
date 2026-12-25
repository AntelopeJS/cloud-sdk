import type {
  Prompter,
  PrompterOptions,
  TaskList,
  Ui,
} from "@antelopejs/core/cli";

export interface ServicePath {
  path: string;
  /**
   * The Dockerfile the service builds with, relative to its path: uploaded
   * as the archive's `Dockerfile`, so two services can build one folder
   * differently.
   */
  dockerfile?: string;
}

export interface ProjectConfig {
  workspace: string;
  project: string;
  services: Record<string, ServicePath>;
}

export interface Credentials {
  apiUrl: string;
  /**
   * The console origin the session was approved on; null for a session built
   * from an access token, which does not say where the console is.
   */
  consoleUrl: string | null;
  token: string;
  workspace: string;
}

export interface GlobalOptions {
  apiUrl?: string;
  /** An access token used instead of the saved session. */
  token?: string;
  json?: boolean;
  lang?: string;
  yes?: boolean;
  /** False with `--no-browser`: links are printed, never opened. */
  browser?: boolean;
}

/** Options of `deploy` that only matter when it creates the project. */
export interface DeployOptions {
  project?: string;
  region?: string;
  port?: string;
  /** Minutes to follow one service's deployment before giving up. */
  timeout?: string;
  /** One line on what this version changes, shown in the deployment history. */
  message?: string;
}

export interface LogsOptions {
  follow?: boolean;
}

export interface LinkOptions {
  service: string[];
  dockerfile: string[];
  /** `<service>=<folder>`: the folder of its repository a service builds from. */
  root: string[];
  /** `<service>=<path>`: a path outside its root folder a push rebuilds a service for. */
  shared: string[];
}

/**
 * How a repository service builds, as `--root` and `--shared` name it: set
 * on the service through the API when the folder is linked, never written to
 * the project file, which only maps folders for uploads.
 */
export interface ServiceLayout {
  rootPath?: string;
  sharedPaths?: string[];
}

/** Options of `env set`. */
export interface EnvSetOptions {
  /** Create the variable with a value that can be read back, not as a secret. */
  plain?: boolean;
  /**
   * `--build-time` marks the variable as a build argument of the service's
   * builds, `--no-build-time` clears the mark; left out, a held variable keeps
   * its mark.
   */
  buildTime?: boolean;
}

/**
 * Options of `services maintenance-window set`, as typed: each one is
 * required, and checked before any request.
 */
export interface MaintenanceSetOptions {
  /** A day of the week, such as `sunday`. */
  day: string;
  /** The hour the window opens, 0 to 23. */
  start: string;
  /** How long it stays open, 1 to 4 hours. */
  hours: string;
  /** The IANA time zone the day and the hour are read in. */
  zone: string;
}

export interface Runtime {
  cwd: string;
  configHome: string;
  /**
   * Results on stdout, feedback on stderr: the output module of
   * `@antelopejs/core/cli`, or one on in-memory streams in tests.
   */
  ui: Ui;
  /** Progress of long work, drawn above everything else on a terminal. */
  tasks: Pick<TaskList, "start" | "run">;
  /**
   * Whether a person can answer a prompt and look at a browser: stdin and
   * stderr are terminals and the run is not in CI.
   */
  isInteractive: boolean;
  /**
   * Whether running tasks are animated on stderr. Without it — CI, pipes,
   * `--verbose`, `--quiet` — a long phase is said to be still running from
   * time to time instead.
   */
  hasLiveProgress: boolean;
  /** The prompter of one command, answering from flags first. */
  prompter(options: PrompterOptions): Prompter;
  open(url: string): Promise<void>;
  sleep(milliseconds: number): Promise<void>;
  /** Milliseconds since the epoch, injectable to test elapsed times. */
  now(): number;
  /**
   * Calls `listener` on Ctrl+C before the process exits; returns the function
   * that removes it.
   */
  onInterrupt(listener: () => void): () => void;
}
