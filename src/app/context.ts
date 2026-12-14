import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DataMode, Scope } from '../contracts/common.ts';
import { AppError } from '../contracts/errors.ts';
import { LocalCredentialStore } from '../providers/credentials.ts';
import { LiveCccProvider } from '../providers/ccc/client.ts';
import { SyntheticCccProvider } from '../providers/ccc/syntheticCcc.ts';
import { LiveGoogleAdsProvider } from '../providers/google-ads/provider.ts';
import { SyntheticGoogleAdsProvider } from '../providers/synthetic/provider.ts';
import type { CccProvider, GoogleAdsProvider } from '../providers/types.ts';
import { PluginDataStore } from '../store/dataDir.ts';
import { WorkspaceDb } from '../store/workspaceDb.ts';

export interface AppContextOptions {
  dataDir: string;
  hostName?: string;
  hostSurface?: string;
  hostVersion?: string;
  syntheticAdsProvider?: SyntheticGoogleAdsProvider;
  syntheticCccProvider?: SyntheticCccProvider;
  liveFetchImpl?: typeof fetch;
  /** Absolute path of the CLI entry file shipped beside the running server, when known. */
  cliEntryPath?: string;
}

export class AppContext {
  readonly instanceId: string;
  readonly dataStore: PluginDataStore;
  readonly credentials: LocalCredentialStore;
  readonly hostInfo: { name: string; surface: string; version: string };
  readonly syntheticAds: SyntheticGoogleAdsProvider;
  readonly syntheticCcc: SyntheticCccProvider;
  readonly liveAds: LiveGoogleAdsProvider;
  readonly cliEntryPath: string | null;
  private readonly liveFetchImpl?: typeof fetch;
  private readonly workspacesById = new Map<string, WorkspaceDb>();
  private readonly workspacesByPath = new Map<string, WorkspaceDb>();

  constructor(opts: AppContextOptions) {
    this.instanceId = `inst_${process.pid}_${randomUUID().slice(0, 8)}`;
    this.dataStore = new PluginDataStore(opts.dataDir);
    this.credentials = new LocalCredentialStore(this.dataStore);
    this.hostInfo = {
      name: opts.hostName ?? process.env.ADS_WORKBENCH_HOST ?? 'local-mcp-host',
      surface: opts.hostSurface ?? process.env.ADS_WORKBENCH_SURFACE ?? 'stdio',
      version: opts.hostVersion ?? 'unknown',
    };
    this.liveFetchImpl = opts.liveFetchImpl;
    this.cliEntryPath = opts.cliEntryPath ?? null;
    this.syntheticAds = opts.syntheticAdsProvider ?? new SyntheticGoogleAdsProvider();
    this.syntheticCcc = opts.syntheticCccProvider ?? new SyntheticCccProvider();
    this.liveAds = new LiveGoogleAdsProvider({
      dataStore: this.dataStore,
      credentials: this.credentials,
      fetchImpl: opts.liveFetchImpl,
    });
  }

  log(event: string, data: Record<string, unknown> = {}): void {
    const safe = {
      ts: new Date().toISOString(),
      instance_id: this.instanceId,
      event,
      ...data,
    };
    process.stderr.write(`${JSON.stringify(safe)}\n`);
  }

  openWorkspace(pathInput?: string, create = true): {
    workspace: WorkspaceDb;
    storage_mode: 'explicit_user_workspace' | 'host_local_default';
  } {
    const targetPath = pathInput
      ? resolve(pathInput)
      : (this.dataStore.getSelectedWorkspacePath() ?? this.dataStore.defaultWorkspacePath());

    const ws = this.attachWorkspace(targetPath, create);
    this.dataStore.setSelectedWorkspacePath(ws.workspaceDir);
    return {
      workspace: ws,
      storage_mode: this.dataStore.isHostLocalDefaultWorkspace(ws.workspaceDir)
        ? 'host_local_default'
        : 'explicit_user_workspace',
    };
  }

