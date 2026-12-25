import { GetObjectCommand } from '@aws-sdk/client-s3';
import { PDFParse } from 'pdf-parse';
import { s3 } from './aws.js';
import { config } from './config.js';

// Download the original PDF that the upload API stored in S3.
export async function downloadPdf(key: string): Promise<Uint8Array> {
  const res = await s3.send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
  if (!res.Body) throw new Error(`S3 object ${key} has no body`);
  return res.Body.transformToByteArray();
}

// Pull the text layer out of the PDF. Scanned PDFs have no text layer and return
// (almost) nothing; the caller treats that as a failure instead of sending junk to the LLM.
export async function extractText(pdf: Uint8Array): Promise<string> {
  const parser = new PDFParse({ data: pdf });
  try {
    const { text } = await parser.getText();
    return text.trim();
  } finally {
    await parser.destroy(); // free the PDF.js document even if parsing throws
  }
}
