import { createHash } from "node:crypto";
import type { SpawnOptionsWithoutStdio } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";

/**
 * Pure helpers with no dependency on the `vscode` module, so they can be
 * unit tested with Node's built-in test runner instead of the full
 * VS Code extension host.
 */

export const LSP_TAG = "v0.6.0";

/**
 * Config file locations Vale discovers on its own. `.config/vale.ini` was
 * added in Vale 3.25.1 (and recognised by vale-ls v0.6.0). Used to watch for
 * config edits, so keep it in step with Vale's discovery rules.
 */
export const VALE_CONFIG_FILE_PATTERNS = [
  ".vale.ini",
  "_vale.ini",
  ".config/vale.ini",
];

/** Default `vale.valeCLI.debounceMs`; matches vale-ls's own fallback. */
export const DEFAULT_DEBOUNCE_MS = 300;

/**
 * Normalises the editor-behaviour settings sent to vale-ls
 * (`lintOnChange`, `debounceMs`, `showMetrics`). vale-ls treats an *absent*
 * `lintOnChange`/`showMetrics` as on, so they are always sent explicitly:
 * `lintOnChange` defaults to on (the long-standing behaviour users expect),
 * `showMetrics` to off. `debounceMs` falls back to
 * the default unless it is a finite, non-negative number, and is rounded to
 * a whole millisecond (vale-ls parses it as an unsigned integer).
 */
export function resolveEditorBehaviorOptions(raw: {
  lintOnChange?: boolean;
  debounceMs?: number;
  showMetrics?: boolean;
}): { lintOnChange: boolean; debounceMs: number; showMetrics: boolean } {
  const debounce = raw.debounceMs;
  return {
    lintOnChange: raw.lintOnChange ?? true,
    debounceMs:
      typeof debounce === "number" && Number.isFinite(debounce) && debounce >= 0
        ? Math.round(debounce)
        : DEFAULT_DEBOUNCE_MS,
    showMetrics: raw.showMetrics ?? false,
  };
}

/** A single workspace-wide glob matching every `VALE_CONFIG_FILE_PATTERNS` entry. */
export const VALE_CONFIG_FILE_GLOB = `**/{${VALE_CONFIG_FILE_PATTERNS.join(",")}}`;

/**
 * SHA-256 digests for every vale-ls ${LSP_TAG} release archive, computed
 * from the published GitHub release assets. These must be updated whenever
 * LSP_TAG changes - see .claude/notes/vale-ls-releases.md for how to
 * regenerate them.
 */
export const EXPECTED_CHECKSUMS: Record<string, string> = {
  "vale-ls-aarch64-apple-darwin.zip":
    "ff0ffde21a5f5505aa1fc5eeb31accc4b3867c4968df5ff1d8e7d86d970c754e",
  "vale-ls-aarch64-pc-windows-msvc.zip":
    "113ffc80b115e4463ec970906b7674810480f4157ff5c963a14624bf40a3866b",
  "vale-ls-aarch64-unknown-linux-gnu.zip":
    "52365d397d2935d5e2865b381689efcbf4bde00df29e787d35214868f92cca17",
  "vale-ls-x86_64-apple-darwin.zip":
    "af4885d9d844b327a2fdc42a1bae899a84fb51b5ac8b59081d00ad1eb418015a",
  "vale-ls-x86_64-pc-windows-gnu.zip":
    "1489bd362333b8a26b1442fb2709da9ef5e998c116ccad06dc45f3e89030f20c",
  "vale-ls-x86_64-unknown-linux-gnu.zip":
    "1cf1c3dc56554b2fbf9df8795fa99e1cbf6abf76ab99e801346ee683ad18bc73",
};

/**
 * vale-ls currently publishes GNU-linked Linux binaries, not musl builds.
 * `libcFamily` is `detect-libc`'s result ("glibc", "musl", or `null` when it
 * couldn't be determined) - deliberately fails *open* on `null` rather than
 * treating "unknown" the same as "musl". `process.report`, one of
 * `detect-libc`'s detection strategies, is unavailable inside the VS Code
 * extension host (unlike a plain Node process), so on some hosts every
 * strategy can come up empty even though the environment is glibc-based;
 * blocking on that inconclusive result was a real false positive that broke
 * activation for glibc users, not a hypothetical one. See
 * https://github.com/ChrisChinchilla/vale-vscode/issues/123 and
 * `.claude/notes/glibc-detection-fix.md`.
 */
export function isUnsupportedLinuxLibc(
  processPlatform: string,
  libcFamily: string | null
): boolean {
  return processPlatform === "linux" && libcFamily === "musl";
}

export function detectArch(processArch: string): "x86_64" | "aarch64" | null {
  if (processArch === "x64") return "x86_64";
  if (processArch === "arm64") return "aarch64";
  return null;
}

