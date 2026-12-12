import { describe, expect, it } from "vitest";
import { locateByName } from "../src/textmatch.js";
import type { TextToken } from "../src/types.js";

const line = (n: number, ...words: string[]): TextToken[] =>
  words.map((text, i) => ({ text, page: 2, line: n, confidence: 90, bbox: { x0: i * 60, y0: n * 50, x1: i * 60 + 50, y1: n * 50 + 20 } }));
const page = [
  ...line(16, "Anti", "M2", "/", "negativni"),
  ...line(18, "AntiSP400", "0/0", "negativní", "00"),
  ...line(19, "AniPML", "OJ", "negativní", "00"),
  ...line(20, "Antigp240", "|", "0", "negativní", "00"),
  ...line(21, "AntiLKM-", "0/0", "negativní", "00"),
  ...line(22, "AntiLC-1", "0/0", "negativní", "00"),
  ...line(25, "Anti-F-aktn", "~~", "negatvni", "0"),
];

describe("line by a misread name", () => {
  it("finds the one line that carries the quote's own name", () => {
    expect(locateByName("Anti SP100 negativní", page, 2)!.tokens[0].line).toBe(18);
    expect(locateByName("Anti LKM-1 negativní", page, 2)!.tokens[0].line).toBe(21);
    expect(locateByName("Anti - F-aktin negativní", page, 2)!.tokens[0].line).toBe(25);
  });
  it("gives no line when the name is nowhere", () => {
    expect(locateByName("Anti Scl-70 negativní", page, 2)).toBeNull();
  });
});