  /** Opens the workspace database at a path (or returns the one already open) without changing which workspace is "last opened". */
  private attachWorkspace(targetPath: string, create: boolean): WorkspaceDb {
    // WorkspaceDb keys itself by the real path, so look up by the same spelling.
    const key = existsSync(targetPath) ? realpathSync(targetPath) : targetPath;
    const existing = this.workspacesByPath.get(key);
    if (existing) return existing;
    const ws = new WorkspaceDb(targetPath, { create, instanceId: this.instanceId });
    this.workspacesById.set(ws.workspaceId, ws);
    this.workspacesByPath.set(ws.workspaceDir, ws);
    this.dataStore.rememberWorkspace(ws.workspaceId, ws.workspaceDir);
    return ws;
  }

  requireWorkspace(workspaceId: string): WorkspaceDb {
    const cached = this.workspacesById.get(workspaceId);
    if (cached) return cached;

    // Another process (the CLI, a second host) may have opened it: look it up by id first, then
    // fall back to the last-opened pointer for data folders written before the id registry existed.
    const candidates = [this.dataStore.getKnownWorkspacePath(workspaceId), this.dataStore.getSelectedWorkspacePath()];
    for (const candidate of candidates) {
      if (!candidate) continue;
      let opened: WorkspaceDb;
      try {
        opened = this.attachWorkspace(candidate, false);
      } catch {
        continue; // folder moved or deleted since it was recorded
      }
      if (opened.workspaceId === workspaceId) return opened;
    }

    throw new AppError({
      code: 'NOT_FOUND',
      message: `Workspace '${workspaceId}' is not known in the data folder ${this.dataStore.rootDir}. Open it with ads_workspace(open) and its path; from the CLI, pass the same --data-dir the host's MCP server uses.`,
      retryable: false,
      operation: 'workspace.resolve',
    });
  }

  resolveGoogleAdsProvider(connectionId: string): { provider: GoogleAdsProvider; source_mode: DataMode } {
    const desc = this.dataStore.getConnection(connectionId);
    if (!desc) {
      throw new AppError({
        code: 'AUTH_REQUIRED',
        message: `Unknown connection '${connectionId}'. Configure it or use 'synthetic-default'. To review an account another tool can read, call ads_collect with freshness 'queries_only'.`,
        retryable: false,
        operation: 'provider.resolve',
      });
    }
    if (desc.provider === 'synthetic') {
      return { provider: this.syntheticAds, source_mode: 'synthetic' };
    }
    if (desc.provider === 'google_ads') {
      return { provider: this.liveAds, source_mode: 'live' };
    }
    throw new AppError({
      code: 'UNSUPPORTED_CAPABILITY',
      message: `Connection '${connectionId}' (provider '${desc.provider}') has no live Google Ads API provider. To review an account another tool can read, call ads_collect with freshness 'queries_only'.`,
      retryable: false,
      operation: 'provider.resolve',
    });
  }

  resolveCccProvider(connectionId?: string): { provider: CccProvider; source_mode: DataMode } {
    if (!connectionId || connectionId === 'synthetic-default' || connectionId === 'synthetic-ccc') {
      return { provider: this.syntheticCcc, source_mode: 'synthetic' };
    }
    const desc = this.dataStore.getConnection(connectionId);
    if (!desc || desc.provider !== 'ccc') {
      throw new AppError({
        code: 'AUTH_REQUIRED',
        message: `CCC connection '${connectionId}' is not configured.`,
        retryable: false,
        operation: 'ccc.resolve',
      });
    }
    return {
      provider: new LiveCccProvider({
        dataStore: this.dataStore,
        credentials: this.credentials,
        connectionId,
        fetchImpl: this.liveFetchImpl,
      }),
      source_mode: 'live',
    };
  }

  assertScopeMatchesWorkspace(scope: Scope, otherScope?: Scope): void {
    if (!otherScope) return;
    if (scope.connection_id !== otherScope.connection_id || scope.customer_id !== otherScope.customer_id) {
      throw new AppError({
        code: 'INVALID_INPUT',
        message: `Cross-account reference rejected: expected ${scope.connection_id}/${scope.customer_id}, got ${otherScope.connection_id}/${otherScope.customer_id}.`,
        retryable: false,
        operation: 'scope.validate',
        scope,
      });
    }
  }

  closeAll(): void {
    for (const ws of this.workspacesById.values()) {
      ws.close(this.instanceId);
    }
    this.workspacesById.clear();
    this.workspacesByPath.clear();
  }
}
