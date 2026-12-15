import * as z from "zod";

const deployment = z.object({ name: z.string(), uuid: z.string().min(1), status: z.string() });
const envelope = z.object({ code: z.string().min(1), data: z.unknown().optional() });

export class AllocationRejected extends Error {}

export function providerData(status: number, body: unknown, creating: boolean) {
  const result = envelope.safeParse(body);
  if (creating && ([400, 401, 403, 422].includes(status) || (status === 200 && result.success && result.data.code === "BadRequest"))) {
    throw new AllocationRejected("AutoDL rejected allocation");
  }
  if (status < 200 || status >= 300 || !result.success || result.data.code !== "Success") throw new Error("Unconfirmed AutoDL response");
  return result.data.data;
}

export const machineProfile = z.object({
  image: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  regions: z.array(z.string().min(1)).min(1),
  cards: z.array(z.string().min(1)).min(1),
  maxPrice: z.number().int().positive().max(10000),
  cuda: z.number().int().min(118).max(999),
});

export function containerRequest(name: string, profile: z.infer<typeof machineProfile>, manifest: string) {
  const ticket = Buffer.from(manifest).toString("base64url");
  return {
    name, deployment_type: "Container", reuse_container: false, reuse_container_scope: "deployment",
    container_template: {
      image_uuid: profile.image, dc_list: profile.regions, gpu_name_set: profile.cards, gpu_num: 1,
      cpu_num_from: 1, cpu_num_to: 128, memory_size_from: 16, memory_size_to: 1024,
      cuda_v_from: profile.cuda, cuda_v_to: 999, price_from: 1, price_to: profile.maxPrice,
      cmd: `exec timeout -k 10s 2700s /usr/bin/python3 /opt/render/worker.py ${ticket}`,
    },
  };
}

export class AutoDL {
  constructor(private readonly token: string, private readonly profile: z.infer<typeof machineProfile>) {}

  private async request(path: string, body: object, method = "POST") {
    const response = await fetch(`https://api.autodl.com/api/v1/dev/deployment${path}`, {
      method, redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { Authorization: this.token, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return providerData(response.status, response.ok ? await response.json() : null, path === "");
  }

  async create(name: string, manifest: string) {
    const data = await this.request("", containerRequest(name, this.profile, manifest));
    return z.object({ deployment_uuid: z.string().min(1) }).parse(data).deployment_uuid;
  }

  async find(name: string) {
    const data = await this.request("/list", { name, page_index: 1, page_size: 2 });
    return z.object({ list: z.array(deployment).max(1) }).parse(data).list.find((item) => item.name === name);
  }

  async stop(uuid: string) {
    await this.request("/operate", { deployment_uuid: uuid, operate: "stop" }, "PUT");
  }
}
