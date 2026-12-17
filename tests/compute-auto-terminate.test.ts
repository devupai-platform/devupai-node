// The 4.6.0 compute fields: the automatic delete time of an instance, the spending cap of the compute API key, the
// idempotency window and the exact-match `name` filter of the instance list, all typed from the vendored spec.
import { describe, expect, expectTypeOf, it } from "vitest";
import {
    DevupAPIError,
    ERROR_CODES,
    PaymentRequiredError,
    type ComputeCreatedInstance,
    type ComputeInstance,
    type ComputeInstanceCreateParams,
    type ComputeInstanceListParams,
    type ComputeLimits,
    type KnownErrorCode,
} from "../src/index";
import { errorResponse } from "./helpers/mock-fetch";
import {
    AUTO_TERMINATE_INSTANCE,
    CAPPED_LIMITS,
    CPU_AUTO_TERMINATE_BODY,
    CPU_INSTANCE_BODY,
    CPU_INSTANCE_ID,
    CREATED_INSTANCE,
    FIXTURE_AUTO_TERMINATE_AFTER_MINUTES,
    GPU_AUTO_TERMINATE_BODY,
    INSTANCE,
    INSTANCE_LIST,
    LIMITS,
    VOLUME_BODY,
    computeJson,
    computeSetup,
} from "./helpers/compute-fixtures";

/** The spending-cap refusal as a fixture: the SDK keeps the API's message as it is. */
const CAP_MESSAGE = "Fixture message: the compute API key has reached its spending cap.";
const NO_WAIT = { "retry-after-ms": "0" };

function queryOf(url: string): Record<string, string> {
    return Object.fromEntries(new URL(url).searchParams.entries());
}

describe("auto_terminate_after_minutes on instances.create", () => {
    it("is sent in the body exactly as given, for a CPU and a GPU instance", async () => {
        const { client, mock } = computeSetup(() => computeJson(CREATED_INSTANCE, { status: 201 }));
        await client.compute.instances.create(CPU_AUTO_TERMINATE_BODY);
        expect(mock.last().json).toStrictEqual(CPU_AUTO_TERMINATE_BODY);
        expect((mock.last().json as Record<string, unknown>).auto_terminate_after_minutes).toBe(FIXTURE_AUTO_TERMINATE_AFTER_MINUTES);
        await client.compute.instances.create(GPU_AUTO_TERMINATE_BODY);
        expect(mock.last().json).toStrictEqual(GPU_AUTO_TERMINATE_BODY);
    });

    it("a create without it sends no auto_terminate_after_minutes key", async () => {
        const { client, mock } = computeSetup(() => computeJson(CREATED_INSTANCE, { status: 201 }));
        await client.compute.instances.create(CPU_INSTANCE_BODY);
        expect(Object.keys(mock.last().json as object)).not.toContain("auto_terminate_after_minutes");
    });

    it("keeps the create's Idempotency-Key and retry rules: one key, the same on the request", async () => {
        const { client, mock } = computeSetup(() => computeJson(CREATED_INSTANCE, { status: 201 }));
        const promise = client.compute.instances.create(CPU_AUTO_TERMINATE_BODY);
        await promise;
        expect(mock.calls).toHaveLength(1);
        expect(mock.last().headers.get("idempotency-key")).toBe(promise.idempotencyKey);
    });
});

describe("auto_terminate_at on the instance", () => {
    it("is a number of Unix seconds when a time was set, returned as the API gives it", async () => {
        const { client } = computeSetup(() => computeJson(AUTO_TERMINATE_INSTANCE));
        const instance = await client.compute.instances.retrieve(CPU_INSTANCE_ID);
        expect(instance.auto_terminate_at).toBe(AUTO_TERMINATE_INSTANCE.auto_terminate_at);
        expect(Number.isInteger(instance.auto_terminate_at)).toBe(true);
    });

    it("is null when no time was set, on retrieve, list and create", async () => {
        const answers = [INSTANCE, INSTANCE_LIST, CREATED_INSTANCE];
        const { client } = computeSetup((_req, index) => computeJson(answers[index], { status: index === 2 ? 201 : 200 }));
        expect((await client.compute.instances.retrieve(CPU_INSTANCE_ID)).auto_terminate_at).toBeNull();
        expect((await client.compute.instances.list()).data[0]!.auto_terminate_at).toBeNull();
        expect((await client.compute.instances.create(CPU_INSTANCE_BODY)).auto_terminate_at).toBeNull();
    });
});

