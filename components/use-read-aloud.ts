import { useRefToLatest } from "@/components/use-ref-to-latest";
import { toPassages } from "@/lib/read-aloud-text";
import { addSpeechAudioLostListener, endSpeechAudio, extractPageText, startSpeechAudio } from "@/modules/pdf-text";
import * as Sentry from "@sentry/react-native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as Speech from "expo-speech";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import TrackPlayer, { Event } from "react-native-track-player";

const KEEP_AWAKE_TAG = "read-aloud";
const PAGE_TURN_SETTLE_MS = 400;
const MAX_BLANK_PAGES = 20;
const SPEECH_START_TIMEOUT_MS = 30_000;

export type ReadAloudStatus = "idle" | "loading" | "playing" | "paused";
export type ReadAloudProblem = "no-text" | "failed";
type Position = { page: number; passages: string[]; index: number; language?: string };

// iOS reports no error when speech never starts.
const speakPassage = (text: string, language: string | undefined, onStart: () => void) =>
  new Promise<void>((resolve, reject) => {
    const startTimer = setTimeout(() => reject(new Error("Speech did not start")), SPEECH_START_TIMEOUT_MS);
    const settle = (finish: () => void) => {
      clearTimeout(startTimer);
      finish();
    };
    Speech.speak(text, {
      language,
      onStart: () => settle(onStart),
      onDone: () => settle(resolve),
      onStopped: () => settle(resolve),
      onError: (error) => settle(() => reject(error)),
    });
  });

