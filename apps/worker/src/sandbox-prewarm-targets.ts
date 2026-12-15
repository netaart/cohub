import { DEFAULT_SANDBOX_POOL, loadSandboxPlacementConfig } from "@cohub/infra/config-runtime/sandbox-placement";
import type { CoreV1Api } from "@kubernetes/client-node";
import { config } from "./config.js";

type ConfigMaps = Pick<CoreV1Api, "readNamespacedConfigMap" | "replaceNamespacedConfigMap">;

export async function reconcilePrewarmTargets(api: ConfigMaps, namespace: string, configRoot: string) {
  const target = { namespace, name: "sandbox-prewarm-targets" };
  // Read the resource version before the file so an older sync cannot overwrite a newer publication.
  const current = await api.readNamespacedConfigMap(target);
  const placements = await loadSandboxPlacementConfig(configRoot, () => {
    throw new Error("Cannot read sandbox/placements.yaml; keeping previously published prewarm targets");
  });
  const used = new Set([DEFAULT_SANDBOX_POOL, ...placements.users.values()]);
  const pools = [...placements.pools.values()]
    .filter(({ name }) => used.has(name))
    .map(({ name, nodeSelector, tolerations }) => ({ name, nodeSelector, tolerations }));
  const json = JSON.stringify(pools);
  if (current.data?.["pools.json"] === json) return;
  await api.replaceNamespacedConfigMap({
    ...target,
    body: { ...current, data: { ...current.data, "pools.json": json } },
  });
}

export async function publishPrewarmTargets() {
  if (!process.env.KUBERNETES_SERVICE_HOST || !config.platformSpaceId) return;
  const { CoreV1Api, KubeConfig, createConfiguration } = await import("@kubernetes/client-node");
  const kube = new KubeConfig();
  kube.loadFromCluster();
  const namespace = kube.getContextObject(kube.getCurrentContext())?.namespace?.trim();
  if (!namespace) throw new Error("Missing worker namespace for sandbox-prewarm-targets");
  const api = kube.makeApiClient(CoreV1Api);
  const { middleware } = createConfiguration({
    promiseMiddleware: [{
      async pre(request) {
        request.setSignal(AbortSignal.timeout(3000));
        return request;
      },
      async post(response) { return response; },
    }],
  });
  const client: ConfigMaps = {
    readNamespacedConfigMap: (params) => api.readNamespacedConfigMap(params, { middleware }),
    replaceNamespacedConfigMap: (params) => api.replaceNamespacedConfigMap(params, { middleware }),
  };
  try {
    await reconcilePrewarmTargets(client, namespace, config.platformConfigRoot);
  } catch (error) {
    if ((error as { code?: number }).code !== 409) throw error;
    await reconcilePrewarmTargets(client, namespace, config.platformConfigRoot);
  }
}
