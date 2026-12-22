import AVFoundation
import ExpoModulesCore
import NaturalLanguage
import PDFKit

public class PdfTextModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PdfText")

    AsyncFunction("extractPage") { (filePath: String, page: Int) -> [String: Any?] in
      guard let url = URL(string: filePath) ?? URL(fileURLWithPath: filePath) as URL?,
            let document = PDFDocument(url: url) else {
        throw Exception(name: "ERR_PDF_OPEN", description: "Could not open the PDF")
      }

      guard let pdfPage = document.page(at: page) else {
        throw Exception(name: "ERR_PDF_PAGE", description: "Page \(page) not found in PDF")
      }

      let text = pdfPage.string ?? ""
      return [
        "text": text,
        "language": NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue
      ]
    }

    // Without the playback category, speech is silent whenever the phone's mute switch is on.
    AsyncFunction("startSpeechAudio") {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: .spokenAudio)
      try session.setActive(true)
    }

    AsyncFunction("endSpeechAudio") {
      try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
}
