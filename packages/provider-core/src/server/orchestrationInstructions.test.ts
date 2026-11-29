import { assert, describe, it } from "@effect/vitest";

import {
  activeOrchestrationInstructions,
  activeOrchestrationSections,
  T3_CODE_BROWSER_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
  t3AcpPromptWithInstructions,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";
import { DISABLED_MCP_TOOLKITS_ENV, parseDisabledMcpToolkits } from "./mcpSession.ts";

describe("T3 device instructions", () => {
  it("route device work through device_open and give Claude the line that loads the tools", () => {
    for (const intent of ["`device_list`", "`device_open`", "`agent-device`", "ssh", "`hostId`"]) {
      assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, intent);
    }
    assert.notInclude(T3_CODE_DEVICE_TOOL_INSTRUCTIONS, "ToolSearch");
    const loadLine =
      " Load them with ToolSearch `select:mcp__t3-code__device_list,mcp__t3-code__device_open,mcp__t3-code__device_screenshot,mcp__t3-code__device_close`.";
    assert.include(T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH, loadLine);
    assert.equal(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS_WITH_TOOL_SEARCH.replace(loadLine, ""),
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
  });

  it("open the app before the returned command's snapshots, screenshots and input", () => {
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "its snapshots, screenshots and input need `open <app>` first,",
    );
  });

  it("keep the failure rule from taking over or closing a session another thread holds", () => {
    // agent-device's DEVICE_IN_USE advice is to rerun with the owner's --session or close it first.
    assert.include(
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
      "follow its advice once, but never reuse or close another session; if it still fails,",
    );
  });

  it("reach OpenCode and Cursor only when the session holds device access", () => {
    assert.include(t3OrchestrationSystemPrompt(true, true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(t3OrchestrationSystemPrompt(true, false), "## T3 Code devices");
    assert.isUndefined(t3OrchestrationSystemPrompt(false, true));

    const firstRun = (hasDeviceTools: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
      });
    assert.include(firstRun(true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(firstRun(false), "## T3 Code devices");

    const laterRun = (deviceInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: true,
        orchestrationDelivered: true,
        deviceInstructionsDelivered,
      });
    assert.include(laterRun(false), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.notInclude(laterRun(false), T3_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(laterRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(t3AcpPromptWithInstructions({ prompt: "Hi.", state }), "## T3 Code devices");
  });

  it("omits browser tool instructions from ACP prompts when browser access is off or preview is disabled", () => {
    const enabled = t3AcpPromptWithInstructions({
      prompt: "Check the page.",
      state: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: true,
      },
    });
    assert.include(enabled, T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim());

    const disabled = t3AcpPromptWithInstructions({
      prompt: "Check the page.",
      state: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.notInclude(disabled, "## T3 Code browser");

    const toggled = t3AcpPromptWithInstructions({
      prompt: "Now check it.",
      state: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: true,
      },
      previousState: {
        interactionMode: "default",
        hasT3Mcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
      },
    });
    assert.include(toggled, T3_CODE_BROWSER_TOOL_INSTRUCTIONS.trim());

    const prev = process.env[DISABLED_MCP_TOOLKITS_ENV];
    process.env[DISABLED_MCP_TOOLKITS_ENV] = " PREVIEW , PullRequests , unknown ";
    try {
      assert.deepEqual([...parseDisabledMcpToolkits()], ["preview", "pullRequests"]);
      const envDisabled = t3AcpPromptWithInstructions({
        prompt: "Check the page.",
        state: {
          interactionMode: "default",
          hasT3Mcp: true,
          hasDeviceTools: false,
          hasBrowserTools: true,
        },
      });
      assert.notInclude(envDisabled, "## T3 Code browser");
    } finally {
      if (prev === undefined) delete process.env[DISABLED_MCP_TOOLKITS_ENV];
      else process.env[DISABLED_MCP_TOOLKITS_ENV] = prev;
    }
  });

  it("omits secrets, schedules, threadLaunch, and preview instructions when disabled and matches default byte-for-byte when unset", () => {
    const prev = process.env[DISABLED_MCP_TOOLKITS_ENV];
    try {
      delete process.env[DISABLED_MCP_TOOLKITS_ENV];
      assert.equal(activeOrchestrationInstructions(), T3_CODE_ORCHESTRATION_INSTRUCTIONS);
      assert.lengthOf(activeOrchestrationSections(), 3);
      assert.include(activeOrchestrationInstructions(), "`request_secret`");
      assert.include(activeOrchestrationInstructions(), "`schedule_task`");
      assert.include(activeOrchestrationInstructions(), "`t3_thread_launch`");
      assert.include(activeOrchestrationInstructions(), "`preview_*`");

      process.env[DISABLED_MCP_TOOLKITS_ENV] = "secrets";
      const withoutSecrets = activeOrchestrationInstructions();
      assert.notInclude(withoutSecrets, "request_secret");
      assert.include(withoutSecrets, "- Asked only to schedule: `schedule_task`");
      assert.include(withoutSecrets, "`t3_thread_launch`");

      process.env[DISABLED_MCP_TOOLKITS_ENV] = "schedules";
      const withoutSchedules = activeOrchestrationInstructions();
      assert.include(withoutSchedules, "`request_secret`");
      assert.notInclude(withoutSchedules, "schedule_task");
      assert.include(withoutSchedules, "`t3_thread_launch`");

      process.env[DISABLED_MCP_TOOLKITS_ENV] = "secrets, schedules, threadLaunch, preview";
      const allTrimmed = activeOrchestrationInstructions();
      assert.notInclude(allTrimmed, "request_secret");
      assert.notInclude(allTrimmed, "schedule_task");
      assert.notInclude(allTrimmed, "t3_thread_launch");
      assert.notInclude(allTrimmed, "create_threads");
      assert.notInclude(allTrimmed, "preview_*");
      assert.notInclude(allTrimmed, "\n- \n");
      assert.include(allTrimmed, "Use `delegate_task`");
      assert.include(allTrimmed, "`html_preview`");

      const acpPrompt = t3AcpPromptWithInstructions({
        prompt: "Help me.",
        state: { interactionMode: "default", hasT3Mcp: true, hasDeviceTools: false },
      });
      assert.notInclude(acpPrompt, "request_secret");
      assert.notInclude(acpPrompt, "schedule_task");
      assert.notInclude(acpPrompt, "t3_thread_launch");

      const systemPrompt = t3OrchestrationSystemPrompt(true, false);
      assert.isDefined(systemPrompt);
      assert.notInclude(systemPrompt!, "request_secret");
      assert.notInclude(systemPrompt!, "schedule_task");
      assert.notInclude(systemPrompt!, "t3_thread_launch");
    } finally {
      if (prev === undefined) delete process.env[DISABLED_MCP_TOOLKITS_ENV];
      else process.env[DISABLED_MCP_TOOLKITS_ENV] = prev;
    }
  });
});