export const useReadAloud = ({
  uri,
  currentPage,
  totalPages,
  followsPageTurns,
  onPageChange,
}: {
  uri: string | null;
  currentPage: number;
  totalPages: number;
  followsPageTurns: boolean;
  onPageChange: (page: number) => void;
}) => {
  const [status, setStatus] = useState<ReadAloudStatus>("idle");
  const [problem, setProblem] = useState<ReadAloudProblem | null>(null);
  const [readingPage, setReadingPage] = useState<number | null>(null);
  const runRef = useRef(0);
  const positionRef = useRef<Position | null>(null);
  const ownsAudioRef = useRef(false);
  const isReaderTurningRef = useRef(false);
  const latestRef = useRefToLatest({ uri, currentPage, totalPages, followsPageTurns, onPageChange, status });
  const isActive = status === "loading" || status === "playing";

  const silence = useCallback(() => {
    const run = ++runRef.current;
    if (!ownsAudioRef.current) return;
    Speech.stop()
      .then(() => {
        if (run !== runRef.current) return;
        ownsAudioRef.current = false;
        return endSpeechAudio();
      })
      .catch(() => {});
  }, []);

  const stop = useCallback(() => {
    silence();
    positionRef.current = null;
    setReadingPage(null);
    setStatus("idle");
  }, [silence]);

  const pause = useCallback(() => {
    silence();
    setStatus(positionRef.current ? "paused" : "idle");
  }, [silence]);

  const fail = useCallback(
    (nextProblem: ReadAloudProblem) => {
      stop();
      setProblem(nextProblem);
    },
    [stop],
  );

  const findReadablePage = useCallback(
    async (run: number, startPage: number): Promise<Position | null> => {
      const { uri: fileUri, totalPages: pageCount } = latestRef.current;
      const lastPage = Math.min(pageCount, startPage + MAX_BLANK_PAGES);
      for (let page = startPage; fileUri && page <= lastPage && run === runRef.current; page++) {
        const { text, language } = await extractPageText(fileUri, page - 1);
        const passages = toPassages(text);
        if (passages.length > 0) return { page, passages, index: 0, language: language ?? undefined };
      }
      return null;
    },
    [latestRef],
  );

  const moveTo = useCallback(
    (position: Position, fromPage: number) => {
      positionRef.current = position;
      setReadingPage(position.page);
      const { currentPage: visiblePage, followsPageTurns: follows, onPageChange: showPage } = latestRef.current;
      if (position.page === visiblePage || isReaderTurningRef.current) return;
      if (follows || visiblePage === fromPage) showPage(position.page);
    },
    [latestRef],
  );

  const readFrom = useCallback(
    async (page: number, resumeFrom?: Position | null) => {
      const run = ++runRef.current;
      const isStale = () => run !== runRef.current;
      setProblem(null);
      setStatus("loading");
      try {
        await Speech.stop();
        let fromPage = resumeFrom?.page ?? page;
        let position = resumeFrom ?? (await findReadablePage(run, fromPage));
        // The reader may turn the page while its text loads.
        while (!resumeFrom && !isStale() && latestRef.current.followsPageTurns) {
          const { currentPage: visiblePage } = latestRef.current;
          if (visiblePage === fromPage) break;
          fromPage = visiblePage;
          position = await findReadablePage(run, fromPage);
        }
        if (isStale()) return;
        if (!position) {
          fail("no-text");
          return;
        }
        await TrackPlayer.pause().catch(() => {});
        if (isStale()) return;
        ownsAudioRef.current = true;
        await startSpeechAudio();
        while (position && !isStale()) {
          moveTo(position, fromPage);
          while (position.index < position.passages.length) {
            await speakPassage(position.passages[position.index]!, position.language, () => {
              if (!isStale()) setStatus("playing");
            });
            if (isStale()) return;
            position.index += 1;
          }
          fromPage = position.page;
          position = await findReadablePage(run, fromPage + 1);
        }
        if (!isStale()) stop();
      } catch (error) {
        if (isStale()) return;
        Sentry.captureException(error);
        fail("failed");
      }
    },
    [fail, findReadablePage, latestRef, moveTo, stop],
  );

  const play = useCallback(() => {
    const position = positionRef.current;
    const { currentPage: visiblePage, followsPageTurns: follows } = latestRef.current;
    const canResume = position && (!follows || position.page === visiblePage);
    void readFrom(visiblePage, canResume ? position : null);
  }, [latestRef, readFrom]);

  const dismissProblem = useCallback(() => setProblem(null), []);

  useEffect(() => {
    const { followsPageTurns: follows, status: currentStatus } = latestRef.current;
    if (!follows || (currentStatus !== "playing" && currentStatus !== "loading")) return;
    isReaderTurningRef.current = positionRef.current?.page !== currentPage;
    const timer = setTimeout(() => {
      isReaderTurningRef.current = false;
      const isStillReading = latestRef.current.status === "playing" || latestRef.current.status === "loading";
      if (isStillReading && positionRef.current && positionRef.current.page !== currentPage) void readFrom(currentPage);
    }, PAGE_TURN_SETTLE_MS);
    return () => {
      isReaderTurningRef.current = false;
      clearTimeout(timer);
    };
  }, [currentPage, followsPageTurns, latestRef, readFrom]);

  useEffect(() => {
    if (!isActive) return;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [isActive]);

  useEffect(() => {
    if (Platform.OS !== "android" || !isActive) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") pause();
    });
    return () => subscription.remove();
  }, [isActive, pause]);

  useEffect(() => {
    if (!isActive) return;
    const audioLost = addSpeechAudioLostListener(pause);
    // The audiobook can start from the lock screen or a headset.
    const audiobook = TrackPlayer.addEventListener(Event.PlaybackPlayWhenReadyChanged, ({ playWhenReady }) => {
      if (!playWhenReady) return;
      if (Platform.OS === "ios") {
        // Both share one audio session, so ending it here would silence the audiobook.
        ownsAudioRef.current = false;
        Speech.stop().catch(() => {});
      }
      pause();
    });
    return () => {
      audioLost.remove();
      audiobook.remove();
    };
  }, [isActive, pause]);

  useEffect(() => stop, [uri, stop]);

  return { status, problem, readingPage, play, pause, stop, dismissProblem };
};
