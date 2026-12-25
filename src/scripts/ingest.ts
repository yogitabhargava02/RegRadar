// Bulk-upload every PDF in a folder through the real API (POST /circulars), the same
// path a user takes. Usage: npm run ingest -- [folder]   (default: samples)
// Needs the API running (npm run dev). Then run the worker to process the queue.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const folder = process.argv[2] ?? 'samples';
const apiUrl = process.env.API_URL ?? 'http://localhost:3000';

const files = (await readdir(folder)).filter((f) => f.toLowerCase().endsWith('.pdf')).sort();
if (!files.length) {
  console.error(`No PDF files in ${folder}/`);
  process.exit(1);
}

const counts = { queued: 0, duplicate: 0, failed: 0 };

// One at a time: simple, easy to read in the output, and kind to the API.
for (const file of files) {
  const form = new FormData();
  const bytes = await readFile(join(folder, file));
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), file);

  try {
    const res = await fetch(`${apiUrl}/circulars`, { method: 'POST', body: form });
    const body = (await res.json()) as { id?: string; error?: string };
    if (res.status === 202) {
      counts.queued++;
      console.log(`queued     ${file}  ->  ${body.id}`);
    } else if (res.status === 409) {
      counts.duplicate++;
      console.log(`duplicate  ${file}  (already uploaded as ${body.id ?? 'unknown'})`);
    } else {
      counts.failed++;
      console.log(`error ${res.status}  ${file}  ${body.error ?? ''}`);
    }
  } catch (err) {
    counts.failed++;
    console.log(`error      ${file}  ${(err as Error).message} (is the API running?)`);
  }
}

console.log(`\n${files.length} files: ${counts.queued} queued, ${counts.duplicate} duplicate, ${counts.failed} failed`);
