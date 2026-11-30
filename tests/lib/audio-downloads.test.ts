const mockFiles = new Map<string, { uri: string; name: string }>();
const mockDirs = new Set<string>();

const uriOf = (parts: (string | { uri: string })[]) =>
  parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");

jest.mock("expo-file-system", () => {
  const Paths = { document: "file:///documents", cache: "file:///cache" };
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = uriOf(parts);
    }
    get exists() {
      return mockDirs.has(this.uri);
    }
    create() {
      mockDirs.add(this.uri);
    }
    delete() {
      mockDirs.delete(this.uri);
      for (const uri of [...mockFiles.keys()]) if (uri.startsWith(`${this.uri}/`)) mockFiles.delete(uri);
    }
    list() {
      return [...mockFiles.values()].filter((file) => file.uri.startsWith(`${this.uri}/`));
    }
  }
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = uriOf(parts);
    }
    get name() {
      return this.uri.split("/").pop() ?? "";
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    static downloadFileAsync = jest.fn();
  }
  return { Directory, File, Paths };
});

import { File } from "expo-file-system";
import {
  downloadAudioForOffline,
  getDownloadedAudioUri,
  hydrateAudioDownloads,
  isAudioDownloaded,
  removeAudioDownload,
  subscribeToAudioDownloads,
} from "@/lib/audio-downloads";

const episode = { urlRedirectId: "token-1", fileId: "file-1" };
const otherEpisode = { urlRedirectId: "token-1", fileId: "file-2" };
const downloadMock = File.downloadFileAsync as jest.Mock;

describe("audio downloads", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFiles.clear();
    mockDirs.clear();
    downloadMock.mockImplementation(async (url: string, destination: { uri: string }) => {
      const file = { uri: `${destination.uri}/episode.mp3`, name: "episode.mp3" };
      mockFiles.set(file.uri, file);
      return file;
    });
  });

  it("keeps the download in the app's documents directory, not the purgeable cache", async () => {
    await downloadAudioForOffline(episode, "https://example.com/episode.mp3");

    const [url, destination] = downloadMock.mock.calls[0];
    expect(url).toBe("https://example.com/episode.mp3");
    expect(destination.uri).toBe("file:///documents/audio-downloads/token-1/file-1");
  });

  it("reports the local file so playback can run offline", async () => {
    await downloadAudioForOffline(episode, "https://example.com/episode.mp3");

    expect(isAudioDownloaded(episode)).toBe(true);
    expect(getDownloadedAudioUri(episode)).toBe("file:///documents/audio-downloads/token-1/file-1/episode.mp3");
  });

  it("tracks each file separately", async () => {
    await downloadAudioForOffline(episode, "https://example.com/episode.mp3");

    expect(isAudioDownloaded(otherEpisode)).toBe(false);
    expect(getDownloadedAudioUri(otherEpisode)).toBeNull();
  });

  it("does not reuse a download across purchases that share a file id", async () => {
    await downloadAudioForOffline(episode, "https://example.com/episode.mp3");

    expect(isAudioDownloaded({ urlRedirectId: "token-2", fileId: "file-1" })).toBe(false);
  });

  it("notifies subscribers when a download lands", async () => {
    const listener = jest.fn();
    const unsubscribe = subscribeToAudioDownloads(listener);

    await downloadAudioForOffline(episode, "https://example.com/episode.mp3");
    expect(listener).toHaveBeenCalled();

    unsubscribe();
    listener.mockClear();
    removeAudioDownload(episode);
    expect(listener).not.toHaveBeenCalled();
  });

  it("rebuilds the index from disk after a cold launch", async () => {
    await downloadAudioForOffline(episode, "https://example.com/episode.mp3");

    jest.resetModules();
    const fresh = require("@/lib/audio-downloads") as typeof import("@/lib/audio-downloads");
    expect(fresh.isAudioDownloaded(episode)).toBe(false);

    fresh.hydrateAudioDownloads("token-1", ["file-1", "file-2"]);
    expect(fresh.isAudioDownloaded(episode)).toBe(true);
    expect(fresh.isAudioDownloaded(otherEpisode)).toBe(false);
  });

  it("removes the file from disk when the buyer deletes the download", async () => {
    await downloadAudioForOffline(episode, "https://example.com/episode.mp3");

    removeAudioDownload(episode);

    expect(isAudioDownloaded(episode)).toBe(false);
    expect(mockFiles.size).toBe(0);
  });
});
