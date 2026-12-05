// Step 1 for any upload: what kind of document is this? Each kind gets its own schema and checks.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { documentContent, MODEL, type PageInput } from "./extract.js";
import type { Classification } from "./types.js";

export const DOC_TYPES = {
  lab_results: "Laboratory test results: a table of measured values (blood, urine, biochemistry, hormones, etc.)",
  doctor_conclusion: "A doctor's consultation conclusion, discharge summary, medical certificate or referral: complaints, diagnosis, recommendations",
  imaging_report: "Instrumental study report: ultrasound, X-ray, CT, MRI, ECG, endoscopy — description of findings and conclusion",
  other: "Anything else (invoice, consent form, prescription only, unreadable)",
} as const;

const ClassificationSchema = z.object({
  doc_type: z.enum(Object.keys(DOC_TYPES) as [keyof typeof DOC_TYPES, ...(keyof typeof DOC_TYPES)[]]),
  confident: z.boolean().describe("false if the document could reasonably be another type"),
  reason: z.string().describe("One short sentence: what on the page shows the type"),
});

export type Classifier = (input: PageInput) => Promise<Classification>;

export function createClaudeClassifier(client = new Anthropic()): Classifier {
  return async (input) => {
    const types = Object.entries(DOC_TYPES)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join("\n");
    const content = documentContent(input, 1); // the first page is enough to tell the type
    content.push({ type: "text", text: `Which type is this medical document?\n${types}` });
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(ClassificationSchema) },
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason !== "end_turn" || !response.parsed_output) {
      return { doc_type: "other", confident: false, reason: "Не удалось определить тип документа" };
    }
    return response.parsed_output;
  };
}
