// Keep the running JAR intact while an isolated source tree is being built.
import { releaseIdentity, remote, step, verifyDeploymentCompatibility } from "./deploy-common.mjs";

const { id, sha } = releaseIdentity();
step("Isolated API and browser compatibility checks", verifyDeploymentCompatibility);
step("Isolated build, restart and health check (automatic JAR rollback on failure)", () =>
  remote("deploy-backend-remote.sh", [id, sha]));
console.log("Backend deployed and verified: " + id);
