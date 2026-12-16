// Idempotency on the compute creates: a fresh UUID v4 per call, the same key on every SDK retry, a caller key kept
// as given and checked locally, the key on the result and on every error, Idempotent-Replayed as a boolean, and a
// 409 never retried.
import { describe, expect, it } from "vitest";
import DevupAI, {
    APIConnectionError,
    APIPromise,
    APITimeoutError,
    ComputeCreatePromise,
    ConflictError,
    DevupAPIError,
    InternalServerError,
    PaymentRequiredError,
    PermissionDeniedError,
    RateLimitError,
    UnprocessableEntityError,
    BadRequestError,
} from "../src/index";
import { errorResponse, hangUntilAborted, sequence } from "./helpers/mock-fetch";
import {
    CPU_INSTANCE_BODY,
    CREATED_INSTANCE,
    VOLUME,
    VOLUME_BODY,
    computeJson,
    computeSetup,
} from "./helpers/compute-fixtures";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NO_WAIT = { "retry-after-ms": "0" };
const CALLER_KEY = "fixture-create_key-01";

type Create = (client: DevupAI, options?: { idempotencyKey?: string; headers?: Record<string, string> }) => ComputeCreatePromise<unknown>;

const CREATES: Array<[string, Create, unknown]> = [
    ["instances.create", (c, options) => c.compute.instances.create(CPU_INSTANCE_BODY, options), CREATED_INSTANCE],
    ["volumes.create", (c, options) => c.compute.volumes.create(VOLUME_BODY, options), VOLUME],
];

