// Keys: the compute API key goes only to compute paths and the model API key never does; missing keys are
// refused locally before any request; neither key appears in errors, inspect output or debug events.
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import DevupAI, { AuthenticationError, DevupAPIError, MissingAPIKeyError, type DebugEvent } from "../src/index";
import { APIClient } from "../src/core/client";
import { MODEL_A, errorResponse, jsonResponse, mockFetch, type RecordedRequest } from "./helpers/mock-fetch";
import { COMPUTE_CALLS, COMPUTE_KEY, MODEL_KEY, computeJson, computeSetup } from "./helpers/compute-fixtures";

const MISSING_COMPUTE_MESSAGE =
    "DEVUP AI compute API key is missing. Pass computeApiKey to new DevupAI() or set the DEVUP_COMPUTE_KEY environment variable.";
const MISSING_MODEL_MESSAGE = "DEVUP AI API key is missing. Pass apiKey to new DevupAI().";
const ENV_KEY = "fixture-compute-key-from-env";

afterEach(() => {
    vi.unstubAllEnvs();
});

/** One call per model method family (the same calls as the transport test, without streams). */
function modelCalls(client: DevupAI): Array<[string, () => Promise<unknown>]> {
    const blob = new Blob(["x"]);
    return [
        ["chat.completions.create", () => client.chat.completions.create({ model: MODEL_A, messages: [{ role: "user", content: "Hi" }] })],
        ["responses.create", () => client.responses.create({ model: MODEL_A, input: "Hi" })],
        ["models.list", () => client.models.list()],
        ["models.retrieve", () => client.models.retrieve(MODEL_A)],
        ["images.generate", () => client.images.generate({ model: MODEL_A, prompt: "p" })],
        ["images.edit", () => client.images.edit({ model: MODEL_A, image: blob, prompt: "p" })],
        ["embeddings.create", () => client.embeddings.create({ model: MODEL_A, input: "x" })],
        ["rerank.create", () => client.rerank.create({ model: MODEL_A, query: "q", documents: ["a"] })],
        ["audio.speech.create", () => client.audio.speech.create({ model: MODEL_A, input: "x", voice: "fixture-voice" })],
        ["audio.transcriptions.create", () => client.audio.transcriptions.create({ model: MODEL_A, file: blob })],
        ["video.generations.create", () => client.video.generations.create({ model: MODEL_A, prompt: "p" })],
        ["inference.run", () => client.inference.run(MODEL_A, { input: "x" })],
        ["balance.retrieve", () => client.balance.retrieve()],
        ["me.retrieve", () => client.me.retrieve()],
    ];
}

function headerRecord(req: RecordedRequest): Record<string, string> {
    const out: Record<string, string> = {};
    req.headers.forEach((value, key) => {
        out[key] = value;
    });
    return out;
}

describe("which key goes where", () => {
    it("every compute call sends only the compute API key", async () => {
        const { client, mock } = computeSetup(() => computeJson({}));
        for (const call of COMPUTE_CALLS) await call.run(client).catch(() => undefined);
        expect(mock.calls).toHaveLength(COMPUTE_CALLS.length);
        for (const req of mock.calls) {
            expect(req.headers.get("authorization")).toBe(`Bearer ${COMPUTE_KEY}`);
            expect(JSON.stringify(headerRecord(req))).not.toContain(MODEL_KEY);
        }
    });

    it("every model call on a client with both keys sends only the model key, with the same headers as a model-only client", async () => {
        const handler = (): Response => jsonResponse({ text: "x" });
        const both = mockFetch(handler);
        const single = mockFetch(handler);
        const twoKeys = new DevupAI({ apiKey: MODEL_KEY, computeApiKey: COMPUTE_KEY, fetch: both.fetch, maxRetries: 0 });
        const oneKey = new DevupAI({ apiKey: MODEL_KEY, fetch: single.fetch, maxRetries: 0 });
        const a = modelCalls(twoKeys);
        const b = modelCalls(oneKey);
        for (let i = 0; i < a.length; i++) {
            await a[i]![1]().catch(() => undefined);
            await b[i]![1]().catch(() => undefined);
        }
        expect(both.calls).toHaveLength(a.length);
        for (let i = 0; i < both.calls.length; i++) {
            const req = both.calls[i]!;
            expect(req.headers.get("authorization"), a[i]![0]).toBe(`Bearer ${MODEL_KEY}`);
            expect(JSON.stringify(headerRecord(req)), a[i]![0]).not.toContain(COMPUTE_KEY);
            expect(headerRecord(req), a[i]![0]).toEqual(headerRecord(single.calls[i]!));
            expect(new URL(req.url).pathname.startsWith("/v1/compute/"), a[i]![0]).toBe(false);
        }
    });

    it("an Authorization or x-api-key header given by the caller never reaches a compute endpoint", async () => {
        const { client, mock } = computeSetup(() => computeJson({}), {
            headers: { Authorization: "Bearer fixture-other", "X-Api-Key": MODEL_KEY },
        });
        await client.compute.limits.retrieve({ headers: { authorization: "Bearer fixture-call", "x-api-key": MODEL_KEY } });
        const req = mock.last();
        expect(req.headers.get("authorization")).toBe(`Bearer ${COMPUTE_KEY}`);
        expect(req.headers.has("x-api-key")).toBe(false);
    });

    it("an x-api-key header given by the caller is still sent to model endpoints (unchanged)", async () => {
        const mock = mockFetch(() => jsonResponse({ balance_dzd: 1 }));
        const client = new DevupAI({ apiKey: MODEL_KEY, fetch: mock.fetch, headers: { "x-api-key": "fixture-header-value" } });
        await client.balance.retrieve();
        expect(mock.last().headers.get("x-api-key")).toBe("fixture-header-value");
    });
});