export function detectPlatform(
  processPlatform: string,
  processArch: string
): string | null {
  if (processPlatform === "darwin") return "apple-darwin";
  if (processArch === "arm64" && processPlatform === "win32")
    return "pc-windows-msvc";
  if (processArch === "x64" && processPlatform === "win32")
    return "pc-windows-gnu";
  if (processPlatform === "linux") return "unknown-linux-gnu";
  return null;
}

export function getExecutableName(processPlatform: string): string {
  return processPlatform === "win32" ? "vale-ls.exe" : "vale-ls";
}

export function buildDownloadAssetName(
  processPlatform: string,
  processArch: string
): string | null {
  const arch = detectArch(processArch);
  const platform = detectPlatform(processPlatform, processArch);
  if (arch === null || platform === null) return null;
  return `vale-ls-${arch}-${platform}.zip`;
}

export function getExpectedChecksum(assetName: string): string | null {
  return EXPECTED_CHECKSUMS[assetName] ?? null;
}

export function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export function verifyChecksum(buffer: Buffer, expectedHex: string): boolean {
  return sha256Hex(buffer).toLowerCase() === expectedHex.toLowerCase();
}

/**
 * Spawn options for running the `vale` CLI. Deliberately omits `shell`;
 * passing argv as an array with no shell avoids shell-metacharacter
 * injection from untrusted values (e.g. file paths) reaching a shell.
 */
export function buildValeSpawnOptions(
  cwd: string
): SpawnOptionsWithoutStdio {
  return { cwd };
}

/**
 * The Vale subcommand in `args` (e.g. `sync`, `ls-config`): the first
 * argument that is not a flag, so a leading `--config=...` or `--no-global`
 * is skipped. Falls back to the first argument, or `vale`, for error text.
 */
export function valeCommandName(args: readonly string[]): string {
  return args.find((arg) => !arg.startsWith("-")) ?? args[0] ?? "vale";
}

/**
 * Builds the combined Vale filter expression `vale.valeCLI.minAlertLevel`,
 * `vale.enableSpellcheck`, and the freeform `vale.valeCLI.filter` setting
 * translate to, since vale-ls only accepts a single `filter` option rather
 * than these settings directly. `customFilter` is parenthesized before
 * being AND-ed in, since it may itself contain a top-level `or`.
 */
export function buildValeFilterExpression(
  minAlertLevel: string,
  enableSpellcheck: boolean,
  customFilter = ""
): string {
  const filters: string[] = [];

  if (minAlertLevel === "suggestion") {
    filters.push(`.Level in ["suggestion", "warning", "error"]`);
  } else if (minAlertLevel === "warning") {
    filters.push(`.Level in ["warning", "error"]`);
  } else if (minAlertLevel === "error") {
    filters.push(`.Level in ["error"]`);
  }

  if (!enableSpellcheck) {
    filters.push(`.Extends != "spelling"`);
  }

  if (customFilter.trim()) {
    filters.push(`(${customFilter.trim()})`);
  }

  return filters.join(" and ");
}

/**
 * Computes the Flesch-Kincaid grade level from `vale ls-metrics` counts,
 * per Vale's own documented formula:
 * `0.39 * (words / sentences) + 11.8 * (syllables / words) - 15.59`.
 * Returns `null` when there isn't enough content to divide by (no words or
 * no sentences), e.g. an empty file.
 */
export function computeFleschKincaidGrade(
  words: number | undefined,
  sentences: number | undefined,
  syllables: number | undefined
): number | null {
  if (!words || !sentences || !syllables) return null;
  return 0.39 * (words / sentences) + 11.8 * (syllables / words) - 15.59;
}

/**
 * Whether to warn the user that a dirty (unsaved) document's saved-on-disk
 * content is what a direct CLI command (e.g. Show Readability Metrics) will
 * actually read, since those commands operate on the file on disk rather
 * than the editor buffer. Governed by
 * `vale.doNotShowWarningForFileToBeSavedBeforeLinting`.
 */
export function shouldWarnBeforeLinting(
  isDirty: boolean,
  doNotShowWarning: boolean
): boolean {
  return isDirty && !doNotShowWarning;
}

/**
 * Caps the diagnostics vale-ls reports for one file to `maxProblems`,
 * implementing `vale.maxNumberOfProblems` client-side since vale-ls itself
 * has no such limit. A non-positive or missing `maxProblems` is treated as
 * "no limit".
 */
export function capDiagnostics<T>(
  diagnostics: readonly T[],
  maxProblems: number | undefined
): readonly T[] {
  if (!maxProblems || maxProblems <= 0 || diagnostics.length <= maxProblems) {
    return diagnostics;
  }
  return diagnostics.slice(0, maxProblems);
}

