import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { acpProviderTurnTokenUsage } from "./adapter.ts";

describe("acpProviderTurnTokenUsage", () => {
  const updatedAt = DateTime.makeUnsafe("2026-11-28T12:00:00.000Z");

  it("returns undefined when no context usage snapshot is present", () => {
    assert.isUndefined(acpProviderTurnTokenUsage(null, updatedAt));
    assert.isUndefined(acpProviderTurnTokenUsage(undefined, updatedAt));
  });

  it("maps ThreadTokenUsageSnapshot fields onto provider turn tokenUsage", () => {
    assert.deepEqual(
      acpProviderTurnTokenUsage(
        {
          usedTokens: 4_200,
          totalProcessedTokens: 15_000,
          maxTokens: 200_000,
          inputTokens: 3_500,
          cachedInputTokens: 1_200,
          outputTokens: 700,
          reasoningOutputTokens: 250,
          autoCompactThreshold: 180_000,
        },
        updatedAt,
      ),
      {
        usedTokens: 4_200,
        maxTokens: 200_000,
        inputTokens: 3_500,
        cachedInputTokens: 1_200,
        outputTokens: 700,
        reasoningOutputTokens: 250,
        autoCompactThreshold: 180_000,
        updatedAt: "2026-11-28T12:00:00.000Z",
      },
    );
  });
});
