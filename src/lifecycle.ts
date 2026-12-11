import * as vscode from "vscode";
import { ExtensionContext } from "vscode";
import { family as detectLibcFamily, version as detectLibcVersion } from "detect-libc";

import {
  clearReadabilityResult,
  createLanguageStatus,
  createReadabilitySurfaces,
  createValeOutputChannel,
} from "./ui";
import {
  ensureLanguageServerBinary,
  hasActiveClients,
  registerConfigurationWatcher,
  registerValeConfigFileWatcher,
  registerWorkspaceFolderWatcher,
  startClientsForCurrentWorkspace,
  stopAllClients,
} from "./languageServer";
import { killActiveValeProcesses } from "./cli";
import { registerCommands } from "./commands";
import { registerCodeActions } from "./codeActions";
import { VALE_CONFIG_FILE_GLOB, shouldStartForLanguages } from "./utils";

/**
 * Extension activation/deactivation - wires the other modules together but
 * contains no logic of its own.
 */
export async function activate(context: ExtensionContext): Promise<void> {
  const output = createValeOutputChannel(context);
  createReadabilitySurfaces(context);
  createLanguageStatus(context);
  context.subscriptions.push({ dispose: killActiveValeProcesses });
  // The status bar item reflects a single on-demand Show Metrics run, so
  // switching files makes it stale - hide it until re-run for the new file.
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => clearReadabilityResult())
  );
  // Purely informational, so a failure here must never abort activation (and
  // with it command registration): detect-libc's version lookup reads
  // `process.report.getReport().header`, and `getReport()` returns undefined
  // inside the extension host on some systems. See issue #129.
  let libc = "not detected";
  try {
    const libcFamily = await detectLibcFamily();
    if (libcFamily) {
      const libcVersion = await detectLibcVersion().catch(() => null);
      libc = `${libcFamily}${libcVersion ? ` ${libcVersion}` : ""}`;
    }
  } catch (error) {
    libc = `detection failed (${error instanceof Error ? error.message : String(error)})`;
  }
  output.appendLine(
    `[diagnostics] Extension host: ${vscode.env.remoteName ?? "local"}; platform: ${process.platform}/${process.arch}; libc: ${libc}; trusted: ${vscode.workspace.isTrusted}`
  );

  // Prevent multiple activations - stop existing clients if present
  if (hasActiveClients()) {
    console.log("Vale language clients already active, stopping existing clients");
    await stopAllClients();
  }

  let watchersRegistered = false;
  let serverStarted = false;
  const startLanguageServer = async () => {
    serverStarted = true;
    const serverPath = await ensureLanguageServerBinary(context);
    // Registered first, so a folder that fails to start doesn't leave the
    // window without them.
    if (!watchersRegistered) {
      registerWorkspaceFolderWatcher(context, serverPath);
      registerConfigurationWatcher(context, serverPath);
      registerValeConfigFileWatcher(context, serverPath);
      watchersRegistered = true;
    }
    await startClientsForCurrentWorkspace(serverPath, context);
  };

  // The server starts lazily: only once the workspace has a Vale config file,
  // an explicit config is selected, a document in `vale.startOnLanguages`
  // is open, or a Vale command needs it. A static `activationEvents` list can't follow a setting, so the
  // extension itself still activates on startup and decides here.
  const startOnLanguages = () =>
    vscode.workspace.getConfiguration("vale").get<string[]>("startOnLanguages") ?? [];
  const isRelevantWorkspace = async (): Promise<boolean> => {
    const openLanguages = vscode.workspace.textDocuments
      .filter((doc) => doc.uri.scheme === "file")
      .map((doc) => doc.languageId);
    if (shouldStartForLanguages(startOnLanguages(), openLanguages)) return true;
    const scopes = vscode.workspace.workspaceFolders?.length
      ? vscode.workspace.workspaceFolders.map((folder) => folder.uri)
      : [undefined];
    if (scopes.some((uri) =>
      vscode.workspace.getConfiguration("vale", uri).get<string>("valeCLI.config")?.trim()
    )) return true;
    const configs = await vscode.workspace.findFiles(
      VALE_CONFIG_FILE_GLOB,
      "**/node_modules/**",
      1
    );
    return configs.length > 0;
  };
  let checking = false;
  const startIfRelevant = async () => {
    if (serverStarted || checking) return;
    checking = true;
    try {
      if (!serverStarted && (await isRelevantWorkspace())) {
        await startWithErrorReporting();
      }
    } finally {
      checking = false;
    }
  };
  const startWithErrorReporting = async () => {
    try {
      await startLanguageServer();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      output.appendLine(`[diagnostics] Activation failed: ${detail}`);
      output.show(true);
      vscode.window.showErrorMessage(`Vale: ${detail}`, "Show Diagnostics").then(
        (choice) => {
          if (choice === "Show Diagnostics") output.show(true);
        }
      );
    }
  };
  /** For commands that need the server: starts it now if it hasn't started. */
  const ensureLanguageServerStarted = async () => {
    if (!serverStarted) await startWithErrorReporting();
  };

  registerCommands(context, startLanguageServer, ensureLanguageServerStarted);
  registerCodeActions(context);

  const configWatcher = vscode.workspace.createFileSystemWatcher(VALE_CONFIG_FILE_GLOB);
  context.subscriptions.push(
    configWatcher,
    configWatcher.onDidCreate(() => void startIfRelevant()),
    vscode.workspace.onDidOpenTextDocument(() => void startIfRelevant()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration("vale.startOnLanguages") ||
        event.affectsConfiguration("vale.valeCLI.config")
      ) void startIfRelevant();
    })
  );

  console.log("Checking whether to start the language server");
  await startIfRelevant();

  // Note: we don't run `vale sync` here even when `vale.valeCLI.syncOnStartup`
  // is enabled - that setting is passed to vale-ls via `initializationOptions`
  // (see `buildValeConfig` in config.ts), and vale-ls already runs `vale sync`
  // itself on startup when it's set. Doing it here too ran sync twice on
  // every startup.
}

export async function deactivate(): Promise<void> {
  await stopAllClients();
  console.log("Vale language server(s) stopped");
}