/**
 * Sanitizes a word/phrase before it's appended as a line to a vocabulary
 * file (`accept.txt`/`reject.txt`). Vale reads these files one entry per
 * line, so an entry containing a newline would silently inject extra
 * lines (e.g. additional accept/reject rules, or Vale regex directives)
 * beyond what the user submitted. Returns an empty string when nothing
 * usable remains, which the caller treats as invalid input.
 */
export function sanitizeVocabularyWord(word: string): string {
  return word.replace(/[\r\n]+/g, " ").trim();
}

/**
 * Quotes `value` for safe embedding as a literal in a POSIX shell script
 * (single-quoted, with embedded `'` escaped as `'\''`). Used when writing
 * the Docker wrapper script: unlike `spawn`'s argv array, text baked into a
 * script file is interpreted by a shell, so paths/args containing spaces or
 * shell metacharacters must be quoted to avoid injection.
 */
export function shellQuoteSingle(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Builds the argv for running `vale` inside a Docker container, mounting
 * `workspaceRoot` onto the identical path inside the container so no path
 * translation is needed anywhere else - vale-ls and the rest of the
 * extension already pass around host-absolute paths end-to-end (see
 * `resolveConfigPath` and the `cwd: workspaceRoot` fix for glob sections).
 *
 * Deliberately does not prepend a `"vale"` command: the default
 * `jdkato/vale` image (and any image following its convention) already
 * sets `ENTRYPOINT ["/bin/vale"]`, so `valeArgs` are the container's actual
 * argv - adding a literal `"vale"` would make Vale see it as an unwanted
 * extra positional argument and misparse every subcommand.
 *
 * Includes `-i` (keep stdin open) for parity with the Windows proxy
 * (`native/vale-docker-proxy`), which forwards stdin explicitly - without
 * it, the container's stdin is closed immediately regardless of what the
 * host process has open, silently dropping anything vale-ls pipes in.
 */
export function buildDockerRunArgs(
  image: string,
  workspaceRoot: string,
  valeArgs: string[],
  extraArgs: string[] = []
): string[] {
  return [
    "run",
    "--rm",
    "-i",
    "-v",
    `${workspaceRoot}:${workspaceRoot}`,
    "-w",
    workspaceRoot,
    ...extraArgs,
    image,
    ...valeArgs,
  ];
}

/**
 * Maps `process.arch` to the architecture suffix `vale-docker-proxy`'s
 * shipped binaries use (`native/vale-docker-proxy/bin/
 * vale-docker-proxy-windows-<arch>.exe`), or `null` when this extension
 * doesn't build a proxy for that architecture. Distinct from `detectArch`,
 * which uses Rust-target-triple-style names (`x86_64`/`aarch64`) for the
 * unrelated vale-ls download asset names.
 */
export function resolveWindowsDockerProxyArch(
  processArch: string
): "x64" | "arm64" | null {
  if (processArch === "x64") return "x64";
  if (processArch === "arm64") return "arm64";
  return null;
}

export interface DockerOptions {
  image: string;
  extraArgs: string[];
  proxyPath?: string;
}

export interface ValeExecutionOptions {
  binaryPath: string;
  docker?: DockerOptions;
  dockerUnavailableReason?: string;
}

/** Resolves the executable used by both vale-ls and direct Vale commands. */
export function resolveValeExecutionSettings(
  binaryPath: string | undefined,
  dockerEnabled: boolean,
  workspaceRoot: string | undefined,
  platform: string,
  dockerImage: string | undefined,
  dockerExtraArgs: string[] | undefined,
  windowsProxyPath?: string,
  windowsProxyUnavailableReason?: string
): ValeExecutionOptions {
  const localBinaryPath = binaryPath || "vale";
  if (!dockerEnabled) {
    return { binaryPath: localBinaryPath };
  }

  if (!workspaceRoot) {
    return {
      binaryPath: localBinaryPath,
      dockerUnavailableReason:
        "Docker mode requires a workspace folder and has been ignored for this window.",
    };
  }

  if (platform === "win32" && !windowsProxyPath) {
    return {
      binaryPath: localBinaryPath,
      dockerUnavailableReason:
        windowsProxyUnavailableReason ??
        "Docker mode requires the Windows Docker proxy, which isn't available. Using the configured local Vale binary instead.",
    };
  }

  return {
    binaryPath: localBinaryPath,
    docker: {
      image: dockerImage || "jdkato/vale",
      extraArgs: dockerExtraArgs ?? [],
      ...(platform === "win32" && windowsProxyPath
        ? { proxyPath: windowsProxyPath }
        : {}),
    },
  };
}

export function buildDockerProxyEnvironment(
  docker: DockerOptions,
  workspaceRoot: string
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    VALE_DOCKER_PROXY_CONFIG: JSON.stringify({
      image: docker.image,
      root: workspaceRoot,
      extraArgs: docker.extraArgs,
    }),
  };
}

