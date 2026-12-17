// client.compute.*: for each of the 20 operations, the URL, method, query, body and headers the SDK sends.
import { describe, expect, it } from "vitest";
import { APIPromise, DevupAPIError, VERSION } from "../src/index";
import { BASE } from "./helpers/mock-fetch";
import {
    COMPUTE_CALLS,
    COMPUTE_KEY,
    CPU_AUTO_TERMINATE_BODY,
    CPU_INSTANCE_BODY,
    CPU_INSTANCE_ID,
    CHARGE_ID,
    GPU_AUTO_TERMINATE_BODY,
    GPU_INSTANCE_BODY,
    GPU_TYPE_ID,
    QUOTE_BODY,
    VOLUME_BODY,
    VOLUME_ID,
    computeJson,
    computeSetup,
} from "./helpers/compute-fixtures";

function pathOf(url: string): string {
    const parsed = new URL(url);
    return parsed.pathname.slice(new URL(BASE).pathname.length);
}

function queryOf(url: string): Record<string, string> {
    return Object.fromEntries(new URL(url).searchParams.entries());
}

describe("compute requests", () => {
    it.each(COMPUTE_CALLS.map((call) => [call.name, call] as const))("%s: method, path, headers and parsed answer", async (_name, call) => {
        const { client, mock } = computeSetup(() => computeJson(call.answer, { status: call.kind === "create" ? 201 : 200 }));
        const result = await call.run(client);
        expect(result).toEqual(call.answer);
        expect(mock.calls).toHaveLength(1);
        const req = mock.last();
        expect(req.method).toBe(call.method);
        expect(pathOf(req.url)).toBe(call.path);
        expect(new URL(req.url).search).toBe("");
        expect(req.headers.get("authorization")).toBe(`Bearer ${COMPUTE_KEY}`);
        expect(req.headers.get("accept")).toBe("application/json");
        expect(req.headers.get("user-agent")).toBe(`devupai-node/${VERSION}`);
        expect(req.headers.has("idempotency-key")).toBe(call.kind === "create");
        if (call.method === "POST" && call.kind !== "action") {
            expect(req.headers.get("content-type")).toBe("application/json");
        } else {
            expect(req.body).toBeNull();
            expect(req.headers.has("content-type")).toBe(false);
        }
    });

    it("every compute method returns an APIPromise", async () => {
        const { client } = computeSetup(() => computeJson({}));
        for (const call of COMPUTE_CALLS) {
            const promise = call.run(client);
            expect(promise, call.name).toBeInstanceOf(APIPromise);
            await promise.catch(() => undefined);
        }
    });

    it("POST bodies are sent exactly as given", async () => {
        const { client, mock } = computeSetup(() => computeJson({}));
        await client.compute.quotes.create(QUOTE_BODY);
        expect(mock.last().json).toStrictEqual(QUOTE_BODY);
        await client.compute.instances.create(CPU_INSTANCE_BODY);
        expect(mock.last().json).toStrictEqual(CPU_INSTANCE_BODY);
        await client.compute.instances.create(GPU_INSTANCE_BODY);
        expect(mock.last().json).toStrictEqual(GPU_INSTANCE_BODY);
        await client.compute.volumes.create(VOLUME_BODY);
        expect(mock.last().json).toStrictEqual(VOLUME_BODY);
    });

    it("an instance create body with auto_terminate_after_minutes is sent exactly as given", async () => {
        const { client, mock } = computeSetup(() => computeJson({}));
        await client.compute.instances.create(CPU_AUTO_TERMINATE_BODY);
        expect(mock.last().json).toStrictEqual(CPU_AUTO_TERMINATE_BODY);
        await client.compute.instances.create(GPU_AUTO_TERMINATE_BODY);
        expect(mock.last().json).toStrictEqual(GPU_AUTO_TERMINATE_BODY);
    });

    it("instances.list sends the name filter as a query value", async () => {
        const { client, mock } = computeSetup(() => computeJson({}));
        await client.compute.instances.list({ name: "fixture-instance", after: CPU_INSTANCE_ID });
        expect(queryOf(mock.last().url)).toEqual({ name: "fixture-instance", after: CPU_INSTANCE_ID });
    });

    it("query parameters are sent as given; numbers as text; undefined values are left out", async () => {
        const { client, mock } = computeSetup(() => computeJson({}));
        await client.compute.gpuTypes.list({ include: "unavailable" });
        expect(queryOf(mock.last().url)).toEqual({ include: "unavailable" });
        await client.compute.cpuTypes.list({ include: "unavailable" });
        expect(queryOf(mock.last().url)).toEqual({ include: "unavailable" });
        await client.compute.templates.list({ type: "gpu", gpu_type: GPU_TYPE_ID });
        expect(queryOf(mock.last().url)).toEqual({ type: "gpu", gpu_type: GPU_TYPE_ID });
        await client.compute.usage.retrieve({ start_time: "1", end_time: "2", granularity: "month", type: "all" });
        expect(queryOf(mock.last().url)).toEqual({ start_time: "1", end_time: "2", granularity: "month", type: "all" });
        await client.compute.instances.list({ limit: 3, after: CPU_INSTANCE_ID, type: "cpu", status: "stopped" });
        expect(queryOf(mock.last().url)).toEqual({ limit: "3", after: CPU_INSTANCE_ID, type: "cpu", status: "stopped" });
        await client.compute.instances.list({ before: CPU_INSTANCE_ID, after: undefined });
        expect(queryOf(mock.last().url)).toEqual({ before: CPU_INSTANCE_ID });
        await client.compute.instances.charges.list(CPU_INSTANCE_ID, { start_time: "1", end_time: "2", limit: 4, after: CHARGE_ID });
        expect(queryOf(mock.last().url)).toEqual({ start_time: "1", end_time: "2", limit: "4", after: CHARGE_ID });
        await client.compute.instances.load.retrieve(CPU_INSTANCE_ID, { start_time: "1", end_time: "2", resolution: "5m" });
        expect(queryOf(mock.last().url)).toEqual({ start_time: "1", end_time: "2", resolution: "5m" });
        await client.compute.volumes.list({ limit: 5, before: VOLUME_ID });
        expect(queryOf(mock.last().url)).toEqual({ limit: "5", before: VOLUME_ID });
        expect(mock.calls.every((req) => req.method === "GET")).toBe(true);
    });

    it("ids are sent as one URL-encoded path segment", async () => {
        const { client, mock } = computeSetup(() => computeJson({}));
        await client.compute.instances.retrieve("gpu_a b/c?d");
        expect(new URL(mock.last().url).pathname).toBe("/v1/compute/instances/gpu_a%20b%2Fc%3Fd");
        await client.compute.volumes.delete("vol_x/y");
        expect(new URL(mock.last().url).pathname).toBe("/v1/compute/volumes/vol_x%2Fy");
        await client.compute.instances.charges.list("cpu_x#y");
        expect(new URL(mock.last().url).pathname).toBe("/v1/compute/instances/cpu_x%23y/charges");
    });

    const ID_METHODS: Array<[string, (client: ReturnType<typeof computeSetup>["client"], id: string) => Promise<unknown>]> = [
        ["instances.retrieve", (c, id) => c.compute.instances.retrieve(id)],
        ["instances.stop", (c, id) => c.compute.instances.stop(id)],
        ["instances.start", (c, id) => c.compute.instances.start(id)],
        ["instances.delete", (c, id) => c.compute.instances.delete(id)],
        ["instances.credentials.retrieve", (c, id) => c.compute.instances.credentials.retrieve(id)],
        ["instances.charges.list", (c, id) => c.compute.instances.charges.list(id)],
        ["instances.load.retrieve", (c, id) => c.compute.instances.load.retrieve(id)],
        ["volumes.retrieve", (c, id) => c.compute.volumes.retrieve(id)],
        ["volumes.delete", (c, id) => c.compute.volumes.delete(id)],
    ];

    it.each(ID_METHODS)("%s refuses an empty, dot or non-string id locally (validation_error, param id, no request)", async (_name, run) => {
        const { client, mock } = computeSetup(() => computeJson({}));
        for (const id of ["", ".", "..", 7 as unknown as string, undefined as unknown as string]) {
            const err = await run(client, id).catch((e: unknown) => e);
            expect(err).toBeInstanceOf(DevupAPIError);
            const e = err as DevupAPIError;
            expect(e.status).toBe(0);
            expect(e.code).toBe("validation_error");
            expect(e.param).toBe("id");
        }
        expect(mock.calls).toHaveLength(0);
    });
});
