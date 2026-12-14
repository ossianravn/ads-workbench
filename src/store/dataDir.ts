import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ConnectionDescriptor } from '../contracts/profile.ts';
import type { AuthorityGrant } from '../contracts/execution.ts';
import { AuthorityGrantSchema } from '../contracts/execution.ts';
import { ConnectionDescriptorSchema } from '../contracts/profile.ts';

export interface DataDirConfig {
  schema_version: '1.0';
  selected_workspace_path: string | null;
  /** Every workspace this data folder has opened, by id. Lets a second process (the CLI, another host) find a workspace that is not the last one opened. */
  known_workspaces?: Record<string, string>;
  trusted_authority_origins: Array<'delegated_policy' | 'trusted_host_grant' | 'local_user_grant'>;
  connections: Record<string, ConnectionDescriptor>;
}

export interface CachedQueryEntry {
  cache_key: string;
  acquired_at: string;
  completeness: 'complete' | 'partial';
  api_version: string;
  rows: unknown[];
}

export interface FieldMetadataCache {
  api_version: string;
  acquired_at: string;
  fields: Record<string, Record<string, unknown>>;
}

function writeAtomicJson(targetPath: string, data: unknown, restrictive = false): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${randomUUID()}`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  if (restrictive && process.platform !== 'win32') {
    try {
      chmodSync(tmpPath, 0o600);
    } catch {
      // best effort on unsupported filesystems
    }
  }
  renameSync(tmpPath, targetPath);
}

export class PluginDataStore {
  readonly rootDir: string;
  private readonly configPath: string;
  private readonly grantsPath: string;
  private readonly credentialsPath: string;
  private readonly queryCacheDir: string;
  private readonly fieldMetaDir: string;

  constructor(dataDir: string) {
    this.rootDir = resolve(dataDir);
    this.configPath = join(this.rootDir, 'config.json');
    this.grantsPath = join(this.rootDir, 'authorizations.json');
    this.credentialsPath = join(this.rootDir, 'credentials.local.json');
    this.queryCacheDir = join(this.rootDir, 'cache', 'queries');
    this.fieldMetaDir = join(this.rootDir, 'cache', 'field-metadata');
    mkdirSync(this.rootDir, { recursive: true });
  }

  defaultWorkspacePath(): string {
    return join(this.rootDir, 'workspaces', 'default');
  }

  isHostLocalDefaultWorkspace(workspacePath: string): boolean {
    return resolve(workspacePath) === resolve(this.defaultWorkspacePath());
  }

  loadConfig(): DataDirConfig {
    if (!existsSync(this.configPath)) {
      const initial: DataDirConfig = {
        schema_version: '1.0',
        selected_workspace_path: null,
        trusted_authority_origins: ['delegated_policy', 'trusted_host_grant', 'local_user_grant'],
        connections: {
          'synthetic-default': {
            connection_id: 'synthetic-default',
            provider: 'synthetic',
            scenario: 'search-v1',
          },
          'import-default': {
            connection_id: 'import-default',
            provider: 'import',
          },
        },
      };
      writeAtomicJson(this.configPath, initial);
      return initial;
    }
    const raw = JSON.parse(readFileSync(this.configPath, 'utf8')) as DataDirConfig;
    return raw;
  }

  saveConfig(config: DataDirConfig): void {
    writeAtomicJson(this.configPath, config);
  }

  setSelectedWorkspacePath(workspacePath: string): void {
    const cfg = this.loadConfig();
    cfg.selected_workspace_path = resolve(workspacePath);
    this.saveConfig(cfg);
  }

  getSelectedWorkspacePath(): string | null {
    return this.loadConfig().selected_workspace_path;
  }

  rememberWorkspace(workspaceId: string, workspacePath: string): void {
    const cfg = this.loadConfig();
    const target = resolve(workspacePath);
    if (cfg.known_workspaces?.[workspaceId] === target) return;
    cfg.known_workspaces = { ...(cfg.known_workspaces ?? {}), [workspaceId]: target };
    this.saveConfig(cfg);
  }

  getKnownWorkspacePath(workspaceId: string): string | null {
    return this.loadConfig().known_workspaces?.[workspaceId] ?? null;
  }

  upsertConnection(descriptor: ConnectionDescriptor): ConnectionDescriptor {
    const parsed = ConnectionDescriptorSchema.parse(descriptor);
    const cfg = this.loadConfig();
    cfg.connections[parsed.connection_id] = parsed;
    this.saveConfig(cfg);
    return parsed;
  }

  getConnection(connectionId: string): ConnectionDescriptor | undefined {
    return this.loadConfig().connections[connectionId];
  }

  listConnections(): ConnectionDescriptor[] {
    return Object.values(this.loadConfig().connections);
  }

  listAuthorityGrants(): AuthorityGrant[] {
    if (!existsSync(this.grantsPath)) return [];
    const raw = JSON.parse(readFileSync(this.grantsPath, 'utf8')) as unknown[];
    return raw.map((item) => AuthorityGrantSchema.parse(item));
  }

  saveAuthorityGrant(grant: AuthorityGrant): AuthorityGrant {
    const parsed = AuthorityGrantSchema.parse(grant);
    const existing = this.listAuthorityGrants().filter((g) => g.authority_ref !== parsed.authority_ref);
    existing.push(parsed);
    writeAtomicJson(this.grantsPath, existing, true);
    return parsed;
  }

  findAuthorityGrant(authorityRef: string): AuthorityGrant | undefined {
    return this.listAuthorityGrants().find((g) => g.authority_ref === authorityRef);
  }

  getCredentialsFilePath(): string {
    return this.credentialsPath;
  }

  readQueryCache(cacheKey: string): CachedQueryEntry | null {
    const p = join(this.queryCacheDir, `${cacheKey}.json`);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, 'utf8')) as CachedQueryEntry;
  }

  writeQueryCache(entry: CachedQueryEntry): void {
    const p = join(this.queryCacheDir, `${entry.cache_key}.json`);
    writeAtomicJson(p, entry);
  }

  readFieldMetadataCache(apiVersion: string): FieldMetadataCache | null {
    const p = join(this.fieldMetaDir, `${apiVersion}.json`);
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, 'utf8')) as FieldMetadataCache;
  }

  writeFieldMetadataCache(cache: FieldMetadataCache): void {
    const p = join(this.fieldMetaDir, `${cache.api_version}.json`);
    writeAtomicJson(p, cache);
  }
}