describe("limits: idempotency window and spending cap", () => {
    it("a key without a cap: idempotency_window_hours is a number, both cap fields are null", async () => {
        const { client } = computeSetup(() => computeJson(LIMITS));
        const limits = await client.compute.limits.retrieve();
        expect(limits).toEqual(LIMITS);
        expect(limits.idempotency_window_hours).toBe(LIMITS.idempotency_window_hours);
        expect(limits.spending_cap_dzd).toBeNull();
        expect(limits.spending_cap_used_dzd).toBeNull();
    });

    it("a key with a cap: both amounts are returned as the API gives them (DZD, up to 6 decimals)", async () => {
        const { client } = computeSetup(() => computeJson(CAPPED_LIMITS));
        const limits = await client.compute.limits.retrieve();
        expect(limits.spending_cap_dzd).toBe(CAPPED_LIMITS.spending_cap_dzd);
        expect(limits.spending_cap_used_dzd).toBe(CAPPED_LIMITS.spending_cap_used_dzd);
    });
});

describe("the name filter of instances.list", () => {
    it("is sent as the name query value, alone or with the other filters", async () => {
        const { client, mock } = computeSetup(() => computeJson(INSTANCE_LIST));
        await client.compute.instances.list({ name: INSTANCE.name });
        expect(queryOf(mock.last().url)).toEqual({ name: INSTANCE.name });
        await client.compute.instances.list({ name: INSTANCE.name, type: "cpu", status: "running", limit: 1 });
        expect(queryOf(mock.last().url)).toEqual({ name: INSTANCE.name, type: "cpu", status: "running", limit: "1" });
        expect(mock.calls.every((req) => req.method === "GET")).toBe(true);
    });

    it("a name with spaces or symbols is URL-encoded as one query value", async () => {
        const { client, mock } = computeSetup(() => computeJson(INSTANCE_LIST));
        await client.compute.instances.list({ name: "fixture a&b=c" });
        expect(new URL(mock.last().url).search).toBe("?name=fixture+a%26b%3Dc");
        expect(queryOf(mock.last().url)).toEqual({ name: "fixture a&b=c" });
    });
});

describe("402 budget_exhausted: the compute API key has reached its spending cap", () => {
    const CALLS: Array<[string, (client: ReturnType<typeof computeSetup>["client"]) => Promise<unknown>, boolean]> = [
        ["instances.create", (c) => c.compute.instances.create(CPU_INSTANCE_BODY), true],
        ["instances.start", (c) => c.compute.instances.start(CPU_INSTANCE_ID), false],
        ["volumes.create", (c) => c.compute.volumes.create(VOLUME_BODY), true],
    ];

    it.each(CALLS)("%s: PaymentRequiredError with the code, the message and the request id; sent once", async (_name, run, isCreate) => {
        const { client, mock } = computeSetup(() => errorResponse(402, "budget_exhausted", CAP_MESSAGE, NO_WAIT), { maxRetries: 2 });
        const err = await run(client).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(PaymentRequiredError);
        expect(err).toBeInstanceOf(DevupAPIError);
        const e = err as DevupAPIError;
        expect(e.status).toBe(402);
        expect(e.code).toBe("budget_exhausted");
        expect(e.message).toBe(CAP_MESSAGE);
        expect(e.requestId).toMatch(/^req_[0-9a-f]{32}$/);
        expect(mock.calls).toHaveLength(1);
        if (isCreate) expect(e.idempotencyKey).toBe(mock.last().headers.get("idempotency-key"));
        else expect(e.idempotencyKey).toBeUndefined();
    });

    it("budget_exhausted is a known code; the table keeps its 110 codes", () => {
        const code: KnownErrorCode = "budget_exhausted";
        expect(ERROR_CODES).toContain(code);
        expect(ERROR_CODES).toHaveLength(110);
    });
});

describe("types come from the vendored spec", () => {
    it("the create option, the instance time, the limits fields and the list filter are typed", () => {
        expectTypeOf<Extract<ComputeInstanceCreateParams, { type: "cpu" }>["auto_terminate_after_minutes"]>().toEqualTypeOf<number | undefined>();
        expectTypeOf<Extract<ComputeInstanceCreateParams, { type: "gpu" }>["auto_terminate_after_minutes"]>().toEqualTypeOf<number | undefined>();
        expectTypeOf<ComputeInstance["auto_terminate_at"]>().toEqualTypeOf<number | null>();
        expectTypeOf<ComputeCreatedInstance["auto_terminate_at"]>().toEqualTypeOf<number | null>();
        expectTypeOf<ComputeLimits["idempotency_window_hours"]>().toEqualTypeOf<number>();
        expectTypeOf<ComputeLimits["spending_cap_dzd"]>().toEqualTypeOf<number | null>();
        expectTypeOf<ComputeLimits["spending_cap_used_dzd"]>().toEqualTypeOf<number | null>();
        expectTypeOf<ComputeInstanceListParams["name"]>().toEqualTypeOf<string | undefined>();
    });
});
