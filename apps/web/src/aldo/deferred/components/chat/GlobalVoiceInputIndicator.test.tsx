// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
const choice = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../../../speech/voiceConsent", () => ({ useAudioChoice: () => choice.current }));
vi.mock("../../../../components/chat/GlobalVoiceInputIndicator", () => ({
  GlobalVoiceInputIndicator: ({ hidden }: { hidden: boolean }) => (
    <div data-indicator={hidden ? "hidden" : "shown"} />
  ),
}));
import { GlobalVoiceInputIndicator } from "./GlobalVoiceInputIndicator";
it("loads the retained recording host only with an audio grant and preserves hidden state", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  choice.current = null;
  try {
    await act(() => root.render(<GlobalVoiceInputIndicator />));
    expect(container.childElementCount).toBe(0);
    choice.current = "off";
    await act(() => root.render(<GlobalVoiceInputIndicator />));
    expect(container.childElementCount).toBe(0);
    choice.current = { id: "grant", destination: { kind: "environment", environmentId: "env" } };
    await act(async () => {
      root.render(<GlobalVoiceInputIndicator hidden />);
    });
    expect(container.querySelector("[data-indicator]")?.getAttribute("data-indicator")).toBe(
      "hidden",
    );
    choice.current = null;
    await act(() => root.render(<GlobalVoiceInputIndicator />));
    expect(container.childElementCount).toBe(0);
  } finally {
    await act(() => root.unmount());
    choice.current = null;
  }
});
