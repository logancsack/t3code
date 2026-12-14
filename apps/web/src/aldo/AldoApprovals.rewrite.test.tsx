// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ApprovalAsk, ApprovalBody, ApprovalText, FieldValue, RewriteNote } from "./AldoApprovals";
import { type AldoApproval } from "./homeApi";

const email = (over: Partial<AldoApproval> = {}): AldoApproval => ({
  id: "ap_1",
  kind: "email",
  provider: "google",
  title: "Offer",
  summary: "To Jordan",
  fields: [],
  body: "Yes, thank you. I accept.",
  approveLabel: "Send",
  discardLabel: "Discard",
  status: "pending",
  result: null,
  failed: false,
  thread: null,
  threadTitle: null,
  createdAt: "2026-10-21T12:00:00Z",
  decidedAt: null,
  ...over,
});

describe("a draft Aldo rewrote", () => {
  it("underlines the new words and says so", () => {
    const a = email({ previous: { title: "Offer", body: "Yes, thank you." } });
    expect(renderToStaticMarkup(<ApprovalText approval={a} />)).toContain("<ins");
    expect(renderToStaticMarkup(<RewriteNote approval={a} />)).toContain(
      "Aldo rewrote it. The new words in the text are underlined.",
    );
  });

  it("says what the subject was when it changed, with the text or alone", () => {
    const both = email({
      title: "Accepting the offer",
      previous: { title: "Offer", body: "Yes." },
    });
    expect(renderToStaticMarkup(<RewriteNote approval={both} />)).toContain(
      "Aldo rewrote it. The new words in the text are underlined. The subject was “Offer”.",
    );
    const subject = email({
      title: "Accepting the offer",
      previous: { title: "Offer", body: "Yes, thank you. I accept." },
    });
    expect(renderToStaticMarkup(<RewriteNote approval={subject} />)).toContain(
      "Aldo changed the subject from “Offer”.",
    );
  });

  it("says nothing of one Aldo didn't rewrite", () => {
    expect(renderToStaticMarkup(<RewriteNote approval={email()} />)).toBe("");
  });

  it("underlines the title and fields Aldo changed, under one note", () => {
    const a = email({
      title: "Accepting the offer",
      fields: [
        { label: "To", value: "jordan@example.com" },
        { label: "When", value: "Friday at noon" },
      ],
      previous: {
        title: "Offer",
        body: "Yes, thank you. I accept.",
        fields: [
          { label: "To", value: "jordan@example.com" },
          { label: "When", value: "Thursday at noon" },
        ],
      },
    });
    const ask = (title: string) => `Send “${title}”?`;
    expect(renderToStaticMarkup(<ApprovalAsk approval={a} ask={ask} />)).toBe(
      'Send “<ins class="text-inherit underline decoration-primary decoration-[1.5px] underline-offset-[3px]">Accepting the offer</ins>”?',
    );
    const [to, when] = a.fields;
    expect(renderToStaticMarkup(<FieldValue approval={a} field={to!} />)).not.toContain("<ins");
    expect(renderToStaticMarkup(<FieldValue approval={a} field={when!} />)).toContain("<ins");
    expect(renderToStaticMarkup(<RewriteNote approval={a} />)).toContain(
      "Aldo changed the subject from “Offer” and the details. The new words are underlined.",
    );
    const detailsOnly = { ...a, title: "Offer", previous: { ...a.previous!, title: "Offer" } };
    expect(renderToStaticMarkup(<RewriteNote approval={detailsOnly} />)).toContain(
      "Aldo changed the details. The new words are underlined.",
    );
  });

  it("marks a field a revision added, and leaves fields alone where none were compared", () => {
    const field = { label: "Cc", value: "sam@example.com" };
    const added = email({
      fields: [field],
      previous: { title: "Offer", body: "Yes.", fields: [] },
    });
    expect(renderToStaticMarkup(<FieldValue approval={added} field={field} />)).toContain("<ins");
    const uncompared = email({ fields: [field], previous: { title: "Offer", body: "Yes." } });
    expect(renderToStaticMarkup(<FieldValue approval={uncompared} field={field} />)).toBe(
      "sam@example.com",
    );
  });

  it.each(["start", "confirm"] as const)(
    "keeps a %s card's Markdown until a revision changes its text",
    (kind) => {
      const legacy = email({ kind, body: "**Bold** brief" });
      const revised = {
        ...legacy,
        body: "**Bold** brief, now longer",
        previous: { title: "Offer", body: "**Bold** brief" },
      };
      const text = (a: AldoApproval) =>
        renderToStaticMarkup(<ApprovalBody approval={a} lines={3} className="text-sm" />);
      expect(text(legacy)).not.toContain("<ins");
      expect(text(revised)).toContain("<ins");
      expect(text(revised)).toContain("whitespace-pre-wrap");
    },
  );
});
