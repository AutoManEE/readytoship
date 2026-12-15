// The release page resolvers (Custom UI calls these with invoke from @forge/bridge). They wrap the engine and return
// plain data the page draws. Shared by the Forge app (src/index.js), the offline preview (mock bridge) and the tests.
import { buildReleaseView } from './engine/view.js';

/** @param {{ versions: (projectKey: string) => any, release: (projectKey: string, version: string, opts: { preset?: string|null }) => Promise<{ report: any }> }} service */
export function createReleaseResolvers(service) {
  return {
    async getVersions({ context }) {
      return service.versions(context?.extension?.project?.key);
    },
    async getReleaseView({ payload, context }) {
      const preset = payload?.preset || null;
      const { report } = await service.release(context?.extension?.project?.key, payload?.version, { preset });
      return buildReleaseView(report, { preset });
    },
  };
}