describe.each(CREATES)("%s", (_name, create, answer) => {
    it("returns a ComputeCreatePromise whose idempotencyKey is a UUID v4, new for each call, and sent as the header", async () => {
        const { client, mock } = computeSetup(() => computeJson(answer, { status: 201 }));
        const first = create(client);
        const second = create(client);
        expect(first).toBeInstanceOf(ComputeCreatePromise);
        expect(first).toBeInstanceOf(APIPromise);
        expect(first.idempotencyKey).toMatch(UUID_V4);
        expect(second.idempotencyKey).toMatch(UUID_V4);
        expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
        await expect(first).resolves.toEqual(answer);
        await second;
        expect(mock.calls[0]!.headers.get("idempotency-key")).toBe(first.idempotencyKey);
        expect(mock.calls[1]!.headers.get("idempotency-key")).toBe(second.idempotencyKey);
    });

    it("sends the same key on every retry of one call (429, then 503, then 201)", async () => {
        const { client, mock } = computeSetup(
            sequence(
                errorResponse(429, "rate_limit_exceeded", "Fixture message.", NO_WAIT),
                errorResponse(503, "compute_temporarily_unavailable", "Fixture message.", NO_WAIT),
                computeJson(answer, { status: 201 }),
            ),
            { maxRetries: 2 },
        );
        const promise = create(client);
        await expect(promise).resolves.toEqual(answer);
        expect(mock.calls).toHaveLength(3);
        const keys = mock.calls.map((req) => req.headers.get("idempotency-key"));
        expect(keys).toEqual([promise.idempotencyKey, promise.idempotencyKey, promise.idempotencyKey]);
        expect(mock.calls.map((req) => req.text)).toEqual([mock.calls[0]!.text, mock.calls[0]!.text, mock.calls[0]!.text]);
    });

    it("keeps a caller key as given", async () => {
        const { client, mock } = computeSetup(() => computeJson(answer, { status: 201 }));
        const promise = create(client, { idempotencyKey: CALLER_KEY });
        expect(promise.idempotencyKey).toBe(CALLER_KEY);
        await promise;
        expect(mock.last().headers.get("idempotency-key")).toBe(CALLER_KEY);
    });

    it("replaces an Idempotency-Key given in headers with the key it returns", async () => {
        const { client, mock } = computeSetup(() => computeJson(answer, { status: 201 }), { headers: { "IDEMPOTENCY-KEY": "fixture-client-level" } });
        const promise = create(client, { headers: { "idempotency-key": "fixture-call-level" } });
        await promise;
        const sent: string[] = [];
        mock.last().headers.forEach((value, name) => {
            if (name === "idempotency-key") sent.push(value);
        });
        expect(sent).toEqual([promise.idempotencyKey]);
        expect(promise.idempotencyKey).toMatch(UUID_V4);
        const withKey = create(client, { idempotencyKey: CALLER_KEY, headers: { "Idempotency-Key": "fixture-call-level" } });
        await withKey;
        expect(mock.last().headers.get("idempotency-key")).toBe(CALLER_KEY);
    });

    it.each([
        ["empty", ""],
        ["too long", "k".repeat(129)],
        ["a space", "fixture key"],
        ["a slash", "fixture/key"],
        ["non-ASCII", "fixture-clé"],
        ["a newline", "fixture-key\n"],
        ["not a string", 7 as unknown as string],
    ])("refuses a caller key with %s before any request, without repeating it", async (_label, idempotencyKey) => {
        const { client, mock } = computeSetup(() => computeJson(answer, { status: 201 }));
        const promise = create(client, { idempotencyKey });
        expect(promise).toBeInstanceOf(ComputeCreatePromise);
        expect(promise.idempotencyKey).toBe("");
        const err = await promise.catch((e: unknown) => e);
        expect(err).toBeInstanceOf(DevupAPIError);
        const e = err as DevupAPIError;
        expect(e.status).toBe(0);
        expect(e.code).toBe("idempotency_key_required");
        expect(e.param).toBe("idempotencyKey");
        expect(e.message).toBe("idempotencyKey must be 1 to 128 letters, digits, _ or -.");
        if (typeof idempotencyKey === "string" && idempotencyKey.trim() !== "") expect(e.message).not.toContain(idempotencyKey.trim());
        expect(e.idempotencyKey).toBeUndefined();
        await expect(promise.withResponse()).rejects.toBe(err);
        expect(mock.calls).toHaveLength(0);
    });

    it("accepts a key of exactly 128 allowed characters", async () => {
        const { client, mock } = computeSetup(() => computeJson(answer, { status: 201 }));
        const key = "aZ0_-".repeat(25) + "abc";
        expect(key).toHaveLength(128);
        await create(client, { idempotencyKey: key });
        expect(mock.last().headers.get("idempotency-key")).toBe(key);
    });

    it("withResponse() gives the key and idempotentReplayed (true only for Idempotent-Replayed: true)", async () => {
        for (const [header, expected] of [["true", true], [" TRUE ", true], ["false", false], ["yes", false], [null, false]] as const) {
            const headers: Record<string, string> = header === null ? {} : { "Idempotent-Replayed": header };
            const { client } = computeSetup(() => computeJson(answer, { status: 201, headers }));
            const promise = create(client);
            const result = await promise.withResponse();
            expect(result.data).toEqual(answer);
            expect(result.idempotencyKey).toBe(promise.idempotencyKey);
            expect(result.idempotentReplayed).toBe(expected);
            expect(result.requestId).toBe("req_0123456789abcdef0123456789abcdef");
            expect(result.response.status).toBe(201);
            expect(await promise).toEqual(answer);
            expect(promise.withResponse()).toBe(promise.withResponse());
        }
    });

    it.each([
        [400, "validation_error", BadRequestError],
        [402, "insufficient_balance", PaymentRequiredError],
        [403, "compute_consent_required", PermissionDeniedError],
        [409, "duplicate_request", ConflictError],
        [422, "idempotency_key_reused", UnprocessableEntityError],
        [429, "rate_limit_exceeded", RateLimitError],
        [500, "internal_error", InternalServerError],
        [503, "out_of_stock", InternalServerError],
    ] as const)("puts the key on a %i %s error (after any retries)", async (status, code, cls) => {
        const { client, mock } = computeSetup(() => errorResponse(status, code, "Fixture message.", NO_WAIT), { maxRetries: 1 });
        const promise = create(client);
        const err = await promise.catch((e: unknown) => e);
        expect(err).toBeInstanceOf(cls);
        expect((err as DevupAPIError).code).toBe(code);
        expect((err as DevupAPIError).idempotencyKey).toBe(promise.idempotencyKey);
        expect(Object.keys(err as object)).toContain("idempotencyKey");
        const sent = new Set(mock.calls.map((req) => req.headers.get("idempotency-key")));
        expect([...sent]).toEqual([promise.idempotencyKey]);
        const viaWithResponse = await promise.withResponse().catch((e: unknown) => e);
        expect((viaWithResponse as DevupAPIError).idempotencyKey).toBe(promise.idempotencyKey);
    });

    it("puts the key on a connection error and on a timeout", async () => {
        const refused = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect"), { code: "ECONNREFUSED" }) });
        const a = computeSetup(() => {
            throw refused;
        }, { maxRetries: 0 });
        const p1 = create(a.client);
        const e1 = await p1.catch((e: unknown) => e);
        expect(e1).toBeInstanceOf(APIConnectionError);
        expect((e1 as APIConnectionError).idempotencyKey).toBe(p1.idempotencyKey);

        const b = computeSetup(hangUntilAborted, { maxRetries: 0, timeout: 30 });
        const p2 = create(b.client);
        const e2 = await p2.catch((e: unknown) => e);
        expect(e2).toBeInstanceOf(APITimeoutError);
        expect((e2 as APITimeoutError).idempotencyKey).toBe(p2.idempotencyKey);
    });

    it("never retries a 409 duplicate_request (exactly one request)", async () => {
        const { client, mock } = computeSetup(() => errorResponse(409, "duplicate_request", "Fixture message.", NO_WAIT), { maxRetries: 2 });
        const err = await create(client).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ConflictError);
        expect(mock.calls).toHaveLength(1);
    });

    it("a safe retry with the same key sends the same key and body, and reads the replayed answer", async () => {
        const { client, mock } = computeSetup(
            sequence(
                errorResponse(409, "duplicate_request", "Fixture message."),
                computeJson(answer, { status: 201, headers: { "Idempotent-Replayed": "true" } }),
            ),
            { maxRetries: 0 },
        );
        const first = create(client);
        const err = (await first.catch((e: unknown) => e)) as DevupAPIError;
        const again = create(client, { idempotencyKey: err.idempotencyKey });
        const result = await again.withResponse();
        expect(result.idempotentReplayed).toBe(true);
        expect(mock.calls[1]!.headers.get("idempotency-key")).toBe(first.idempotencyKey);
        expect(mock.calls[1]!.text).toBe(mock.calls[0]!.text);
    });
});

describe("errors of other compute methods carry no idempotency key", () => {
    it("a read error has no idempotencyKey property", async () => {
        const { client } = computeSetup(() => errorResponse(404, "not_found"), { maxRetries: 0 });
        const err = await client.compute.instances.retrieve("cpu_fixture0001").catch((e: unknown) => e);
        expect(err).toBeInstanceOf(DevupAPIError);
        expect(Object.prototype.hasOwnProperty.call(err, "idempotencyKey")).toBe(false);
        expect((err as DevupAPIError).idempotencyKey).toBeUndefined();
    });
});
