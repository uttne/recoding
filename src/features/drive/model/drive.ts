import { readPitch, readRecording } from "@/entities/recording/model/recordings";

/** The only scope this app requests. It can create files the user picks through this app. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

const GIS_SRC = "https://accounts.google.com/gsi/client";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart";
const BOUNDARY = "pitch-recorder-7c2e";

export function normalizeClientId(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function googleClientId(): string {
  return normalizeClientId(import.meta.env.VITE_GOOGLE_CLIENT_ID);
}

export class DriveHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = "DriveHttpError";
    this.status = status;
  }
}

export type DriveFile = { name: string; mime: string; body: BlobPart };

export type DriveDeps = {
  clientId: string;
  readWav: (id: string) => Promise<{ name: string; wav: Uint8Array } | null>;
  readPitch: (id: string) => Promise<string | null>;
  authorize: (force: boolean) => Promise<string>;
  upload: (token: string, file: DriveFile) => Promise<void>;
};

export type DriveSaveResult = "missing-client" | "missing-recording" | "missing-pitch" | "saved" | "failed";

type TokenResponse = {
  access_token?: string;
  error?: string;
  error_description?: string;
};

type GisError = { type: string; message?: string };

type TokenClient = {
  requestAccessToken: (override?: { prompt?: "" | "none" | "consent" | "select_account" }) => void;
};

type Gis = {
  accounts: {
    oauth2: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (response: TokenResponse) => void;
        error_callback?: (error: GisError) => void;
      }) => TokenClient;
    };
  };
};

let memoryToken: string | null = null;
let loadingGis: Promise<void> | null = null;

function gisClient(): Gis | null {
  const google = (globalThis as { google?: Gis }).google;
  if (!google?.accounts?.oauth2?.initTokenClient) return null;
  return google;
}

function gisErrorMessage(error: GisError): string {
  if (error.type === "popup_failed_to_open") return "サインインの画面を開けませんでした";
  if (error.type === "popup_closed") return "サインインを完了しませんでした";
  return error.message || "サインインできませんでした";
}

function loadGis(): Promise<void> {
  if (gisClient()) return Promise.resolve();
  if (typeof document === "undefined") return Promise.reject(new Error("Google のスクリプトを読み込めませんでした"));
  if (loadingGis) return loadingGis;
  loadingGis = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GIS_SRC;
    script.async = true;
    script.onload = () => {
      if (gisClient()) resolve();
      else {
        loadingGis = null;
        reject(new Error("Google のスクリプトを読み込めませんでした"));
      }
    };
    script.onerror = () => {
      loadingGis = null;
      script.remove();
      reject(new Error("Google のスクリプトを読み込めませんでした"));
    };
    document.head.appendChild(script);
  });
  return loadingGis;
}

function requestGisToken(clientId: string): Promise<string> {
  return loadGis().then(
    () =>
      new Promise<string>((resolve, reject) => {
        const google = gisClient();
        if (!google) {
          reject(new Error("Google のスクリプトを読み込めませんでした"));
          return;
        }
        let settled = false;
        const fail = (message: string) => {
          if (settled) return;
          settled = true;
          reject(new Error(message));
        };
        const client = google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPE,
          callback: (response) => {
            if (settled) return;
            if (response.access_token) {
              settled = true;
              resolve(response.access_token);
              return;
            }
            fail(response.error_description || response.error || "サインインできませんでした");
          },
          error_callback: (error) => fail(gisErrorMessage(error)),
        });
        client.requestAccessToken({ prompt: "" });
      }),
  );
}

async function authorizeForDrive(force: boolean, clientId: string): Promise<string> {
  if (!force && memoryToken) return memoryToken;
  memoryToken = null;
  const token = await requestGisToken(clientId);
  memoryToken = token;
  return token;
}

function multipartBody(file: DriveFile): Blob {
  const meta = JSON.stringify({ name: file.name, mimeType: file.mime });
  const head =
    `--${BOUNDARY}\r\n` +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    `${meta}\r\n` +
    `--${BOUNDARY}\r\n` +
    `Content-Type: ${file.mime}\r\n\r\n`;
  return new Blob([head, file.body, `\r\n--${BOUNDARY}--`]);
}

export async function uploadToDrive(token: string, file: DriveFile, fetchImpl: typeof fetch = fetch): Promise<void> {
  const response = await fetchImpl(UPLOAD_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/related; boundary=${BOUNDARY}`,
    },
    body: multipartBody(file),
  });
  await response.arrayBuffer().catch(() => undefined);
  if (!response.ok) throw new DriveHttpError(response.status);
}

async function sendFile(deps: DriveDeps, token: string, file: DriveFile): Promise<string> {
  try {
    await deps.upload(token, file);
    return token;
  } catch (error) {
    if (!(error instanceof DriveHttpError) || error.status !== 401) throw error;
    const next = await deps.authorize(true);
    await deps.upload(next, file);
    return next;
  }
}

/**
 * Copies one local take to the signed-in user's My Drive.
 * IndexedDB is only read. A missing client id or a take without a pitch CSV never calls Google.
 */
export async function saveToDrive(id: string, notify: (message: string) => void, deps: DriveDeps): Promise<DriveSaveResult> {
  const clientId = normalizeClientId(deps.clientId);
  if (!clientId) {
    notify("クライアント ID が設定されていません");
    return "missing-client";
  }
  const wav = await deps.readWav(id);
  if (!wav) {
    notify("録音が見つかりません");
    return "missing-recording";
  }
  const pitch = await deps.readPitch(id);
  if (pitch == null) {
    notify("この録音のピッチは端末にありません");
    return "missing-pitch";
  }
  notify("Google Drive に保存しています");
  try {
    let token = await deps.authorize(false);
    token = await sendFile(deps, token, { name: `${wav.name}.wav`, mime: "audio/wav", body: wav.wav });
    await sendFile(deps, token, { name: `${wav.name}.csv`, mime: "text/csv", body: pitch });
    notify("Google Drive に保存しました");
    return "saved";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    notify(`Google Drive に保存できませんでした: ${message}`);
    return "failed";
  }
}

export function saveSelectedRecording(id: string, notify: (message: string) => void): Promise<DriveSaveResult> {
  const clientId = googleClientId();
  return saveToDrive(id, notify, {
    clientId,
    readWav: async (recordingId) => {
      const stored = await readRecording(recordingId);
      if (!stored) return null;
      return { name: stored.name, wav: stored.wav };
    },
    readPitch,
    authorize: (force) => authorizeForDrive(force, clientId),
    upload: (token, file) => uploadToDrive(token, file),
  });
}
