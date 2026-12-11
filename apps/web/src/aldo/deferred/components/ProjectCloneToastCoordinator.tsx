import { useConnectedEnvironmentIds } from "../../../state/environments";
import { deferred } from "../../deferred";

const Coordinator = deferred(() =>
  import("../../../components/ProjectCloneToastCoordinator").then(
    (m) => m.ProjectCloneToastCoordinator,
  ),
);

/** Loads once an environment connects; sleeping machines cannot clone repositories. */
export function ProjectCloneToastCoordinator() {
  const connectedIds = useConnectedEnvironmentIds();
  return connectedIds.length > 0 ? <Coordinator /> : null;
}