/**
 * Generates the content of the wrapper script vale-ls's `valeBinaryPath`
 * points at when Docker mode is enabled. vale-ls spawns `valeBinaryPath`
 * directly with no shell, so it needs a real executable file rather than a
 * bare `docker run ...` command line. vale-ls invokes `valeBinaryPath`
 * exactly as it would a normal `vale` binary (i.e. with vale's own args,
 * not prefixed by the word "vale"), and the default `jdkato/vale` image
 * already sets `ENTRYPOINT ["/bin/vale"]` - so, like `buildDockerRunArgs`,
 * this doesn't add a literal `"vale"` before the forwarded arguments.
 * Also includes `-i` for the same stdin-parity reason as `buildDockerRunArgs`.
 */
export function buildDockerWrapperScript(
  image: string,
  workspaceRoot: string,
  extraArgs: string[] = []
): string {
  const dockerArgs = [
    "run",
    "--rm",
    "-i",
    "-v",
    shellQuoteSingle(`${workspaceRoot}:${workspaceRoot}`),
    "-w",
    shellQuoteSingle(workspaceRoot),
    ...extraArgs.map(shellQuoteSingle),
    shellQuoteSingle(image),
  ].join(" ");
  return `#!/usr/bin/env bash\nset -e\nexec docker ${dockerArgs} "$@"\n`;
}

/** Outcome of running one diagnostic probe command (see `probeExecutable` in `cli.ts`). */
export interface ProbeResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  /** Set when the process couldn't be spawned at all (e.g. `ENOENT`). */
  spawnError?: string;
  timedOut?: boolean;
}

const MAX_PROBE_OUTPUT_LENGTH = 1000;

function truncateProbeOutput(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_PROBE_OUTPUT_LENGTH
    ? `${trimmed.slice(0, MAX_PROBE_OUTPUT_LENGTH)}... (truncated)`
    : trimmed;
}

/**
 * Renders a probe result as Output-channel lines. Docker/Podman failures
 * otherwise reach the user only as vale-ls's own `expected value at line 1
 * column 1` JSON parse error, hiding the real stderr - see
 * https://github.com/ChrisChinchilla/vale-vscode/issues/129.
 */
export function formatProbeResult(label: string, result: ProbeResult): string[] {
  if (result.spawnError) {
    return [`${label}: could not start (${result.spawnError})`];
  }
  if (result.timedOut) {
    return [`${label}: timed out`];
  }
  const lines = [`${label}: exit code ${result.exitCode}`];
  const stdout = truncateProbeOutput(result.stdout);
  const stderr = truncateProbeOutput(result.stderr);
  if (stdout) lines.push(`${label} stdout: ${stdout}`);
  if (stderr) lines.push(`${label} stderr: ${stderr}`);
  if (result.exitCode === 0 && !stdout) {
    lines.push(`${label}: succeeded but produced no output`);
  }
  return lines;
}

/** True when a probe ran and exited 0 with non-empty stdout. */
export function isProbeSuccessful(result: ProbeResult): boolean {
  return (
    !result.spawnError &&
    !result.timedOut &&
    result.exitCode === 0 &&
    result.stdout.trim().length > 0
  );
}

/**
 * The subset of vale-ls's raw alert JSON (see its `ValeAlert`/`ValeAction`
 * structs) that we need. vale-ls attaches this as each diagnostic's LSP
 * `data` field; vscode-languageclient carries it through at runtime as
 * `diagnostic.data`, but it's not guaranteed to be present or to have an
 * `Action` - not every alert is actionable, and some LSP transports drop
 * unrecognized fields. An earlier version of this extension read
 * `alert.Action.Name` with no guard, which crashed the whole code action
 * provider (and any diagnostics rendered from it) whenever an alert lacked
 * an `Action` - see https://github.com/ChrisChinchilla/vale-vscode/issues/25.
 */
export interface ValeAlertData {
  Action?: {
    Name?: string;
    Params?: string[];
  };
}

/**
 * Extracts the "Replace with '...'" candidates for a substitution-rule
 * alert (e.g. `whatif: what if|options|more`) from vale-ls's alert data,
 * reading them straight out of the `data` field instead of going through
 * its `fix` RPC, which has historically collapsed multiple alternatives
 * into duplicates. Returns an empty array for anything that isn't a
 * `replace` action with at least one param, including missing/malformed
 * `data` - deliberately tolerant, since a malformed alert should just
 * produce no quick fixes rather than crash the provider (see
 * `ValeAlertData` above). https://github.com/ChrisChinchilla/vale-vscode/issues/7
 */
export function getSubstitutionReplacements(
  data: ValeAlertData | undefined
): string[] {
  const action = data?.Action;
  if (action?.Name !== "replace" || !action.Params?.length) return [];
  return action.Params;
}

