import type { AldoLessonKind, AldoTaskLesson } from "./assistantApi";

const KIND_LABELS: Record<AldoLessonKind, string> = {
  worked: "Worked",
  failed: "Failed",
  pitfall: "Pitfall",
  setting: "Setting",
  cost: "Cost",
};

export function lessonKindLabel(kind: AldoLessonKind): string {
  return KIND_LABELS[kind] ?? kind;
}

const TASK_TYPE_LABELS: Record<string, string> = {
  "model-training": "Model training",
  colab: "Colab",
  "x-social-research": "X / social research",
  spreadsheets: "Spreadsheets",
  presentations: "Presentations",
  "documents-office": "Documents & Office",
  "browser-automation": "Browser automation",
  payments: "Payments",
  "sign-ups": "Sign-ups",
  "email-calendar": "Email & calendar",
  "email-outreach": "Email & outreach",
  "routines-automation": "Routines & automation",
  "code-engineering": "Engineering",
  "devops-deploy": "Deploy & ops",
  "video-media-3d": "Video, media & 3D",
  "media-video": "Media & video",
  "research-analysis": "Research & analysis",
  research: "Research",
};

export function formatTaskTypeTag(tag: string): string {
  const key = tag.trim().toLowerCase();
  const known = TASK_TYPE_LABELS[key];
  if (known) return known;
  const plain = key.replace(/-/g, " ").trim();
  return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : tag;
}

export interface TaskTypeFilterOption {
  readonly tag: string;
  readonly label: string;
  readonly count: number;
}

/** Collects distinct task-type filters sorted by frequency, then alphabetically. */
export function lessonTaskTypeCounts(
  lessons: ReadonlyArray<AldoTaskLesson>,
): ReadonlyArray<TaskTypeFilterOption> {
  const counts = new Map<string, number>();
  for (const item of lessons) {
    const seen = new Set<string>();
    for (const raw of item.taskTypes) {
      const tag = raw.trim().toLowerCase();
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({ tag, label: formatTaskTypeTag(tag), count }));
}

/** Filters lessons by selected task type (or returns all when filter is null or no longer matches). */
export function filterLessonsByTaskType(
  lessons: ReadonlyArray<AldoTaskLesson>,
  selectedTaskType: string | null,
): ReadonlyArray<AldoTaskLesson> {
  if (!selectedTaskType) return lessons;
  const target = selectedTaskType.trim().toLowerCase();
  return lessons.filter((item) =>
    item.taskTypes.some((tag) => tag.trim().toLowerCase() === target),
  );
}
