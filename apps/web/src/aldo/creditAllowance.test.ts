import { describe, expect, it } from "vite-plus/test";
import { creditAllowanceCopy, formatAllowanceCredits } from "./creditAllowance";

describe("credit allowance display", () => {
  it.each([
    [12.4999, "12"],
    [12.5, "13"],
    [12.5001, "13"],
  ])("rounds %s to %s credits", (value, expected) => {
    expect(formatAllowanceCredits(value)).toBe(expected);
  });

  it("shows all four balances with the server's remaining credits", () => {
    const balance = {
      totalCredits: 100,
      usedCredits: 20,
      heldCredits: 7.5,
      remainingCredits: 72.4,
    };
    expect(creditAllowanceCopy(Object.freeze(balance))).toBe(
      "20 used · 8 held · 72 remaining of 100 credits",
    );
  });

  it("shows small debits and holds as zero", () => {
    expect(
      creditAllowanceCopy({
        totalCredits: 100,
        usedCredits: 0.0001,
        heldCredits: 0.0002,
        remainingCredits: 99.9997,
      }),
    ).toBe("0 used · 0 held · 100 remaining of 100 credits");
  });
});
