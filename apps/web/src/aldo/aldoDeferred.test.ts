// @effect-diagnostics-next-line nodeBuiltinImport:off -- Tests the Node-only build resolver.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";
import { aldoDeferredModulesPlugin } from "../../vite/aldoDeferred";

const src = NodeURL.fileURLToPath(new URL("../", import.meta.url));

async function resolveCopy(source: string, target: string, importer: string, build = true) {
  const plugin = aldoDeferredModulesPlugin();
  if (!build && typeof plugin.configResolved === "function")
    await plugin.configResolved.call({} as never, { command: "serve" } as never);
  if (typeof plugin.resolveId !== "function") throw new Error("Expected a resolver function");
  return plugin.resolveId.call(
    { resolve: async () => ({ id: NodePath.join(src, target) }) } as never,
    source,
    NodePath.join(src, importer),
    {} as never,
  );
}

it("recognizes extensionless .logic imports for the pure Home copy", async () => {
  await expect(
    resolveCopy(
      "../components/pullRequest/pullRequestDetail.logic",
      "components/pullRequest/pullRequestDetail.logic.ts",
      "state/pullRequests.ts",
    ),
  ).resolves.toBe(NodePath.join(src, "components/pullRequest/pullRequestDetail.logic.ts?own"));
});
it("also recognizes existing extensionless Sidebar.logic copy users", async () => {
  await expect(
    resolveCopy("../components/Sidebar.logic", "components/Sidebar.logic.ts", "aldo/preload.ts"),
  ).resolves.toBe(NodePath.join(src, "components/Sidebar.logic.ts?own"));
});
it.each(["components/ChatView.tsx", "components/pullRequest/PullRequestDetailPanel.tsx"])(
  "leaves %s on the shared real module",
  async (importer) => {
    await expect(
      resolveCopy(
        "./pullRequest/pullRequestDetail.logic",
        "components/pullRequest/pullRequestDetail.logic.ts",
        importer,
      ),
    ).resolves.toBeNull();
  },
);
it("keeps one module in development", async () => {
  await expect(
    resolveCopy(
      "../components/pullRequest/pullRequestDetail.logic",
      "components/pullRequest/pullRequestDetail.logic.ts",
      "state/pullRequests.ts",
      false,
    ),
  ).resolves.toBeNull();
});