/**
 * True for alert data vale-ls's own `fix` RPC would have turned into a
 * `replace`-action quick fix - the case `getSubstitutionReplacements`
 * above now owns. Used to filter those out of what the server returns so
 * they don't stack with our own, correct ones in the same lightbulb menu.
 */
export function isServerReplaceAction(data: ValeAlertData | undefined): boolean {
  return data?.Action?.Name === "replace";
}

/**
 * The oldest Vale CLI version whose `--filter` flag accepts a raw filter
 * expression (e.g. `.Level in ["suggestion", "warning", "error"]`) rather
 * than only a file path or a named asset on `StylesPath`. Older versions
 * fail every lint with `filter '<expr>' not found` as soon as any filter is
 * sent - which happens by default, since `vale.enableSpellcheck` defaults
 * to `false` and `buildValeFilterExpression` always emits
 * `.Extends != "spelling"` in that case. Fixed upstream in
 * https://github.com/errata-ai/vale/commit/c33614918 ("fix: support filters
 * through strings or files"), first released in this version. See
 * https://github.com/ChrisChinchilla/vale-vscode/issues/63 and
 * `.claude/notes/vale-filter-version-check.md`.
 */
export const MIN_VALE_FILTER_VERSION: [number, number, number] = [3, 10, 0];

/**
 * First Vale release that discovers `.config/vale.ini` on its own (3.25.1).
 * An older Vale silently ignores such a file, so linting would run with no
 * project configuration.
 */
export const MIN_VALE_CONFIG_DIR_VERSION: [number, number, number] = [3, 25, 1];

/** Formats a version tuple as `X.Y.Z`. */
export function formatValeVersion(version: [number, number, number]): string {
  return version.join(".");
}

/**
 * One-line summary of a `vale --version` probe for the diagnostics log:
 * `Vale 3.18.0`, or an explanation when the version couldn't be read.
 */
export function describeValeVersion(output: string | null): string {
  if (!output) return "Vale version could not be determined";
  const version = parseValeVersion(output);
  return version
    ? `Vale ${formatValeVersion(version)}`
    : `Vale version could not be parsed from "${output.trim()}"`;
}

/**
 * Parses a `vale --version` output line (e.g. `vale version 3.18.0`, or a
 * bare `3.18.0`) into a `[major, minor, patch]` tuple. Returns `null` for
 * anything that doesn't contain a recognizable `X.Y.Z` version.
 */
export function parseValeVersion(
  output: string
): [number, number, number] | null {
  const match = output.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** True when `version` is greater than or equal to `minimum`. */
export function isVersionAtLeast(
  version: [number, number, number],
  minimum: [number, number, number]
): boolean {
  for (let i = 0; i < 3; i++) {
    if (version[i] !== minimum[i]) return version[i] > minimum[i];
  }
  return true;
}

/**
 * Builds the `--config` argv prefix for a direct Vale CLI invocation
 * (Sync/Show Configuration/Show Readability Metrics/vocabulary lookups),
 * given `vale.valeCLI.config` already resolved to an absolute path by
 * `resolveConfigPath`. Without this, those commands relied entirely on
 * Vale's own ancestor-search config discovery from the working directory,
 * which never finds a config file that lives in a subdirectory rather than
 * at or above the search's starting point - exactly the case for a
 * `vale.valeCLI.config` like `src/config/.vale.ini`, where linting (which
 * *does* send `configPath` to vale-ls) worked but these commands silently
 * used the wrong (or no) config and failed. See
 * https://github.com/ChrisChinchilla/vale-vscode/issues/100.
 *
 * `noGlobal` adds `--no-global` (`vale.valeCLI.noGlobal`), matching what
 * vale-ls does for its own calls. See
 * https://github.com/ChrisChinchilla/vale-vscode/issues/132.
 */
export function buildValeConfigArgs(
  configPath: string,
  noGlobal = false
): string[] {
  return [
    ...(configPath ? ["--config", configPath] : []),
    // Stops Vale merging the user-level .vale.ini into the project config.
    ...(noGlobal ? ["--no-global"] : []),
  ];
}

/**
 * Shared expansion for both `vale.valeCLI.config` and `vale.valeCLI.path`:
 * `~`/`${userHome}` and `${env:VAR}` resolve unconditionally (they don't
 * need a workspace), then `${workspaceFolder}` or a bare relative path
 * resolve against `workspaceRoot` when one is available - e.g. a
 * single-file (no-folder) window, where such a path is left as-is rather
 * than guessed at. See https://github.com/ChrisChinchilla/vale-vscode/issues/122.
 */
function expandPathSetting(
  rawPath: string,
  workspaceRoot: string | undefined
): string {
  if (!rawPath) return rawPath;

  let expanded = rawPath;

  if (expanded === "~" || expanded.startsWith("~/") || expanded.startsWith("~\\")) {
    expanded = path.join(os.homedir(), expanded.slice(1));
  }

  expanded = expanded.replace(/\$\{userHome\}/g, os.homedir());
  expanded = expanded.replace(
    /\$\{env:([^}]+)\}/g,
    (_match, name: string) => process.env[name] ?? ""
  );

  if (workspaceRoot) {
    if (expanded.includes("${workspaceFolder}")) {
      expanded = expanded.replace(/\$\{workspaceFolder\}/g, workspaceRoot);
    } else if (!path.isAbsolute(expanded)) {
      expanded = path.join(workspaceRoot, expanded);
    }
  }

  return expanded;
}

