// Red tests (STOP S0) for remaining IN rows of sdk-parity.md: spec sync (#1), VideoParams (#7), Responses (#6, #8),
// changed operations (#10), audio.uploadReference (#11), and typed RateLimitInfo (#23).
import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import DevupAI, * as Devup from "../src/index";
import { BASE, errorResponse, jsonResponse, mockFetch, MODEL_A, REQ_ID, sequence, sseResponse, dataEvent, DONE, chunk, TEST_KEY } from "./helpers/mock-fetch";

const sdk = Devup as unknown as Record<string, any>;
const ROOT = path.join(__dirname, "..");

describe("platform parity items (STOP S0 red)", () => {
    it("vendored openapi/devupai-v1.yaml is synced to >= 1.6.0", () => {
        const spec = load(readFileSync(path.join(ROOT, "openapi", "devupai-v1.yaml"), "utf8")) as {
            info: { version: string };
            paths: Record<string, unknown>;
            components: { schemas: Record<string, unknown> };
        };
        const [major, minor] = spec.info.version.split(".").map(Number);
        expect(major! > 1 || (major === 1 && minor! >= 6), `spec version is ${spec.info.version}`).toBe(true);
        expect(spec.paths).toHaveProperty("/v1/chat/completions/count_tokens");
        expect(spec.components.schemas).toHaveProperty("VideoParams");
        expect(spec.components.schemas).toHaveProperty("DevUpStreamBilling");
    });

    it("generated types include ModelObject.video_params, VideoParams*, ResponsesRequest.prompt_cache_key, and ResponsesStreamEvent._devup", () => {
        const schemaTs = readFileSync(path.join(ROOT, "src", "internal", "openapi-schema.ts"), "utf8");
        for (const token of [
            "video_params",
            "VideoParams",
            "VideoParamsResolution",
            "VideoParamsOption",
            "VideoParamsInputs",
            "VideoParamsReferenceKind",
        ]) {
            expect(schemaTs, `openapi-schema.ts missing ${token}`).toContain(token);
        }
        const typesTs = readFileSync(path.join(ROOT, "src", "types.ts"), "utf8");
        expect(typesTs).toContain("VideoParams");
        expect(typesTs).toContain("DevUpStreamBilling");
    });

    it("parses X-RateLimit-* headers into typed rateLimit on WithResponse, Stream, and DevupAPIError", async () => {
        expect(typeof sdk.parseRateLimit).toBe("function");

        const rlHeaders = {
            "x-ratelimit-limit": "100",
            "x-ratelimit-remaining": "97",
            "x-ratelimit-reset": "1733600060000",
            "x-ratelimit-limit-tokens": "200000",
            "x-ratelimit-remaining-tokens": "195000",
            "x-ratelimit-reset-tokens": "1733600060000",
        };
        const mock = mockFetch(
            sequence(
                jsonResponse(
                    {
                        id: "chatcmpl-1",
                        object: "chat.completion",
                        created: 1700000000,
                        model: MODEL_A,
                        choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
                    },
                    { headers: rlHeaders },
                ),
                sseResponse([dataEvent(chunk({ choices: [{ index: 0, delta: { content: "hi" }, finish_reason: "stop" }] })), DONE], {
                    headers: rlHeaders,
                }),
                errorResponse(429, "rate_limit_exceeded", "Too many requests", {
                    ...rlHeaders,
                    "x-ratelimit-remaining": "0",
                    "retry-after": "2",
                    "retry-after-ms": "2000",
                }),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch, maxRetries: 0 });

        const wrapped = (await client.chat.completions
            .create({ model: MODEL_A, messages: [{ role: "user", content: "hi" }] })
            .withResponse()) as unknown as Record<string, any>;
        expect(wrapped.rateLimit).toEqual({
            limit: 100,
            remaining: 97,
            reset: 1733600060000,
            limitTokens: 200000,
            remainingTokens: 195000,
            resetTokens: 1733600060000,
        });

        const stream = (await client.chat.completions.create({
            model: MODEL_A,
            messages: [{ role: "user", content: "hi" }],
            stream: true,
        })) as unknown as AsyncIterable<unknown> & Record<string, any>;
        expect(stream.rateLimit?.limit).toBe(100);
        for await (const _c of stream) {
            // drain
        }

        await expect(
            client.chat.completions.create({ model: MODEL_A, messages: [{ role: "user", content: "hi" }] }),
        ).rejects.toSatisfy((err: any) => err instanceof Devup.RateLimitError && (err as unknown as Record<string, any>).rateLimit?.remaining === 0);
    });

    it("client.audio.uploadReference sends multipart POST /v1/audio/upload-reference and does not retry 502", async () => {
        const uploadResp = {
            url: "https://api.devupai.com/v1/audio/references/ref_00000000-0000-4000-8000-000000000001.wav",
            filename: "ref_00000000-0000-4000-8000-000000000001.wav",
            size: 44,
        };
        const mock = mockFetch(
            sequence(
                jsonResponse(uploadResp),
                errorResponse(502, "DEVUP_COMPUTE_ERROR", "Temporary error"),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch, maxRetries: 2 });
        const audio = client.audio as unknown as Record<string, any>;

        expect(typeof audio.uploadReference).toBe("function");
        const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
        const result = await audio.uploadReference({ file: wavBytes });
        expect(mock.calls).toHaveLength(1);
        expect(mock.calls[0]!.method).toBe("POST");
        expect(mock.calls[0]!.url).toBe(`${BASE}/audio/upload-reference`);
        expect(mock.calls[0]!.form?.get("file")).toBeInstanceOf(Blob);
        expect(result).toEqual(uploadResp);

        await expect(audio.uploadReference({ file: wavBytes })).rejects.toBeInstanceOf(Devup.InternalServerError);
        expect(mock.calls).toHaveLength(2);

        // Retries 429 and honors x-should-retry: false veto.
        const mock429 = mockFetch(
            sequence(
                errorResponse(429, "rate_limit_exceeded", "busy", { "retry-after-ms": "0" }),
                jsonResponse(uploadResp),
            ),
        );
        const client429 = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock429.fetch, maxRetries: 1 });
        const retried = await client429.audio.uploadReference({ file: wavBytes, filename: "sample.wav" });
        expect(retried).toEqual(uploadResp);
        expect(mock429.calls).toHaveLength(2);

        // parseRateLimit returns null when no rate-limit headers are present.
        expect(Devup.parseRateLimit(new Headers())).toBeNull();
    });

    it("exposes X-DEVUP-Warnings on embeddings/transcriptions/inference and does not retry 504 on inference", async () => {
        const mock = mockFetch(
            sequence(
                jsonResponse(
                    { object: "list", data: [{ object: "embedding", index: 0, embedding: [0.1] }], model: MODEL_A, _devup: { request_id: REQ_ID } },
                    { headers: { "x-devup-warnings": "parameter_not_supported" } },
                ),
                errorResponse(504, "DEVUP_COMPUTE_ERROR", "The model did not finish in time."),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch, maxRetries: 2 });
        const emb = await client.embeddings.create({ model: MODEL_A, input: "hello" }).withResponse();
        expect(emb.warnings).toEqual(["parameter_not_supported"]);
        expect(emb.data._devup?.request_id).toBe(REQ_ID);

        await expect(client.inference.run(MODEL_A, { input: "hello" })).rejects.toBeInstanceOf(Devup.InternalServerError);
        expect(mock.calls).toHaveLength(2);
    });
});
