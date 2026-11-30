import { Directory, File, Paths } from "expo-file-system";

import { downloadFileWithRetry, sanitizeFileName } from "@/lib/file-utils";

// Episodes kept for offline listening live in the documents directory rather than the cache:
// the cache is purgeable, so a purge would silently take a buyer's downloads with it.
const DOWNLOADS_DIR = "audio-downloads";

type AudioDownload = { urlRedirectId: string; fileId: string };

const listeners = new Set<() => void>();
const downloadedUris = new Map<string, string>();

const entryKey = ({ urlRedirectId, fileId }: AudioDownload) => `${sanitizeFileName(urlRedirectId)}/${fileId}`;

const downloadDir = ({ urlRedirectId, fileId }: AudioDownload) =>
  new Directory(Paths.document, DOWNLOADS_DIR, sanitizeFileName(urlRedirectId), fileId);

const downloadedFileIn = (download: AudioDownload) => {
  const dir = downloadDir(download);
  if (!dir.exists) return null;
  return dir.list().find((entry): entry is File => entry instanceof File && entry.exists) ?? null;
};

const emit = () => listeners.forEach((listener) => listener());

export const subscribeToAudioDownloads = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getDownloadedAudioUri = (download: AudioDownload) =>
  downloadedUris.get(entryKey(download)) ?? null;

export const isAudioDownloaded = (download: AudioDownload) => getDownloadedAudioUri(download) !== null;

// Downloads survive cold launches, so the index is rebuilt from disk when a purchase opens.
export const hydrateAudioDownloads = (urlRedirectId: string, fileIds: string[]) => {
  fileIds.forEach((fileId) => {
    const file = downloadedFileIn({ urlRedirectId, fileId });
    if (file) downloadedUris.set(entryKey({ urlRedirectId, fileId }), file.uri);
  });
  emit();
};

export const downloadAudioForOffline = async (
  download: AudioDownload,
  url: string,
  refreshUrl?: () => Promise<string>,
) => {
  const dir = downloadDir(download);
  if (!dir.exists) dir.create({ idempotent: true });
  const file = await downloadFileWithRetry(url, dir, { refreshUrl });
  downloadedUris.set(entryKey(download), file.uri);
  emit();
  return file;
};

export const removeAudioDownload = (download: AudioDownload) => {
  const dir = downloadDir(download);
  if (dir.exists) dir.delete();
  downloadedUris.delete(entryKey(download));
  emit();
};
