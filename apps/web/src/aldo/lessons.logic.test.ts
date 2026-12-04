import { describe, expect, it } from "vite-plus/test";
import type { AldoTaskLesson } from "./assistantApi";
import {
  filterLessonsByTaskType,
  formatTaskTypeTag,
  lessonKindLabel,
  lessonTaskTypeCounts,
} from "./lessons.logic";

const makeLesson = (overrides: Partial<AldoTaskLesson>): AldoTaskLesson => ({
  id: "tl_1",
  taskTypes: ["model-training"],
  topicKey: "model-training:bf16",
  title: "Use bf16 on A100",
  lesson: "bf16 avoids NaN loss spikes on 7B LoRA.",
  kind: "setting",
  verified: true,
  evidenceRef: null,
  sourceThreadId: null,
  repo: null,
  confidence: 90,
  usedCount: 1,
  lastUsedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...overrides,
});

describe("lessons.logic", () => {
  it("formats lesson kinds and task-type labels cleanly", () => {
    expect(lessonKindLabel("worked")).toBe("Worked");
    expect(lessonKindLabel("failed")).toBe("Failed");
    expect(lessonKindLabel("pitfall")).toBe("Pitfall");
    expect(lessonKindLabel("setting")).toBe("Setting");
    expect(lessonKindLabel("cost")).toBe("Cost");
    expect(formatTaskTypeTag("model-training")).toBe("Model training");
    expect(formatTaskTypeTag("x-social-research")).toBe("X / social research");
    expect(formatTaskTypeTag("documents-office")).toBe("Documents & Office");
    expect(formatTaskTypeTag("custom-workflow")).toBe("Custom workflow");
  });

  it("counts distinct task types per lesson sorted by frequency then name", () => {
    const lessons = [
      makeLesson({ id: "tl_1", taskTypes: ["model-training", "colab", "colab"] }),
      makeLesson({ id: "tl_2", taskTypes: ["colab"] }),
      makeLesson({ id: "tl_3", taskTypes: ["x-social-research"] }),
    ];
    expect(lessonTaskTypeCounts(lessons)).toEqual([
      { tag: "colab", label: "Colab", count: 2 },
      { tag: "model-training", label: "Model training", count: 1 },
      { tag: "x-social-research", label: "X / social research", count: 1 },
    ]);
  });

  it("filters lessons by task type case-insensitively and returns all when null", () => {
    const lessons = [
      makeLesson({ id: "tl_1", taskTypes: ["model-training", "colab"] }),
      makeLesson({ id: "tl_2", taskTypes: ["x-social-research"] }),
    ];
    expect(filterLessonsByTaskType(lessons, null).map((l) => l.id)).toEqual(["tl_1", "tl_2"]);
    expect(filterLessonsByTaskType(lessons, "COLAB").map((l) => l.id)).toEqual(["tl_1"]);
    expect(filterLessonsByTaskType(lessons, "payments")).toEqual([]);
  });
});
