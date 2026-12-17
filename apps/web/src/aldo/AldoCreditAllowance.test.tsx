import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { AldoCreditAllowanceMeter } from "./AldoCreditAllowance";

describe("CreditAllowance", () => {
  it("shows credit totals, final debits, holds and the server's remaining balance without dollars", () => {
    const markup = renderToStaticMarkup(
      <AldoCreditAllowanceMeter
        label="Aldo's models"
        allowance={{ totalCredits: 100, usedCredits: 20, heldCredits: 7.5, remainingCredits: 72.4 }}
      />,
    );
    expect(markup).toContain("20 used · 7.5 held · 72.4 remaining of 100 credits");
    expect(markup).toContain('aria-valuemax="100"');
    expect(markup).toContain('aria-valuenow="27.5"');
    expect(markup).not.toMatch(/\$|USD|dollars|cost|% used/);
  });

  it("keeps settled model-credit precision instead of rounding small debits or holds to zero", () => {
    const markup = renderToStaticMarkup(
      <AldoCreditAllowanceMeter
        label="Plan credits"
        allowance={{
          totalCredits: 100,
          usedCredits: 0.0001,
          heldCredits: 0.0002,
          remainingCredits: 99.9997,
        }}
      />,
    );
    expect(markup).toContain("0.0001 used · 0.0002 held · 99.9997 remaining of 100 credits");
  });
});
