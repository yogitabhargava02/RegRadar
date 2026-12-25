import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { config } from './config.js';

// Bump this whenever the prompt or schema changes. It is saved with every result,
// so old results can be found and re-processed after an improvement.
export const PROMPT_VERSION = 'v1';

// A fixed list instead of free text, so `GET /circulars?applies_to=stock_brokers`
// can filter reliably. "other" catches anything outside the list.
export const APPLIES_TO = [
  'stock_exchanges',
  'clearing_corporations',
  'depositories',
  'depository_participants',
  'stock_brokers',
  'mutual_funds',
  'investment_advisers',
  'research_analysts',
  'portfolio_managers',
  'alternative_investment_funds',
  'listed_companies',
  'registrars_and_transfer_agents',
  'merchant_bankers',
  'credit_rating_agencies',
  'kyc_registration_agencies',
  'other',
] as const;

// The contract the LLM must meet. Gemini is told to answer in this shape, and the
// answer is validated again with Zod: the model can still return something invalid.
export const Extraction = z.object({
  title: z.string().min(5).describe('Subject line of the circular'),
  circular_no: z.string().nullable().describe('Reference number printed on the circular'),
  issued_date: z.iso.date().nullable().describe('Date the circular was issued, YYYY-MM-DD'),
  summary: z.string().min(20).describe('2 to 4 plain sentences: what changes, for whom, from when'),
  applies_to: z.array(z.enum(APPLIES_TO)).min(1),
  obligations: z.array(z.object({
    action: z.string().min(5).describe('One concrete thing a regulated entity must do'),
    deadline: z.iso.date().nullable().describe('YYYY-MM-DD if the circular states a specific date, else null'),
    deadline_text: z.string().nullable().describe('The deadline exactly as written, or null if none'),
  })),
});
export type Extraction = z.infer<typeof Extraction>;

const responseJsonSchema = z.toJSONSchema(Extraction);

// Circulars are usually 5 to 30 pages; this cap only guards against a giant PDF.
const MAX_TEXT_CHARS = 100_000;

function buildPrompt(text: string): string {
  return `You are a compliance analyst at an Indian stockbroker. Read this SEBI circular and extract structured data.

Rules:
- Use only facts stated in the circular. Never guess or add outside knowledge.
- applies_to: the entities the circular is addressed to or that must act. Check the "To" list and the body. Map each to the closest allowed category; use "other" only when none fits.
- obligations: each concrete action a regulated entity must take. Set "deadline" only when the circular states a specific date; otherwise null, with the wording (for example "within 30 days") in "deadline_text".
- summary: 2 to 4 plain sentences on what changes, for whom, and from when.

Circular text:
"""
${text.slice(0, MAX_TEXT_CHARS)}
"""`;
}

const ai = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });

export async function extract(text: string): Promise<Extraction> {
  const response = await ai.models.generateContent({
    model: config.GEMINI_MODEL,
    contents: buildPrompt(text),
    config: {
      responseMimeType: 'application/json',
      responseJsonSchema,
      temperature: 0, // same input, (nearly) same output: this is extraction, not creative writing
    },
  });

  const raw = response.text;
  if (!raw) throw new Error('Gemini returned an empty response');

  // Throws a ZodError if the answer breaks the contract; the worker then leaves the
  // message in the queue so SQS retries it.
  return Extraction.parse(JSON.parse(raw));
}
