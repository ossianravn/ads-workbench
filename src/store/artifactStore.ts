import {
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  closeSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DataMode, Ref } from '../contracts/common.ts';
import type { ArtifactMetadataBody } from '../contracts/outcomes.ts';
import { AppError } from '../contracts/errors.ts';
import { sha256Hex } from '../domain/canonical.ts';
import { CORE_VERSION } from '../version.ts';
import type { SqliteDb } from './sqlite.ts';

export interface StoredArtifact extends ArtifactMetadataBody {
  absolute_path: string;
}

export class ArtifactStore {
  private readonly workspaceDir: string;
  private readonly workspaceId: string;
  private readonly db: SqliteDb;

  constructor(workspaceDir: string, workspaceId: string, db: SqliteDb) {
    this.workspaceDir = resolve(workspaceDir);
    this.workspaceId = workspaceId;
    this.db = db;
    mkdirSync(join(this.workspaceDir, 'evidence'), { recursive: true });
    mkdirSync(join(this.workspaceDir, 'artifacts'), { recursive: true });
    mkdirSync(join(this.workspaceDir, 'exports'), { recursive: true });
    mkdirSync(join(this.workspaceDir, 'logs'), { recursive: true });
    this.cleanOrphanTemps(join(this.workspaceDir, 'evidence'));
    this.cleanOrphanTemps(join(this.workspaceDir, 'artifacts'));
  }

  private cleanOrphanTemps(dir: string): void {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        this.cleanOrphanTemps(full);
      } else if (entry.name.includes('.tmp-')) {
        try {
          unlinkSync(full);
        } catch {
          // ignore if currently held
        }
      }
    }
  }

  private assertContainedPath(relPath: string): string {
    const abs = resolve(this.workspaceDir, relPath);
    if (abs !== this.workspaceDir && !abs.startsWith(this.workspaceDir + sep)) {
      throw new AppError({
        code: 'INVALID_INPUT',
        message: `Artifact path escapes workspace boundary: ${relPath}`,
        retryable: false,
        operation: 'artifact.path',
      });
    }
    return abs;
  }

  writeArtifact(params: {
    artifact_id?: string;
    subdir: 'evidence' | 'artifacts' | 'exports';
    group_id: string;
    file_name: string;
    content: string | Buffer;
    mime_type: string;
    source_mode: DataMode;
    creator: string;
    related_record_refs?: Ref[];
    template?: string;
    format?: string;
  }): StoredArtifact {
    const artifactId = params.artifact_id ?? `art_${randomUUID()}`;
    const relPath = [params.subdir, params.group_id, params.file_name].join('/');
    const absPath = this.assertContainedPath(relPath);
    mkdirSync(dirname(absPath), { recursive: true });

    const buf = typeof params.content === 'string' ? Buffer.from(params.content, 'utf8') : params.content;
    const digest = `sha256:${sha256Hex(buf)}`;
    const tmpPath = `${absPath}.tmp-${process.pid}-${randomUUID()}`;
    writeFileSync(tmpPath, buf);
    renameSync(tmpPath, absPath);

    const meta: ArtifactMetadataBody = {
      artifact_id: artifactId,
      mime_type: params.mime_type,
      size_bytes: buf.byteLength,
      digest,
      creator: params.creator,
      creator_version: CORE_VERSION,
      source_mode: params.source_mode,
      relative_path: relative(this.workspaceDir, absPath).split(sep).join('/'),
      related_record_refs: params.related_record_refs ?? [],
      ...(params.template ? { template: params.template } : {}),
      ...(params.format ? { format: params.format } : {}),
    };

    this.db.run(
      `INSERT OR REPLACE INTO artifacts
       (workspace_id, artifact_id, mime_type, size_bytes, digest, creator, creator_version, source_mode, relative_path, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        this.workspaceId,
        artifactId,
        meta.mime_type,
        meta.size_bytes,
        meta.digest,
        meta.creator,
        meta.creator_version,
        meta.source_mode,
        meta.relative_path,
        JSON.stringify(meta),
        new Date().toISOString(),
      ]
    );

    return { ...meta, absolute_path: absPath };
  }

  writeJsonlArtifact(params: {
    artifact_id?: string;
    subdir: 'evidence' | 'artifacts';
    group_id: string;
    file_name: string;
    rows: unknown[];
    source_mode: DataMode;
    creator: string;
    related_record_refs?: Ref[];
  }): StoredArtifact {
    const lines = params.rows.map((r) => JSON.stringify(r)).join('\n');
    const content = lines.length > 0 ? `${lines}\n` : '';
    return this.writeArtifact({
      ...params,
      content,
      mime_type: 'application/x-ndjson',
    });
  }

  getMetadata(artifactId: string): StoredArtifact | null {
    const row = this.db.get<{ metadata_json: string }>(
      'SELECT metadata_json FROM artifacts WHERE workspace_id = ? AND artifact_id = ?',
      [this.workspaceId, artifactId]
    );
    if (!row) return null;
    const meta = JSON.parse(row.metadata_json) as ArtifactMetadataBody;
    return { ...meta, absolute_path: this.assertContainedPath(meta.relative_path) };
  }

  listMetadata(): StoredArtifact[] {
    const rows = this.db.all<{ metadata_json: string }>(
      'SELECT metadata_json FROM artifacts WHERE workspace_id = ? ORDER BY created_at DESC',
      [this.workspaceId]
    );
    return rows.map((row) => {
      const meta = JSON.parse(row.metadata_json) as ArtifactMetadataBody;
      return { ...meta, absolute_path: this.assertContainedPath(meta.relative_path) };
    });
  }

  readJsonlRows<T = Record<string, unknown>>(artifactId: string): T[] {
    const meta = this.getMetadata(artifactId);
    if (!meta || !existsSync(meta.absolute_path)) {
      throw new AppError({
        code: 'NOT_FOUND',
        message: `Artifact not found: ${artifactId}`,
        retryable: false,
        operation: 'artifact.readJsonl',
      });
    }
    const raw = readFileSync(meta.absolute_path, 'utf8');
    if (!raw.trim()) return [];
    return raw.trimEnd().split('\n').map((line) => JSON.parse(line) as T);
  }

  readSlice(artifactId: string, offset = 0, length = 8192): {
    metadata: StoredArtifact;
    content: string;
    offset: number;
    bytes_read: number;
    total_bytes: number;
    has_more: boolean;
  } {
    const meta = this.getMetadata(artifactId);
    if (!meta || !existsSync(meta.absolute_path)) {
      throw new AppError({
        code: 'NOT_FOUND',
        message: `Artifact not found: ${artifactId}`,
        retryable: false,
        operation: 'artifact.read',
      });
    }
    const cappedLength = Math.min(Math.max(1, length), 65536);
    const stat = statSync(meta.absolute_path);
    const total = stat.size;
    if (offset >= total) {
      return { metadata: meta, content: '', offset, bytes_read: 0, total_bytes: total, has_more: false };
    }
    const toRead = Math.min(cappedLength, total - offset);
    const buf = Buffer.alloc(toRead);
    const fd = openSync(meta.absolute_path, 'r');
    try {
      const bytesRead = readSync(fd, buf, 0, toRead, offset);
      const isUtf16 = meta.mime_type.includes('utf-16le');
      const content = isUtf16
        ? buf.subarray(0, bytesRead).toString('utf16le')
        : buf.subarray(0, bytesRead).toString('utf8');
      return {
        metadata: meta,
        content,
        offset,
        bytes_read: bytesRead,
        total_bytes: total,
        has_more: offset + bytesRead < total,
      };
    } finally {
      closeSync(fd);
    }
  }
}
