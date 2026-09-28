import { describe, it, expect } from "vitest";
import {
  normalizeQuality,
  normalizeBackground,
  parseImageRatio,
  parseImageDimensions,
  validateImageSize,
  parseRatioValue,
} from "../utils";

describe("generation/utils", () => {
  describe("normalizeQuality", () => {
    it("should normalize standard quality values", () => {
      expect(normalizeQuality("standard")).toBe("standard");
      expect(normalizeQuality("hd")).toBe("hd");
      expect(normalizeQuality("low")).toBe("low");
      expect(normalizeQuality("medium")).toBe("medium");
      expect(normalizeQuality("high")).toBe("high");
    });

    it("should map legacy quality values", () => {
      expect(normalizeQuality("1k")).toBe("low");
      expect(normalizeQuality("2k")).toBe("medium");
      expect(normalizeQuality("4k")).toBe("high");
    });

    it("should default to standard for unknown values", () => {
      expect(normalizeQuality("unknown")).toBe("standard");
      expect(normalizeQuality("")).toBe("standard");
    });
  });

  describe("normalizeBackground", () => {
    it("should normalize background values", () => {
      expect(normalizeBackground("transparent")).toBe("transparent");
      expect(normalizeBackground("white")).toBe("white");
      expect(normalizeBackground("black")).toBe("black");
    });

    it("should default to undefined for empty or auto", () => {
      expect(normalizeBackground("auto")).toBeUndefined();
      expect(normalizeBackground("")).toBeUndefined();
      expect(normalizeBackground(undefined)).toBeUndefined();
    });
  });

  describe("parseImageRatio", () => {
    it("should parse standard ratios", () => {
      expect(parseImageRatio("16:9")).toEqual({ width: 16, height: 9 });
      expect(parseImageRatio("4:3")).toEqual({ width: 4, height: 3 });
      expect(parseImageRatio("1:1")).toEqual({ width: 1, height: 1 });
    });

    it("should parse dimension-style ratios", () => {
      expect(parseImageRatio("1920x1080")).toEqual({ width: 1920, height: 1080 });
      expect(parseImageRatio("1024x768")).toEqual({ width: 1024, height: 768 });
    });

    it("should throw error for invalid ratio", () => {
      expect(() => parseImageRatio("invalid")).toThrow();
      expect(() => parseImageRatio("16")).toThrow();
    });

    it("should enforce maximum aspect ratio", () => {
      expect(() => parseImageRatio("100:1")).toThrow(/ratio.*limit/i);
      expect(() => parseImageRatio("1:100")).toThrow(/ratio.*limit/i);
    });
  });

  describe("parseImageDimensions", () => {
    it("should parse valid dimensions", () => {
      expect(parseImageDimensions("1024x768")).toEqual({ width: 1024, height: 768 });
      expect(parseImageDimensions("1920x1080")).toEqual({ width: 1920, height: 1080 });
    });

    it("should return null for invalid format", () => {
      expect(parseImageDimensions("invalid")).toBeNull();
      expect(parseImageDimensions("1024")).toBeNull();
      expect(parseImageDimensions("1024:768")).toBeNull();
    });

    it("should be case insensitive", () => {
      expect(parseImageDimensions("1024X768")).toEqual({ width: 1024, height: 768 });
    });
  });

  describe("validateImageSize", () => {
    it("should accept valid sizes", () => {
      expect(() => validateImageSize(1024, 1024)).not.toThrow();
      expect(() => validateImageSize(1920, 1080)).not.toThrow();
      expect(() => validateImageSize(512, 512)).not.toThrow();
    });

    it("should reject sizes not divisible by 8", () => {
      expect(() => validateImageSize(1023, 1024)).toThrow(/multiple/i);
      expect(() => validateImageSize(1024, 1023)).toThrow(/multiple/i);
    });

    it("should reject sizes below minimum", () => {
      expect(() => validateImageSize(0, 512)).toThrow();
      expect(() => validateImageSize(512, 0)).toThrow();
    });

    it("should reject sizes exceeding pixel limit", () => {
      expect(() => validateImageSize(10000, 10000)).toThrow(/pixel.*limit/i);
    });
  });

  describe("parseRatioValue", () => {
    it("should parse colon-separated ratios", () => {
      expect(parseRatioValue("16:9")).toEqual({ width: 16, height: 9 });
      expect(parseRatioValue("4:3")).toEqual({ width: 4, height: 3 });
      expect(parseRatioValue("21:9")).toEqual({ width: 21, height: 9 });
    });

    it("should handle integer values", () => {
      expect(parseRatioValue("1920:1080")).toEqual({ width: 1920, height: 1080 });
    });
  });
});
