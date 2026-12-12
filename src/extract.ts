// Reading the form with Claude (vision). The model only TRANSCRIBES into a strict schema:
// no interpretation, no unit conversion, and "not legible" is an allowed answer.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { Extraction, RowReread } from "./types.js";

export const MODEL = "claude-opus-5-5";

const RowSchema = z.object({
  analyte: z.string().describe("Analyte name exactly as printed, including abbreviation if printed"),
  value_text: z
    .string()
    .describe("Result exactly as printed, character by character: keep comma/dot, '<', '>', '*'. Empty string if not legible."),
  unit: z.string().nullable().describe("Unit exactly as printed, null if absent"),
  ref_text: z.string().nullable().describe("Reference range exactly as printed, null if absent"),
  flag_printed: z
    .enum(["high", "low", "none"])
    .describe("Only a flag that is PRINTED next to the value (↑, ↓, H, L, bold marker). 'none' if nothing is printed."),
  legible: z.boolean().describe("false if any character of the value is uncertain"),
  page: z.number().int().describe("1-based page number"),
});

export const ExtractionSchema = z.object({
  patient_name: z.string().nullable().describe("Patient full name exactly as printed; used only to check that all documents belong to one person"),
  birth_date: z.string().nullable().describe("Patient birth date as printed, or null"),
  lab_name: z.string().nullable(),
  sample_date: z.string().nullable().describe("Sample collection date as printed"),
  rows: z.array(RowSchema),
  notes: z.array(z.string()).describe("Anything that could not be read or looks damaged/cut off"),
});

const SYSTEM = `You transcribe medical laboratory reports into structured data.
Accuracy of every digit is the only goal. Rules:
- Copy values exactly as printed. Do not round, convert units, or fix "obvious" typos.
- Never guess. If a digit, comma or sign is not clearly visible, set legible=false and leave value_text empty.
- Do not compute, infer or add rows that are not printed. Do not use typical values from memory.
- One row per measured analyte with a result. Skip headers, method descriptions and comments.
- The reference range and the flag must come from the same row as the value.
- Text may be in Ukrainian, Russian or English; keep the original language.`;

export type PageInput =
  | { kind: "images"; pages: Buffer[] }
  | { kind: "pdf"; data: Uint8Array };

export type Extractor = (input: PageInput) => Promise<Extraction>;

/** The document as message content: a PDF block, or numbered page images. */
export function documentContent(input: PageInput, maxPages = Infinity): Anthropic.Beta.BetaContentBlockParam[] {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (input.kind === "pdf") {
    content.push({
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: Buffer.from(input.data).toString("base64") },
    });
  } else {
    input.pages.slice(0, maxPages).forEach((png, i) => {
      content.push({ type: "text", text: `Page ${i + 1}:` });
      content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: png.toString("base64") } });
    });
  }
  return content;
}

export function createClaudeExtractor(client = new Anthropic()): Extractor {
  return async (input) => {
    const content = documentContent(input);
    content.push({ type: "text", text: "Transcribe every lab result row from this report." });

    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "high", format: betaZodOutputFormat(ExtractionSchema) },
      messages: [{ role: "user", content }],
    });

    if (response.stop_reason === "refusal") {
      throw new Error(`Модель отказалась обработать документ: ${response.stop_details?.explanation ?? "без пояснения"}`);
    }
    if (response.stop_reason === "max_tokens") {
      throw new Error("Ответ модели обрезан (max_tokens). Документ слишком большой — разбейте по страницам.");
    }
    if (!response.parsed_output) throw new Error("Модель вернула ответ, не подходящий под схему.");
    return response.parsed_output;
  };
}

// ---------- zoomed re-read of one doubtful row ----------
// Vision models miss small digits on a whole dense page; on a cropped, enlarged strip
// with nothing else around they read far more reliably.

const RereadSchema = z.object({
  found: z.boolean().describe("true if a row for the requested analyte is visible in this crop"),
  value_text: z.string().describe("Result exactly as printed, character by character. Empty if not found or not legible."),
  legible: z.boolean().describe("false if any character of the value is uncertain"),
});

export type RowReader = (crop: Buffer, analyte: string) => Promise<RowReread>;

export function createClaudeRowReader(client = new Anthropic()): RowReader {
  return async (crop, analyte) => {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "high", format: betaZodOutputFormat(RereadSchema) },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/png", data: crop.toString("base64") } },
            {
              type: "text",
              text: `This is an enlarged strip of a lab report. Find the row for "${analyte}" and copy its result value exactly as printed.`,
            },
          ],
        },
      ],
    });
    if (response.stop_reason !== "end_turn" || !response.parsed_output) {
      return { found: false, value_text: "", legible: false };
    }
    return response.parsed_output;
  };
}
