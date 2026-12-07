import "fake-indexeddb/auto";
import { deleteDB, openDB } from "idb";
import { beforeAll, describe, expect, it } from "vitest";

describe("pitch-recorder version 2", () => {
  beforeAll(async () => {
    await deleteDB("pitch-recorder");
    const db = await openDB("pitch-recorder", 1, {
      upgrade(database) {
        const files = database.createObjectStore("files", { keyPath: "id" });
        files.createIndex("by-created", "createdAt");
        database.createObjectStore("blobs");
      },
    });
    await db.put("files", { id: "old", name: "older-take", createdAt: 1, sampleRate: 48_000, frames: 1 });
    await db.put("blobs", Uint8Array.of(1, 2, 3, 4).buffer, "old");
    db.close();
  });

  it("keeps version 1 audio and does not fill in a pitch csv", async () => {
    const recordings = await import("./recordings");
    expect((await recordings.listRecordings()).map((file) => file.id)).toEqual(["old"]);
    expect(await recordings.readPitch("old")).toBeNull();
    const stored = await recordings.readRecording("old");
    expect(Array.from(stored?.wav ?? [])).toEqual([1, 2, 3, 4]);

    const created = await recordings.saveRecording(Float32Array.of(0.5), 44_100, 2, "csv-body");
    expect(await recordings.readPitch("old")).toBeNull();
    expect(await recordings.readPitch(created.id)).toBe("csv-body");
    expect((await recordings.listRecordings()).map((file) => file.id)).toEqual([created.id, "old"]);

    await recordings.deleteRecording("old");
    await recordings.deleteRecording(created.id);
    expect(await recordings.readPitch(created.id)).toBeNull();
    expect(await recordings.listRecordings()).toEqual([]);
  });
});