export function resolveConfigPath(
  configPathRaw: string,
  workspaceRoot?: string
): string {
  const resolvedConfigPath = expandPathSetting(configPathRaw, workspaceRoot);

  return resolvedConfigPath;
}

/**
 * Expands executable paths while preserving bare command names for PATH
 * lookup. Ignore workspace-relative executables in Restricted Mode, even
 * when the setting comes from user configuration. An empty result selects
 * the normal PATH / language-server-managed fallback.
 */
export function resolveValeBinaryPath(
  rawPath: string,
  workspaceRoot?: string,
  isWorkspaceTrusted = true
): string {
  const expanded = expandPathSetting(rawPath, undefined);
  const usesWorkspace = expanded.includes("${workspaceFolder}");
  const isBareCommand = expanded.length > 0 &&
    !/[\\/:]/.test(expanded) && expanded !== "." && expanded !== "..";

  if (!isWorkspaceTrusted &&
      (usesWorkspace || (!path.isAbsolute(expanded) && !isBareCommand))) {
    return "";
  }
  if (isBareCommand && !usesWorkspace) return expanded;

  // Expansion has already happened; only resolve the workspace portion here.
  if (workspaceRoot && usesWorkspace) {
    return expanded.replace(/\$\{workspaceFolder\}/g, () => workspaceRoot);
  }
  return workspaceRoot && expanded && !path.isAbsolute(expanded)
    ? path.join(workspaceRoot, expanded)
    : expanded;
}

/**
 * A reference-counted registry of shared registrations.
 *
 * Every workspace folder's vale-ls advertises the same command names, and a
 * name can only be registered with VS Code once - so the first owner
 * registers it, later owners share it, and the registration is disposed when
 * the last owner releases it. Pure bookkeeping, so the routing in
 * `languageServer.ts` stays testable.
 */
export class SharedRegistry<T> {
  private entries = new Map<string, { value: T; refs: number }>();
  private owned = new Map<unknown, string[]>();

  constructor(
    private create: (name: string) => T,
    private destroy: (value: T) => void
  ) {}

  /** Registers `names` for `owner`, creating each name's value on first use. */
  acquire(owner: unknown, names: string[]): void {
    this.owned.set(owner, names);
    for (const name of names) {
      const existing = this.entries.get(name);
      if (existing) {
        existing.refs += 1;
        continue;
      }
      this.entries.set(name, { value: this.create(name), refs: 1 });
    }
  }

  /** Releases `owner`'s names, destroying any it held the last claim on. */
  release(owner: unknown): void {
    const names = this.owned.get(owner) ?? [];
    this.owned.delete(owner);
    for (const name of names) {
      const entry = this.entries.get(name);
      if (!entry) {
        continue;
      }
      entry.refs -= 1;
      if (entry.refs <= 0) {
        this.destroy(entry.value);
        this.entries.delete(name);
      }
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }
}

/** Lifecycle state of one vale-ls client (one per workspace folder). */
export type ClientState = "starting" | "ready" | "error";

export interface ClientStatus {
  name: string;
  state: ClientState;
  detail?: string;
}

export interface LanguageStatusSummary {
  text: string;
  detail: string;
  severity: "information" | "warning" | "error";
  busy: boolean;
}

/**
 * Collapses every client's state (plus the count of open configuration
 * errors reported by vale-ls) into the single Language Status entry shown
 * for Vale. Failures outrank configuration errors, which outrank "starting".
 */
export function summarizeLanguageStatus(
  clients: readonly ClientStatus[],
  configErrorCount: number
): LanguageStatusSummary {
  const failed = clients.filter((c) => c.state === "error");
  if (failed.length > 0) {
    return {
      text: "Vale: Error",
      detail: failed
        .map((c) => (c.detail ? `${c.name}: ${c.detail}` : c.name))
        .join("; "),
      severity: "error",
      busy: false,
    };
  }
  if (configErrorCount > 0) {
    return {
      text: "Vale: Configuration error",
      detail: `${configErrorCount} configuration problem${configErrorCount === 1 ? "" : "s"} - see the Problems view`,
      severity: "error",
      busy: false,
    };
  }
  if (clients.some((c) => c.state === "starting")) {
    return {
      text: "Vale: Starting",
      detail: "The Vale language server is starting",
      severity: "information",
      busy: true,
    };
  }
  if (clients.length === 0) {
    return {
      text: "Vale: Not running",
      detail:
        "No Vale language server is running. It starts when you open a supported file or run a Vale command.",
      severity: "information",
      busy: false,
    };
  }
  return {
    text: "Vale: Ready",
    detail: "The Vale language server is running",
    severity: "information",
    busy: false,
  };
}

/**
 * True for the diagnostic codes vale-ls uses when Vale itself fails to load
 * a configuration or rule (`E100`, `E201`, ...), as opposed to the rule
 * names (`Vale.Spelling`, `Microsoft.Contractions`) of ordinary prose alerts.
 */
export function isValeConfigErrorCode(
  code: string | number | { value: string | number } | undefined
): boolean {
  const value = typeof code === "object" && code !== null ? code.value : code;
  return typeof value === "string" && /^E\d+$/.test(value);
}

/**
 * Value to store in `vale.valeCLI.config` for a file the user picked:
 * relative (forward-slash) when it sits inside the workspace folder, so the
 * setting stays portable across machines, absolute otherwise.
 */
export function toConfigSettingValue(
  selectedPath: string,
  workspaceRoot: string | undefined
): string {
  if (workspaceRoot) {
    const relative = path.relative(workspaceRoot, selectedPath);
    if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
      return relative.split(path.sep).join("/");
    }
  }
  return selectedPath;
}

