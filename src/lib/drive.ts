import { getAllRecords, mergeRatingRecords, putRecordsBatch, type RatingRecord } from "./db";
import { parseBackupJson } from "./exports";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const SYNC_FILENAME = "moviescores.json";
const CLIENT_ID_STORAGE_KEY = "scorethis:google_client_id";

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}

interface GisTokenClient {
  requestAccessToken: (opts?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GisTokenResponse) => void;
          }) => GisTokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

let accessToken: string | null = null;
let tokenExpiresAt = 0;
let gisLoaded = false;

export function getStoredClientIdOverride(): string | null {
  try {
    return localStorage.getItem(CLIENT_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredClientIdOverride(id: string | null): void {
  try {
    if (!id || !id.trim()) localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
    else localStorage.setItem(CLIENT_ID_STORAGE_KEY, id.trim());
  } catch {
    // Non-fatal
  }
}

export function isDriveSignedIn(): boolean {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - 30_000);
}

function loadGisScript(): Promise<void> {
  if (gisLoaded && window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing && window.google?.accounts?.oauth2) {
      gisLoaded = true;
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => {
      gisLoaded = true;
      resolve();
    };
    script.onerror = () => reject(new Error("Could not load Google Sign-In"));
    document.head.append(script);
  });
}

export async function signInWithGoogle(clientId: string): Promise<void> {
  await loadGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) throw new Error("Google Sign-In unavailable");

  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error ?? "Sign-in cancelled"));
          return;
        }
        accessToken = resp.access_token;
        tokenExpiresAt = Date.now() + (resp.expires_in ?? 3500) * 1000;
        resolve();
      },
    });
    client.requestAccessToken({ prompt: "" });
  });
}

export function signOutGoogle(): void {
  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    window.google.accounts.oauth2.revoke(accessToken);
  }
  accessToken = null;
  tokenExpiresAt = 0;
}

async function findSyncFileId(token: string): Promise<string | null> {
  const params = new URLSearchParams({
    spaces: "appDataFolder",
    q: `name = '${SYNC_FILENAME}' and trashed = false`,
    fields: "files(id)",
    pageSize: "1",
  });
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Drive list failed (${res.status})`);
  const data = (await res.json()) as { files?: Array<{ id?: string }> };
  return data.files?.[0]?.id ?? null;
}

async function downloadSyncFile(token: string, fileId: string): Promise<RatingRecord[]> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) throw new Error(`Drive download failed (${res.status})`);
  const text = await res.text();
  return parseBackupJson(text);
}

async function uploadSyncFile(
  token: string,
  fileId: string | null,
  records: RatingRecord[]
): Promise<void> {
  const payload = JSON.stringify({ version: 1, ratings: records });

  if (fileId) {
    const res = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: payload,
      }
    );
    if (!res.ok) throw new Error(`Drive update failed (${res.status})`);
    return;
  }

  const boundary = "scorethis_sync_boundary";
  const metadata = JSON.stringify({
    name: SYNC_FILENAME,
    parents: ["appDataFolder"],
  });
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    metadata,
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    payload,
    `--${boundary}--`,
  ].join("\r\n");

  const res = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!res.ok) throw new Error(`Drive create failed (${res.status})`);
}

/**
 * Full bidirectional sync against the user's hidden Google Drive appDataFolder.
 */
export async function syncWithGoogleDrive(): Promise<{ count: number; syncedAt: string }> {
  if (!isDriveSignedIn() || !accessToken) {
    throw new Error("Sign in with Google first");
  }
  const token = accessToken;
  const local = await getAllRecords();
  const fileId = await findSyncFileId(token);
  const remote = fileId ? await downloadSyncFile(token, fileId) : [];

  const merged = mergeRatingRecords(local, remote);
  await putRecordsBatch(merged);
  await uploadSyncFile(token, fileId, merged);

  return {
    count: merged.filter((r) => r.rating !== null).length,
    syncedAt: new Date().toISOString(),
  };
}
