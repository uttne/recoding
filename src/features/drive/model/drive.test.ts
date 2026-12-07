import { describe, expect, it, vi } from "vitest";
import { DRIVE_SCOPE, DriveHttpError, normalizeClientId, saveToDrive, uploadToDrive, type DriveDeps, type DriveFile } from "./drive";

const wav = new Uint8Array([82, 73, 70, 70]);

function deps(overrides: Partial<DriveDeps> = {}): DriveDeps {
  return {
    clientId: "test-client",
    readWav: vi.fn(async () => ({ name: "2026-11-16 00-52-10", wav })),
    readPitch: vi.fn(async () => "\uFEFFtime_s,detector,pitch_hz,midi,note,confidence,voiced\n"),
    authorize: vi.fn(async () => "token-a"),
    upload: vi.fn(async () => undefined),
    ...overrides,
  };
}

async function bodyBytes(file: DriveFile, token = "token-a"): Promise<Uint8Array> {
  let bytes = new Uint8Array();
  await uploadToDrive(token, file, async (_input, init) => {
    const body = init?.body;
    if (!(body instanceof Blob)) throw new Error("expected a blob body");
    bytes = new Uint8Array(await body.arrayBuffer());
    return new Response("{}", { status: 200 });
  });
  return bytes;
}

function includes(bytes: Uint8Array, text: string): boolean {
  const needle = new TextEncoder().encode(text);
  for (let i = 0; i <= bytes.length - needle.length; i++) {
    let found = true;
    for (let j = 0; j < needle.length; j++) {
      if (bytes[i + j] !== needle[j]) {
        found = false;
        break;
      }
    }
    if (found) return true;
  }
  return false;
}

describe("google client id", () => {
  it("trims a string and treats anything else as unset", () => {
    expect(normalizeClientId("  test-client  ")).toBe("test-client");
    expect(normalizeClientId("   ")).toBe("");
    expect(normalizeClientId(undefined)).toBe("");
    expect(normalizeClientId(null)).toBe("");
  });
});

describe("drive scope", () => {
  it("is only the per-file Drive scope", () => {
    expect(DRIVE_SCOPE).toBe("https://www.googleapis.com/auth/drive.file");
  });
});

