export const DOCUMENT_PARSER = Symbol('DOCUMENT_PARSER');

export interface ParseDocumentInput {
  buffer: Buffer;
  fileName: string;
  fileType: string;
  requestId?: string;
}

export interface ParsedDocument {
  markdown: string;
  imageCount: number;
  metadata: Record<string, string>;
}

export interface DocumentParser {
  parse(input: ParseDocumentInput): Promise<ParsedDocument>;
}