describe("local refusals (no request is sent)", () => {
    it("a compute-only client constructs, health.check works, and every model call rejects with MissingAPIKeyError", async () => {
        const mock = mockFetch((req) => (req.url.endsWith("/health") ? jsonResponse({ status: "ok" }) : jsonResponse({})));
        const client = new DevupAI({ computeApiKey: COMPUTE_KEY, fetch: mock.fetch });
        await expect(client.health.check()).resolves.toEqual({ status: "ok" });
        expect(mock.calls).toHaveLength(1);
        expect(mock.last().headers.has("authorization")).toBe(false);
        for (const [name, call] of modelCalls(client)) {
            const err = await call().catch((e: unknown) => e);
            expect(err, name).toBeInstanceOf(MissingAPIKeyError);
            expect(err, name).toBeInstanceOf(AuthenticationError);
            expect(err, name).toBeInstanceOf(DevupAPIError);
            const e = err as MissingAPIKeyError;
            expect(e.name).toBe("MissingAPIKeyError");
            expect(e.status).toBe(0);
            expect(e.code).toBe("missing_api_key");
            expect(e.param).toBe("apiKey");
            expect(e.message).toBe(MISSING_MODEL_MESSAGE);
            expect(e.message).not.toContain(COMPUTE_KEY);
        }
        expect(mock.calls).toHaveLength(1);
        await expect(client.compute.limits.retrieve()).resolves.toEqual({});
        expect(mock.last().headers.get("authorization")).toBe(`Bearer ${COMPUTE_KEY}`);
    });

    it("a stream call on a compute-only client is refused too", async () => {
        const mock = mockFetch(() => jsonResponse({}));
        const client = new DevupAI({ computeApiKey: COMPUTE_KEY, fetch: mock.fetch });
        const err = await client.chat.completions
            .create({ model: MODEL_A, messages: [{ role: "user", content: "Hi" }], stream: true })
            .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(MissingAPIKeyError);
        expect(mock.calls).toHaveLength(0);
    });

    it("every compute call on a model-only client rejects with MissingAPIKeyError (param computeApiKey)", async () => {
        vi.stubEnv("DEVUP_COMPUTE_KEY", "");
        vi.stubEnv("DEVUP_API_KEY", "fixture-model-key-from-env");
        const mock = mockFetch(() => jsonResponse({}));
        const client = new DevupAI({ apiKey: MODEL_KEY, fetch: mock.fetch });
        for (const call of COMPUTE_CALLS) {
            const err = await call.run(client).catch((e: unknown) => e);
            expect(err, call.name).toBeInstanceOf(MissingAPIKeyError);
            const e = err as MissingAPIKeyError;
            expect(e.status).toBe(0);
            expect(e.code).toBe("missing_api_key");
            expect(e.param).toBe("computeApiKey");
            expect(e.message).toBe(MISSING_COMPUTE_MESSAGE);
            expect(e.message).not.toContain(MODEL_KEY);
        }
        expect(mock.calls).toHaveLength(0);
    });

    it("an empty apiKey keeps today's behaviour: model calls are sent with the empty key", async () => {
        const mock = mockFetch(() => errorResponse(401, "invalid_api_key"));
        const client = new DevupAI({ apiKey: "", fetch: mock.fetch, maxRetries: 0 });
        const err = await client.balance.retrieve().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(AuthenticationError);
        expect(err).not.toBeInstanceOf(MissingAPIKeyError);
        expect(mock.calls).toHaveLength(1);
    });
});

