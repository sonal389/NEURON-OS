// Neuron's native helper: free, on-device Apple frameworks the Python service can't reach.
//   neuron-native embed        JSON array of strings on stdin → JSON array of sentence vectors
//   neuron-native text <file>  text of a PDF, Word or RTF file, or the words inside a picture (OCR)
import AppKit
import NaturalLanguage
import PDFKit
import Vision

func ocr(_ cg: CGImage) -> String {
    let r = VNRecognizeTextRequest()
    r.recognitionLevel = .accurate
    r.automaticallyDetectsLanguage = true
    try? VNImageRequestHandler(cgImage: cg).perform([r])
    return (r.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
}

func fileText(_ url: URL) -> String {
    switch url.pathExtension.lowercased() {
    case "pdf":
        guard let d = PDFDocument(url: url) else { return "" }
        var out = ""
        for i in 0..<min(d.pageCount, 300) {
            guard let p = d.page(at: i) else { continue }
            var t = p.string ?? ""
            if t.trimmingCharacters(in: .whitespacesAndNewlines).count < 12, i < 25 {       // a scanned page
                let b = p.bounds(for: .mediaBox), k = 2200 / max(b.width, b.height, 1)
                if let cg = p.thumbnail(of: NSSize(width: b.width * k, height: b.height * k), for: .mediaBox).cgImage(forProposedRect: nil, context: nil, hints: nil) { t = ocr(cg) }
            }
            out += t + "\n\n"
            if out.count > 400_000 { break }
        }
        return out
    case "png", "jpg", "jpeg", "heic", "webp", "gif", "tiff", "bmp":
        guard let img = NSImage(contentsOf: url), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return "" }
        return ocr(cg)
    case "docx", "doc", "rtf", "rtfd", "odt":
        return (try? NSAttributedString(url: url, options: [:], documentAttributes: nil))?.string ?? ""
    default: return ""
    }
}

let args = CommandLine.arguments
switch args.dropFirst().first {
case "embed":
    let input = (try? JSONDecoder().decode([String].self, from: FileHandle.standardInput.readDataToEndOfFile())) ?? []
    let model = NLEmbedding.sentenceEmbedding(for: .english)
    let out: [[Float]] = input.map { t in
        guard let v = model?.vector(for: t.lowercased()) else { return [] }
        let n = max(1e-9, v.reduce(0) { $0 + $1 * $1 }.squareRoot())
        return v.map { Float(($0 / n * 1e5).rounded() / 1e5) }
    }
    FileHandle.standardOutput.write((try? JSONEncoder().encode(out)) ?? Data("[]".utf8))
case "text" where args.count > 2:
    print(fileText(URL(fileURLWithPath: args[2])).trimmingCharacters(in: .whitespacesAndNewlines))
default:
    FileHandle.standardError.write(Data("usage: neuron-native embed | text <file>\n".utf8)); exit(2)
}
