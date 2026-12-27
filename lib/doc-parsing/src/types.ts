export interface TextLine {
  text: string;
  page: number;
}

export interface ExtractedText {
  method: "pdf_text" | "ocr" | "pdf_ocr";
  lines: TextLine[];
  confidence: number; // 0..1
  pages: number;
}
