import { requireNativeModule } from "expo";

type PageText = {
  text: string;
  language: string | null;
};

const PdfTextModule = requireNativeModule<{
  extractPage(filePath: string, page: number): Promise<PageText>;
  startSpeechAudio(): Promise<void>;
  endSpeechAudio(): Promise<void>;
}>("PdfText");

export const extractPageText = (filePath: string, page: number): Promise<PageText> =>
  PdfTextModule.extractPage(filePath, page);

export const startSpeechAudio = () => PdfTextModule.startSpeechAudio();

export const endSpeechAudio = () => PdfTextModule.endSpeechAudio();
