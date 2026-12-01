import { describe, expect, it } from "vitest";
import { parseReceipt } from "../src/receipt";

describe("granskning av kvittorader", () => {
  it.each([
    ["Morötter 2 x 500 g 39,90", "morötter", 2, 500, "g", 3990],
    ["Morötter 2×500g 39,90", "morötter", 2, 500, "g", 3990],
    ["Morötter\n2 x 500 g 39,90", "morötter", 2, 500, "g", 3990],
    ["Mjölk 2 x 1,50 l 39,90", "mjölk", 2, 1500, "ml", 3990],
    ["Basmati 500 g 2 st * 24,90 49,80", "basmati", 2, 500, "g", 4980],
    ["Morötter 0,750 kg * 20,00 kr/kg 15,00", "morötter", 1, 750, "g", 1500],
    ["Olivolja 1 l 1 029,90", "olivolja", 1, 1000, "ml", 102990],
    ["Pasta 500 g\n19,90", "pasta", 1, 500, "g", 1990],
  ])("tolkar %s", (text, name, count, pack, unit, paid) => {
    expect(parseReceipt(String(text)).lines).toEqual([
      expect.objectContaining({ name, count, pack, unit, paid, selected: true }),
    ]);
  });

  it.each(["15,00-", "15,00−", "−15,00", "-15,00"])(
    "begär granskning för returbeloppet %s",
    (amount) => {
      const { lines, notice } = parseReceipt(
        "Mjölk 1 l 15,00\nMjölk 1 l " + amount + "\nSUMMA 0,00",
      );
      expect(notice).toContain("retur");
      expect(lines).toEqual([expect.objectContaining({ selected: false })]);
    },
  );

  it("flaggar en uttrycklig retur även om minustecknet saknas", () => {
    const { lines, notice } = parseReceipt("Retur Mjölk 1 l 15,00\nÄgg 6 st 24,90");
    expect(notice).toContain("retur");
    expect(lines).toEqual([expect.objectContaining({ name: "ägg", selected: false })]);
  });

  it("flaggar kvarvarande otydliga mängder", () => {
    expect(parseReceipt("Basmati 500 g 2 st 49,80").lines[0].selected).toBe(false);
  });

  it.each([
    ["Kvitto 2026-12-01", ""],
    ["Kvitto\n2026-12-01", ""],
    ["Kvitto 12:30", ""],
    ["Kvitto 2026-12-01\nKvittonummer: AB-314", "AB-314"],
    ["Kvitto 5432", "5432"],
    ["Kvitto nr. AB-314", "AB-314"],
  ])("identifierar kvittoreferensen i %s", (heading, reference) => {
    expect(parseReceipt(heading + "\nRis 500 g 24,90").reference).toBe(reference);
  });
});
