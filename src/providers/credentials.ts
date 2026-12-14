import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createSign, randomUUID } from 'node:crypto';
import { AppError } from '../contracts/errors.ts';
import type { PluginDataStore } from '../store/dataDir.ts';

export interface AuthorizedUserCredential {
  type: 'authorized_user';
  client_id: string;
  client_secret: string;
  refresh_token: string;
  token_uri?: string;
}

export interface ServiceAccountCredential {
  type: 'service_account';
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export interface BearerTokenCredential {
  type: 'bearer_token';
  token: string;
}

export type StoredCredential = AuthorizedUserCredential | ServiceAccountCredential | BearerTokenCredential;

interface CachedToken {
  access_token: string;
  expires_at_ms: number;
}

const GOOGLE_ADS_SCOPE = 'https://www.googleapis.com/auth/adwords';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';

export class LocalCredentialStore {
  private readonly dataStore: PluginDataStore;
  private readonly tokenCache = new Map<string, CachedToken>();
  private readonly inflightRefresh = new Map<string, Promise<string>>();

  constructor(dataStore: PluginDataStore) {
    this.dataStore = dataStore;
  }

  private readLocalMap(): Record<string, StoredCredential> {
    const filePath = this.dataStore.getCredentialsFilePath();
    if (!existsSync(filePath)) return {};
    return JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, StoredCredential>;
  }

  saveLocalCredential(refKey: string, credential: StoredCredential): string {
    const filePath = this.dataStore.getCredentialsFilePath();
    mkdirSync(dirname(filePath), { recursive: true });
    const map = this.readLocalMap();
    map[refKey] = credential;
    const tmp = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
    writeFileSync(tmp, JSON.stringify(map, null, 2), 'utf8');
    if (process.platform !== 'win32') {
      try {
        chmodSync(tmp, 0o600);
      } catch {
        // best effort
      }
    }
    renameSync(tmp, filePath);
    this.tokenCache.delete(refKey);
    return `local-store:${refKey}`;
  }

  resolveCredential(credentialRef: string): StoredCredential | null {
    if (credentialRef.startsWith('local-store:')) {
      const key = credentialRef.slice('local-store:'.length);
      return this.readLocalMap()[key] ?? null;
    }
    if (credentialRef.startsWith('file:')) {
      const target = credentialRef.slice('file:'.length);
      if (!existsSync(target)) return null;
      return JSON.parse(readFileSync(target, 'utf8')) as StoredCredential;
    }
    return null;
  }

  hasCredential(credentialRef: string): boolean {
    return this.resolveCredential(credentialRef) !== null;
  }

  async getAccessToken(connectionId: string, credentialRef: string): Promise<string> {
    const cached = this.tokenCache.get(connectionId);
    if (cached && cached.expires_at_ms > Date.now() + 60_000) {
      return cached.access_token;
    }

    const existingPromise = this.inflightRefresh.get(connectionId);
    if (existingPromise) return existingPromise;

    const refreshPromise = this.refreshAccessToken(connectionId, credentialRef).finally(() => {
      this.inflightRefresh.delete(connectionId);
    });
    this.inflightRefresh.set(connectionId, refreshPromise);
    return refreshPromise;
  }

  private async refreshAccessToken(connectionId: string, credentialRef: string): Promise<string> {
    const cred = this.resolveCredential(credentialRef);
    if (!cred) {
      throw new AppError({
        code: 'AUTH_REQUIRED',
        message: `Credentials not found for connection '${connectionId}' (ref '${credentialRef}'). Configure or authorize the connection via CLI.`,
        retryable: false,
        operation: 'credentials.resolve',
      });
    }

    if (cred.type === 'bearer_token') {
      return cred.token;
    }

    const tokenUri = cred.token_uri ?? DEFAULT_TOKEN_URI;
    const body = new URLSearchParams();

    if (cred.type === 'authorized_user') {
      body.set('grant_type', 'refresh_token');
      body.set('client_id', cred.client_id);
      body.set('client_secret', cred.client_secret);
      body.set('refresh_token', cred.refresh_token);
    } else {
      const assertion = createServiceAccountJwt(cred, tokenUri);
      body.set('grant_type', 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      body.set('assertion', assertion);
    }

    const res = await fetch(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!res.ok) {
      throw new AppError({
        code: 'AUTH_REQUIRED',
        message: `Token refresh failed for connection '${connectionId}' (HTTP ${res.status}). Re-authorize credentials for this connection.`,
        retryable: false,
        operation: 'credentials.refresh',
        provider_code: `HTTP_${res.status}`,
      });
    }

    const payload = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!payload.access_token) {
      throw new AppError({
        code: 'AUTH_REQUIRED',
        message: `OAuth token endpoint returned no access_token for connection '${connectionId}'`,
        retryable: false,
        operation: 'credentials.refresh',
      });
    }
    const expiresMs = Date.now() + (payload.expires_in ?? 3600) * 1000;
    this.tokenCache.set(connectionId, { access_token: payload.access_token, expires_at_ms: expiresMs });
    return payload.access_token;
  }
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function createServiceAccountJwt(cred: ServiceAccountCredential, audience: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: cred.client_email,
      scope: GOOGLE_ADS_SCOPE,
      aud: audience,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(cred.private_key).toString('base64url');
  return `${signingInput}.${signature}`;
}