/**
 * Prepares `vale ls-config` output for display in an editor tab: pretty
 * JSON when it parses (tolerating any warning text printed before the
 * object), plain text otherwise.
 */
export function formatConfigOutput(raw: string): {
  content: string;
  language: "json" | "plaintext";
} {
  const trimmed = raw.trim();
  const candidates = [trimmed];
  const brace = trimmed.indexOf("{");
  if (brace > 0) candidates.push(trimmed.slice(brace));
  for (const candidate of candidates) {
    try {
      return {
        content: JSON.stringify(JSON.parse(candidate), null, 2) + "\n",
        language: "json",
      };
    } catch {
      // try the next candidate
    }
  }
  return { content: trimmed + "\n", language: "plaintext" };
}

/** Where the Vale that lints your files comes from. */
export type ValeSource = "custom" | "path" | "managed";

export interface ValeSourceChoice {
  source: ValeSource;
  /** The executable the extension's own CLI calls (Sync, Show Configuration, ...) run. */
  binaryPath: string;
  /** Sent to vale-ls as `valeBinaryPath`; `undefined` lets it use its managed copy. */
  languageServerPath: string | undefined;
  /** Sent to vale-ls as `installVale`: whether it downloads its own copy. */
  installVale: boolean;
}

/**
 * Chooses which Vale to run. An explicit `vale.valeCLI.path` always wins;
 * otherwise the Vale on `PATH` is used, unless `alwaysManaged`
 * (`vale.valeCLI.installVale`) asks for the language server's own copy, which
 * is also the fallback when there is no Vale on `PATH`. The `PATH` copy has
 * to be pinned explicitly because vale-ls prefers a managed copy that already
 * exists over `PATH`.
 */
export function resolveValeSource(input: {
  customPath?: string;
  alwaysManaged: boolean;
  pathVale?: string;
  managedExe: string;
}): ValeSourceChoice {
  if (input.customPath) {
    return {
      source: "custom",
      binaryPath: input.customPath,
      languageServerPath: input.customPath,
      installVale: false,
    };
  }
  if (!input.alwaysManaged && input.pathVale) {
    return {
      source: "path",
      binaryPath: input.pathVale,
      languageServerPath: input.pathVale,
      installVale: false,
    };
  }
  return {
    source: "managed",
    binaryPath: input.managedExe,
    languageServerPath: undefined,
    installVale: true,
  };
}

/**
 * The first `name` (`name.exe` on Windows) in `pathEnv` for which `isFile`
 * is true, or `undefined`.
 */