describe("uploadToDrive", () => {
  it("posts a multipart body to Drive v3 without a parent folder", async () => {
    const calls: { url: string; authorization: string; type: string }[] = [];
    let bytes = new Uint8Array();
    await uploadToDrive("token-a", { name: "take.wav", mime: "audio/wav", body: wav }, async (input, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        authorization: headers.get("Authorization") ?? "",
        type: headers.get("Content-Type") ?? "",
      });
      const body = init?.body;
      if (!(body instanceof Blob)) throw new Error("expected a blob body");
      bytes = new Uint8Array(await body.arrayBuffer());
      return new Response("{}", { status: 200 });
    });
    expect(calls).toEqual([
      {
        url: "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
        authorization: "Bearer token-a",
        type: "multipart/related; boundary=pitch-recorder-7c2e",
      },
    ]);
    expect(includes(bytes, '"name":"take.wav"')).toBe(true);
    expect(includes(bytes, '"mimeType":"audio/wav"')).toBe(true);
    expect(includes(bytes, "parents")).toBe(false);
    expect(Array.from(bytes).includes(82)).toBe(true);
  });

  it("throws the status when Drive rejects the upload", async () => {
    const failed = uploadToDrive("token-a", { name: "take.csv", mime: "text/csv", body: "a,b\n" }, async () => new Response("no", { status: 401 }));
    await expect(failed).rejects.toBeInstanceOf(DriveHttpError);
    await expect(
      uploadToDrive("token-a", { name: "take.csv", mime: "text/csv", body: "a,b\n" }, async () => new Response("no", { status: 401 })),
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe("saveToDrive", () => {
  it("does not read or call Google when the client id is missing", async () => {
    const client = deps({ clientId: "   " });
    const messages: string[] = [];
    const result = await saveToDrive("id-1", (message) => messages.push(message), client);
    expect(result).toBe("missing-client");
    expect(messages).toEqual(["クライアント ID が設定されていません"]);
    expect(client.readWav).not.toHaveBeenCalled();
    expect(client.readPitch).not.toHaveBeenCalled();
    expect(client.authorize).not.toHaveBeenCalled();
    expect(client.upload).not.toHaveBeenCalled();
  });

  it("does not call Google when the take has no pitch csv", async () => {
    const client = deps({ readPitch: vi.fn(async () => null) });
    const messages: string[] = [];
    const result = await saveToDrive("id-1", (message) => messages.push(message), client);
    expect(result).toBe("missing-pitch");
    expect(messages).toEqual(["この録音のピッチは端末にありません"]);
    expect(client.authorize).not.toHaveBeenCalled();
    expect(client.upload).not.toHaveBeenCalled();
  });

  it("reports a missing recording without calling Google", async () => {
    const client = deps({ readWav: vi.fn(async () => null) });
    const messages: string[] = [];
    const result = await saveToDrive("id-1", (message) => messages.push(message), client);
    expect(result).toBe("missing-recording");
    expect(messages).toEqual(["録音が見つかりません"]);
    expect(client.readPitch).not.toHaveBeenCalled();
    expect(client.authorize).not.toHaveBeenCalled();
  });

  it("uploads the wav and csv under the recording name", async () => {
    const uploaded: { token: string; file: DriveFile }[] = [];
    const client = deps({
      upload: vi.fn(async (token, file) => {
        uploaded.push({ token, file });
      }),
    });
    const messages: string[] = [];
    const result = await saveToDrive("id-1", (message) => messages.push(message), client);
    expect(result).toBe("saved");
    expect(messages).toEqual(["Google Drive に保存しています", "Google Drive に保存しました"]);
    expect(client.authorize).toHaveBeenCalledTimes(1);
    expect(client.authorize).toHaveBeenCalledWith(false);
    expect(uploaded.map((item) => item.file.name)).toEqual(["2026-11-16 00-52-10.wav", "2026-11-16 00-52-10.csv"]);
    expect(uploaded[0]?.file.body).toBe(wav);
    expect(uploaded[1]?.file.body).toBe("\uFEFFtime_s,detector,pitch_hz,midi,note,confidence,voiced\n");
    expect(uploaded.every((item) => item.token === "token-a")).toBe(true);
  });

  it("refreshes a rejected token once and retries that file", async () => {
    const tokens: string[] = [];
    const client = deps({
      authorize: vi.fn(async (force: boolean) => (force ? "token-b" : "token-a")),
      upload: vi.fn(async (token, file) => {
        tokens.push(`${file.name}:${token}`);
        if (file.name.endsWith(".wav") && token === "token-a") throw new DriveHttpError(401);
      }),
    });
    const messages: string[] = [];
    const result = await saveToDrive("id-1", (message) => messages.push(message), client);
    expect(result).toBe("saved");
    expect(tokens).toEqual([
      "2026-11-16 00-52-10.wav:token-a",
      "2026-11-16 00-52-10.wav:token-b",
      "2026-11-16 00-52-10.csv:token-b",
    ]);
    expect(messages.at(-1)).toBe("Google Drive に保存しました");
  });

  it("stops when the refreshed token is still rejected", async () => {
    const client = deps({
      authorize: vi.fn(async (force: boolean) => (force ? "token-b" : "token-a")),
      upload: vi.fn(async () => {
        throw new DriveHttpError(401);
      }),
    });
    const messages: string[] = [];
    const result = await saveToDrive("id-1", (message) => messages.push(message), client);
    expect(result).toBe("failed");
    expect(messages.at(-1)).toBe("Google Drive に保存できませんでした: HTTP 401");
    expect(client.upload).toHaveBeenCalledTimes(2);
  });
});

describe("multipart bytes", () => {
  it("includes the csv text after the metadata", async () => {
    const bytes = await bodyBytes({ name: "take.csv", mime: "text/csv", body: "time_s\n" });
    expect(includes(bytes, '"name":"take.csv"')).toBe(true);
    expect(includes(bytes, "time_s\n")).toBe(true);
  });
});
