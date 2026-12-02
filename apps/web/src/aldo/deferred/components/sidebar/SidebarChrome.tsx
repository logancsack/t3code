import { deferred } from "../../../deferred";

export const SidebarBrandWidthProbe = deferred(() =>
  import("../../../../components/sidebar/SidebarBrandMark").then((m) => m.SidebarBrandWidthProbe),
);