describe("the compute key from the environment", () => {
    it("DEVUP_COMPUTE_KEY is used when computeApiKey is left out", async () => {
        vi.stubEnv("DEVUP_COMPUTE_KEY", ENV_KEY);
        const mock = mockFetch(() => computeJson({}));
        const client = new DevupAI({ fetch: mock.fetch });
        await client.compute.regions.list();
        expect(mock.last().headers.get("authorization")).toBe(`Bearer ${ENV_KEY}`);
    });

    it("the option wins over the environment", async () => {
        vi.stubEnv("DEVUP_COMPUTE_KEY", ENV_KEY);
        const { client, mock } = computeSetup(() => computeJson({}));
        await client.compute.regions.list();
        expect(mock.last().headers.get("authorization")).toBe(`Bearer ${COMPUTE_KEY}`);
    });

    it("the environment is read once, when the client is created", async () => {
        vi.stubEnv("DEVUP_COMPUTE_KEY", ENV_KEY);
        const mock = mockFetch(() => computeJson({}));
        const client = new DevupAI({ fetch: mock.fetch });
        vi.stubEnv("DEVUP_COMPUTE_KEY", "fixture-compute-key-changed");
        await client.compute.regions.list();
        expect(mock.last().headers.get("authorization")).toBe(`Bearer ${ENV_KEY}`);
    });

    it("a blank option or a blank environment value counts as no key", async () => {
        vi.stubEnv("DEVUP_COMPUTE_KEY", "   ");
        const mock = mockFetch(() => computeJson({}));
        const fromEnv = new DevupAI({ apiKey: MODEL_KEY, fetch: mock.fetch });
        await expect(fromEnv.compute.regions.list()).rejects.toBeInstanceOf(MissingAPIKeyError);
        vi.stubEnv("DEVUP_COMPUTE_KEY", ENV_KEY);
        const blankOption = new DevupAI({ apiKey: MODEL_KEY, computeApiKey: " ", fetch: mock.fetch });
        await expect(blankOption.compute.regions.list()).rejects.toBeInstanceOf(MissingAPIKeyError);
        expect(mock.calls).toHaveLength(0);
    });

    it("the model key variables are never used for compute, and the compute variable never for model calls", async () => {
        vi.stubEnv("DEVUP_COMPUTE_KEY", ENV_KEY);
        vi.stubEnv("DEVUP_API_KEY", "fixture-model-key-from-env");
        vi.stubEnv("DEVUPAI_API_KEY", "fixture-model-key-from-env");
        const mock = mockFetch(() => jsonResponse({}));
        const client = new DevupAI({ fetch: mock.fetch });
        await expect(client.balance.retrieve()).rejects.toBeInstanceOf(MissingAPIKeyError);
        expect(mock.calls).toHaveLength(0);
        await client.compute.limits.retrieve();
        expect(mock.last().headers.get("authorization")).toBe(`Bearer ${ENV_KEY}`);
    });

    it("a missing process means no environment key, never an error", async () => {
        vi.stubEnv("DEVUP_COMPUTE_KEY", ENV_KEY);
        const saved = globalThis.process;
        let client: DevupAI | undefined;
        let removed = false;
        const mock = mockFetch(() => computeJson({}));
        try {
            // Simulates a runtime without `process` for the constructor only (synchronous, restored at once).
            removed = Reflect.deleteProperty(globalThis, "process");
            client = new DevupAI({ apiKey: MODEL_KEY, fetch: mock.fetch });
        } finally {
            globalThis.process = saved;
        }
        expect(removed).toBe(true);
        await expect(client!.compute.limits.retrieve()).rejects.toBeInstanceOf(MissingAPIKeyError);
        expect(mock.calls).toHaveLength(0);
    });

    it("an environment value that is not allowed in a header refuses compute calls only, without the value", async () => {
        vi.stubEnv("DEVUP_COMPUTE_KEY", "fixture-env-secret\nX-Injected: 1");
        const mock = mockFetch(() => jsonResponse({ balance_dzd: 1 }));
        const client = new DevupAI({ apiKey: MODEL_KEY, fetch: mock.fetch });
        await expect(client.balance.retrieve()).resolves.toEqual({ balance_dzd: 1 });
        const err = await client.compute.limits.retrieve().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(TypeError);
        expect((err as TypeError).message).toBe("DEVUP_COMPUTE_KEY contains characters that are not allowed in an HTTP header.");
        expect(String((err as TypeError).stack)).not.toContain("fixture-env-secret");
        expect(mock.calls).toHaveLength(1);
    });
});

