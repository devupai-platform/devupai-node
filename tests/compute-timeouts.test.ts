// Timeouts: every compute call runs under a deadline (the client timeout or a per-call timeout); a response that
// never arrives ends in APITimeoutError. One hung call per method family.
import { describe, expect, it } from "vitest";
import DevupAI, { APITimeoutError } from "../src/index";
import { hangUntilAborted } from "./helpers/mock-fetch";
import {
    CPU_INSTANCE_BODY,
    CPU_INSTANCE_ID,
    GPU_INSTANCE_ID,
    QUOTE_BODY,
    VOLUME_BODY,
    VOLUME_ID,
    computeJson,
    computeSetup,
} from "./helpers/compute-fixtures";

/** A short deadline for the hung calls (milliseconds). */
const SHORT_MS = 40;
/** The upper bound a hung call may take in these tests (milliseconds). */
const BOUND_MS = 5_000;

const FAMILIES: Array<[string, (client: DevupAI, timeout?: number) => Promise<unknown>]> = [
    ["catalog GET", (c, timeout) => c.compute.gpuTypes.list(undefined, { timeout })],
    ["quote POST", (c, timeout) => c.compute.quotes.create(QUOTE_BODY, { timeout })],
    ["instance create", (c, timeout) => c.compute.instances.create(CPU_INSTANCE_BODY, { timeout })],
    ["instance action POST", (c, timeout) => c.compute.instances.stop(CPU_INSTANCE_ID, { timeout })],
    ["instance DELETE", (c, timeout) => c.compute.instances.delete(CPU_INSTANCE_ID, { timeout })],
    ["credentials", (c, timeout) => c.compute.instances.credentials.retrieve(GPU_INSTANCE_ID, { timeout })],
    ["volume create", (c, timeout) => c.compute.volumes.create(VOLUME_BODY, { timeout })],
    ["volume DELETE", (c, timeout) => c.compute.volumes.delete(VOLUME_ID, { timeout })],
];

describe("compute timeouts", () => {
    it.each(FAMILIES)("%s: a response that never arrives ends in APITimeoutError at the client timeout", async (_name, run) => {
        const { client, mock } = computeSetup(hangUntilAborted, { timeout: SHORT_MS, maxRetries: 0 });
        const started = Date.now();
        const err = await run(client).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(APITimeoutError);
        expect((err as APITimeoutError).status).toBe(0);
        expect((err as APITimeoutError).message).toBe(`The request timed out after ${SHORT_MS} ms.`);
        expect(Date.now() - started).toBeLessThan(BOUND_MS);
        expect(mock.calls).toHaveLength(1);
    });

    it.each(FAMILIES)("%s: a per-call timeout overrides the client timeout", async (_name, run) => {
        const { client } = computeSetup(hangUntilAborted, { maxRetries: 0 });
        const err = await run(client, SHORT_MS).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(APITimeoutError);
        expect((err as APITimeoutError).message).toBe(`The request timed out after ${SHORT_MS} ms.`);
    });

    it("a body that never finishes is covered by the deadline too", async () => {
        const { client } = computeSetup(
            (req) =>
                new Response(
                    new ReadableStream<Uint8Array>({
                        start(controller) {
                            controller.enqueue(new TextEncoder().encode("{"));
                            req.signal?.addEventListener("abort", () => controller.error(req.signal?.reason), { once: true });
                        },
                    }),
                    { status: 200, headers: { "content-type": "application/json" } },
                ),
            { timeout: SHORT_MS, maxRetries: 0 },
        );
        await expect(client.compute.limits.retrieve()).rejects.toBeInstanceOf(APITimeoutError);
    });

    it("a timeout of 0 is refused (no unbounded compute call)", async () => {
        const { client, mock } = computeSetup(() => computeJson({}));
        await expect(client.compute.limits.retrieve({ timeout: 0 })).rejects.toThrow("timeout must be a positive number of milliseconds.");
        await expect(client.compute.instances.create(CPU_INSTANCE_BODY, { timeout: 0 })).rejects.toThrow(TypeError);
        expect(mock.calls).toHaveLength(0);
        expect(() => computeSetup(() => computeJson({}), { timeout: 0 })).toThrow(TypeError);
    });

    it("the timeout error of a create carries its idempotency key", async () => {
        const { client } = computeSetup(hangUntilAborted, { timeout: SHORT_MS, maxRetries: 0 });
        const promise = client.compute.instances.create(CPU_INSTANCE_BODY);
        const err = await promise.catch((e: unknown) => e);
        expect(err).toBeInstanceOf(APITimeoutError);
        expect((err as APITimeoutError).idempotencyKey).toBe(promise.idempotencyKey);
    });
});
