import { msg } from "gt-react";
import type { MessageResolver } from "../i18n/messages";

const CREDIT_FAILURE =
  /maximum cost exceeds (?:your )?available credits|\b(?:insufficient|out of|not enough) (?:available )?(?:credits|balance|funds)\b|\b(?:credit |account )?balance (?:is )?(?:too low|insufficient)|\binsufficient_(?:credits|balance|funds)\b/i;

export function providerBillingCopy(
  message: string,
  code: string | null | undefined,
  resolve: MessageResolver,
) {
  if (CREDIT_FAILURE.test(message) || CREDIT_FAILURE.test(code ?? "")) {
    return {
      label: resolve(msg("Not enough provider credits")),
      detail: resolve(
        msg(
          "This provider didn't have enough credits to run the request. You can choose a connected plan to continue.",
        ),
      ),
    };
  }
  if (
    code === "402" ||
    /(?:API error|HTTP|status(?: code)?)[ :]+402\b|payment (?:required|failed)|requires a payment method/i.test(
      message,
    )
  ) {
    return {
      label: resolve(msg("Provider billing needs attention")),
      detail: resolve(
        msg(
          "This provider couldn't run the request because of a billing issue. You can choose another connected plan.",
        ),
      ),
    };
  }
  return null;
}