describe("computeApiKey option checks", () => {
    const NUL = String.fromCharCode(0);
    it.each([
        ["LF", "fixture-compute-secret\nX-Fixture: 1"],
        ["CR", "fixture-compute-secret\rX-Fixture: 1"],
        ["NUL", `fixture-compute-secret${NUL}`],
    ])("a computeApiKey with %s makes the constructor throw a TypeError that does not contain the key", (_label, computeApiKey) => {
        let err: unknown;
        try {
            new DevupAI({ apiKey: MODEL_KEY, computeApiKey });
        } catch (e: unknown) {
            err = e;
        }
        expect(err).toBeInstanceOf(TypeError);
        expect((err as TypeError).message).toBe("computeApiKey contains characters that are not allowed in an HTTP header.");
        expect(String((err as TypeError).stack)).not.toContain("fixture-compute-secret");
    });

    it("a computeApiKey that is not a string makes the constructor throw", () => {
        expect(() => new DevupAI({ apiKey: MODEL_KEY, computeApiKey: 7 as unknown as string })).toThrow("computeApiKey must be a string.");
    });
});

describe("structural guard: the key kind and the path must belong together", () => {
    it("a compute key request to a non-compute path, and a model key request to a compute path, are refused before any fetch", async () => {
        const mock = mockFetch(() => jsonResponse({}));
        const client = new APIClient({ apiKey: MODEL_KEY, computeApiKey: COMPUTE_KEY, fetch: mock.fetch });
        const cases = [
            client.json({ method: "GET", path: "/user/balance", auth: "compute" }),
            client.json({ method: "GET", url: "https://api.devupai.com/v1/compute/limits", auth: "compute" }),
            client.json({ method: "GET", path: "/compute/limits", auth: true }),
            client.json({ method: "GET", path: "/compute/limits", auth: false }),
        ];
        for (const promise of cases) {
            const err = await promise.catch((e: unknown) => e);
            expect(err).toBeInstanceOf(TypeError);
            expect((err as TypeError).message).not.toContain(COMPUTE_KEY);
            expect((err as TypeError).message).not.toContain(MODEL_KEY);
        }
        expect(mock.calls).toHaveLength(0);
    });
});

describe("no key in errors, inspect output or debug events", () => {
    it("neither key appears in an error message, stack, inspect(error), JSON.stringify(error) or onDebug events", async () => {
        const events: DebugEvent[] = [];
        const { client } = computeSetup(() => errorResponse(503, "service_unavailable", "Fixture message.", { "retry-after-ms": "0" }), {
            onDebug: (event) => events.push(event),
            maxRetries: 1,
        });
        const errors: unknown[] = [];
        errors.push(await client.compute.limits.retrieve().catch((e: unknown) => e));
        errors.push(await client.compute.instances.create({ type: "cpu", cpu_type: "fixture-cpu-a", vcpu_count: 1 }).catch((e: unknown) => e));
        errors.push(await client.balance.retrieve().catch((e: unknown) => e));
        for (const err of errors) {
            expect(err).toBeInstanceOf(DevupAPIError);
            const text = [(err as Error).message, String((err as Error).stack), inspect(err, { depth: 5 }), JSON.stringify(err)].join("\n");
            expect(text).not.toContain(COMPUTE_KEY);
            expect(text).not.toContain(MODEL_KEY);
        }
        expect(events.length).toBeGreaterThan(0);
        expect(JSON.stringify(events)).not.toContain(COMPUTE_KEY);
        expect(JSON.stringify(events)).not.toContain(MODEL_KEY);
    });

    it("inspect(client) masks the model key and never shows the compute key; apiKey stays readable as a field", () => {
        const client = new DevupAI({ apiKey: MODEL_KEY, computeApiKey: COMPUTE_KEY });
        const text = inspect(client, { depth: 6 });
        expect(text).not.toContain(MODEL_KEY);
        expect(text).not.toContain(COMPUTE_KEY);
        expect(text).toContain("apiKey: '***'");
        const core = new APIClient({ apiKey: MODEL_KEY, computeApiKey: COMPUTE_KEY });
        expect(core.apiKey).toBe(MODEL_KEY);
        expect(inspect(core)).toContain("apiKey: '***'");
        expect(Object.keys(core)).not.toContain("computeApiKey");
        expect(JSON.stringify(core)).not.toContain(COMPUTE_KEY);
        expect(Object.getOwnPropertySymbols(core)).toEqual([]);
        const inspectKey = Symbol.for("nodejs.util.inspect.custom");
        expect(Object.getOwnPropertyDescriptor(APIClient.prototype, inspectKey)?.enumerable).toBe(false);
    });

    it("inspect of a client without apiKey shows it as undefined", () => {
        const client = new APIClient({ computeApiKey: COMPUTE_KEY });
        expect(client.apiKey).toBeUndefined();
        expect(inspect(client)).toContain("apiKey: undefined");
        expect(inspect(client)).not.toContain(COMPUTE_KEY);
    });
});
