import type { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";

/**
 * Sent by MCP clients that cannot defer tools themselves. The T3 MCP server then
 * lists only a core set plus `tool_search`, which lists the rest on demand.
 */
export const MCP_TOOL_EXPOSURE_HEADER = "t3-tool-exposure";

/** Comma-separated toolkit/group tokens omitted by the T3 MCP server and prompt builders. */
export const DISABLED_MCP_TOOLKITS_ENV = "T3CODE_DISABLED_MCP_TOOLKITS";

const MCP_TOOLKIT_GROUPS = [
  "preview",
  "previewControls",
  "pullRequests",
  "issues",
  "device",
  "theme",
  "projects",
  "worktrees",
  "environmentPreferences",
  "schedules",
  "secrets",
  "threadLaunch",
  "sendToUser",
] as const;

export type McpToolkitGroup = (typeof MCP_TOOLKIT_GROUPS)[number];

const MCP_TOOLKIT_GROUP_BY_LOWER = new Map<string, McpToolkitGroup>(
  MCP_TOOLKIT_GROUPS.map((group) => [group.toLowerCase(), group]),
);

export function parseDisabledMcpToolkits(
  value: string | undefined = process.env[DISABLED_MCP_TOOLKITS_ENV],
): ReadonlySet<McpToolkitGroup> {
  if (!value) return new Set();
  const disabled = new Set<McpToolkitGroup>();
  for (const raw of value.split(",")) {
    const token = raw.trim().toLowerCase();
    if (token.length === 0) continue;
    const group = MCP_TOOLKIT_GROUP_BY_LOWER.get(token);
    if (group !== undefined) disabled.add(group);
  }
  return disabled;
}

export function isMcpToolkitDisabled(
  group: McpToolkitGroup,
  value: string | undefined = process.env[DISABLED_MCP_TOOLKITS_ENV],
): boolean {
  return parseDisabledMcpToolkits(value).has(group);
}

export interface McpProviderSessionConfig {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly providerSessionId: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly endpoint: string;
  readonly authorizationHeader: string;
  /** Omit preview_* instructions when the user withholds agent browser access. */
  readonly browserToolsAvailable: boolean;
  readonly capabilities?: ReadonlySet<string>;
  readonly agentDeviceEnvironment?: Readonly<Record<string, string>>;
  /** True while a delegated task this thread started will wake it with its result. */
  readonly hasPendingWake?: Effect.Effect<boolean>;
}

export function withAgentDeviceEnvironment(
  base: NodeJS.ProcessEnv,
  config: Pick<McpProviderSessionConfig, "agentDeviceEnvironment"> | undefined,
): NodeJS.ProcessEnv {
  const extra = config?.agentDeviceEnvironment;
  if (!extra) return base;
  const separator = extra.PATH_SEPARATOR ?? ":";
  const basePath = base.PATH ?? base.Path;
  const { PATH: shimDir, PATH_SEPARATOR: _separator, ...rest } = extra;
  return {
    ...base,
    ...rest,
    ...(shimDir ? { PATH: basePath ? `${shimDir}${separator}${basePath}` : shimDir } : {}),
  };
}