export function findExecutableOnPath(
  name: string,
  pathEnv: string | undefined,
  platform: string,
  isFile: (candidate: string) => boolean
): string | undefined {
  if (!pathEnv) return undefined;
  const windows = platform === "win32";
  const pathApi = windows ? path.win32 : path.posix;
  const fileName = windows ? `${name}.exe` : name;
  for (const dir of pathEnv.split(windows ? ";" : ":")) {
    if (!dir) continue;
    const candidate = pathApi.join(dir, fileName);
    if (isFile(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Where vale-ls keeps its managed Vale: a `vale_bin` folder next to its own
 * executable, which lives in `installDir`.
 */
export function managedValeExePath(installDir: string, platform: string): string {
  const windows = platform === "win32";
  return (windows ? path.win32 : path.posix).join(
    installDir,
    "vale_bin",
    windows ? "vale.exe" : "vale"
  );
}

/**
 * Whether to start the language server given `vale.startOnLanguages` and the
 * language IDs of the documents that are open. A `"*"` entry means always.
 */
export function shouldStartForLanguages(
  configured: readonly string[],
  openLanguageIds: Iterable<string>
): boolean {
  if (configured.includes("*")) return true;
  for (const id of openLanguageIds) {
    if (configured.includes(id)) return true;
  }
  return false;
}

/** The parts of `vale ls-config` output that say which files Vale lints. */
export interface ValeGlobConfig {
  SBaseStyles?: Record<string, unknown> | null;
  SChecks?: Record<string, unknown> | null;
  GChecks?: Record<string, unknown> | null;
  GBaseStyles?: Record<string, unknown> | unknown[] | null;
  Formats?: Record<string, string> | null;
  Paths?: string[] | null;
}

/**
 * Whether a VS Code pattern can stand in for a Vale section glob. A leading
 * `!` negates the section, and without `**` Vale's `*` and `?` also match
 * `/`, so `docs/*.md` covers `docs/guide/intro.md`.
 */
function canNarrowTo(glob: string): boolean {
  if (glob.startsWith("!")) return false;
  if (glob.includes("**")) return true;
  return !glob.includes("/") && !/\?|.\*/.test(glob);
}

/**
 * Builds the absolute file patterns the language client should send to
 * vale-ls, from the section globs in the Vale config (`[*.md]`,
 * `[docs/**\/*.rst]`) and the extensions it maps with `[formats]`. Vale's
 * config files and the rule files on its `StylesPath` are always included,
 * since vale-ls offers hover and completion for them. Returns `undefined`,
 * meaning "every file", when the config cannot be read, has no sections,
 * applies styles to everything, or has a glob VS Code can't match the way
 * Vale does - so narrowing never hides a file Vale would have linted, and
 * config errors still surface.
 */
export function buildDocumentSelectorPatterns(
  folderPath: string | undefined,
  config: ValeGlobConfig | null | undefined
): string[] | undefined {
  if (!config) return undefined;
  const hasGlobalRules =
    Object.keys(config.GBaseStyles ?? {}).length > 0 ||
    Object.keys(config.GChecks ?? {}).length > 0;
  const globs = [...new Set([
    ...Object.keys(config.SBaseStyles ?? {}),
    ...Object.keys(config.SChecks ?? {}),
  ])].map((raw) => raw.replace(/\\/g, "/").replace(/^\.\//, ""));
  if (
    hasGlobalRules ||
    globs.length === 0 ||
    globs.includes("*") ||
    !globs.every(canNarrowTo)
  ) {
    return undefined;
  }

  const root = folderPath?.replace(/\\/g, "/").replace(/\/+$/, "");
  const anywhere = (glob: string) => (root ? `${root}/**/${glob}` : `**/${glob}`);
  const patterns = new Set<string>();
  for (const glob of globs) {
    patterns.add(glob.includes("/") ? (root ? `${root}/${glob}` : `**/${glob}`) : anywhere(glob));
  }
  for (const extension of Object.keys(config.Formats ?? {})) {
    patterns.add(anywhere(`*.${extension.replace(/^\./, "")}`));
  }
  for (const name of VALE_CONFIG_FILE_PATTERNS) {
    patterns.add(anywhere(name));
  }
  // Rule files, for the styles directories inside this folder. The folder's
  // own spelling of the path is kept: Windows drive letters differ in case.
  for (const raw of config.Paths ?? []) {
    const dir = raw.replace(/\\/g, "/").replace(/\/+$/, "");
    if (!root) {
      patterns.add(`${dir}/**/*.yml`);
    } else if (`${dir}/`.toLowerCase().startsWith(`${root}/`.toLowerCase())) {
      patterns.add(`${root}${dir.slice(root.length)}/**/*.yml`);
    }
  }
  return [...patterns];
}

/**
 * Whether **Vale: Sync** should run through the language server (its
 * `cli.sync` command) instead of the extension running `vale sync` itself.
 * Only when the user asks (`vale.valeCLI.syncViaLanguageServer`), or when
 * there is no Vale on `PATH` so the only Vale is the server's managed copy.
 * Docker, an explicit `vale.valeCLI.path`, and an explicitly chosen managed
 * copy (`alwaysManaged`) keep the direct call, which streams output and can
 * be cancelled.
 */
export function shouldSyncViaLanguageServer(input: {
  explicit: boolean;
  dockerActive: boolean;
  source: ValeSource;
  alwaysManaged: boolean;
}): boolean {
  if (input.explicit) return true;
  if (input.dockerActive) return false;
  return input.source === "managed" && !input.alwaysManaged;
}
