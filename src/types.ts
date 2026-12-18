// Shared types for the recognition pipeline.

export interface Bbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** One piece of text found on the page by a deterministic reader (OCR or PDF text layer). */
export interface TextToken {
  text: string;
  page: number;
  /** Pixel box on the page image (OCR) or PDF units (PDF); absent when unknown. */
  bbox?: Bbox;
  /** 0..100 for OCR, 100 for PDF text layer. */
  confidence: number;
  /** Index of the visual line the token belongs to, per page. */
  line: number;
}

export type EvidenceSource = "pdf-text" | "ocr";

export interface Evidence {
  source: EvidenceSource;
  tokens: TextToken[];
}

/** What the vision model claims is printed in one row of the lab form. */
export interface ExtractedRow {
  analyte: string;
  value_text: string;
  unit: string | null;
  ref_text: string | null;
  flag_printed: "high" | "low" | "none";
  legible: boolean;
  page: number;
}

export interface Extraction {
  patient_name: string | null;
  birth_date: string | null;
  lab_name: string | null;
  sample_date: string | null;
  rows: ExtractedRow[];
  notes: string[];
}

export type CheckLevel = "ok" | "warn" | "error";

export interface Check {
  id: string;
  level: CheckLevel;
  message: string;
}

export type RowStatus = "confirmed" | "needs_review" | "rejected";

export interface VerifiedRow {
  analyte: string;
  analyteId: string | null;
  value_text: string;
  value: number | null;
  comparator: "<" | ">" | "<=" | ">=" | null;
  unit: string | null;
  ref_text: string | null;
  refLow: number | null;
  refHigh: number | null;
  flag_printed: ExtractedRow["flag_printed"];
  page: number;
  /** Token(s) where the value was found in the deterministic reading. */
  evidence: TextToken[];
  /** Where the row is on the page image (from OCR); used for zoomed re-reading and crops. */
  rowBox: Bbox | null;
  /** rowBox was not read by OCR but estimated from the neighbouring rows: a crop is shown with a warning. */
  rowBoxEstimated?: boolean;
  /** The photo strip should reach this far up and down: the name is printed off the value's line. */
  cropSpan?: Bbox;
  /** Value from a zoomed re-read of this row, when it differs from value_text. Never applied automatically. */
  suggested_value: string | null;
  checks: Check[];
  status: RowStatus;
}

/** Answer of a zoomed re-read of one row. */
export interface RowReread {
  found: boolean;
  value_text: string;
  legible: boolean;
}

export interface QualityReport {
  ok: boolean;
  width: number;
  height: number;
  sharpness: number;
  brightness: number;
  glareRatio: number;
  problems: string[];
}

// ---------- document type ----------

export type DocType = "lab_results" | "doctor_conclusion" | "imaging_report" | "other";

export interface Classification {
  doc_type: DocType;
  confident: boolean;
  reason: string;
}

// ---------- doctor's conclusions and imaging reports ----------

export type ConclusionSection =
  | "complaint"
  | "anamnesis"
  | "finding"
  | "diagnosis"
  | "medication"
  | "recommendation"
  | "conclusion";

/** One statement from a conclusion. `quote` is the source of truth: copied word for word. */
export interface ConclusionItem {
  section: ConclusionSection;
  quote: string;
  /** Only if an ICD-10 code is printed next to the diagnosis. Never inferred. */
  icd10: string | null;
  /** For medications: name and dose exactly as written in the quote. */
  drug: string | null;
  dose: string | null;
  page: number;
  legible: boolean;
}

export interface ConclusionExtraction {
  patient_name: string | null;
  birth_date: string | null;
  document_date: string | null;
  institution: string | null;
  doctor_specialty: string | null;
  doctor_name: string | null;
  /** For imaging reports: "УЗИ щитовидной железы", "МРТ поясничного отдела" etc. */
  study_type: string | null;
  items: ConclusionItem[];
  notes: string[];
}

export interface VerifiedItem extends ConclusionItem {
  /** Share of the quote's words found, in order, in the OCR/PDF text (0..1). */
  match: number;
  box: Bbox | null;
  checks: Check[];
  status: RowStatus;
}

export interface ConclusionResult {
  kind: "conclusion";
  classification: Classification;
  file: string;
  source: EvidenceSource;
  quality: QualityReport | null;
  patient_name: string | null;
  birth_date: string | null;
  document_date: string | null;
  institution: string | null;
  doctor_specialty: string | null;
  doctor_name: string | null;
  study_type: string | null;
  items: VerifiedItem[];
  documentChecks: Check[];
  notes: string[];
  pageImages: Buffer[];
}

export interface PipelineResult {
  kind: "lab";
  classification: Classification | null;
  file: string;
  source: EvidenceSource;
  quality: QualityReport | null;
  patient_name: string | null;
  birth_date: string | null;
  lab_name: string | null;
  sample_date: string | null;
  rows: VerifiedRow[];
  documentChecks: Check[];
  notes: string[];
  /** Page images (PNG) for crops in the report; empty for PDFs. */
  pageImages: Buffer[];
}
