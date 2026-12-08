// Red tests (STOP S0) for POST /v1/chat/completions/count_tokens (S-6, sdk-parity #2, #23).
import { describe, expect, it } from "vitest";
import DevupAI, { DevupAPIError } from "../src/index";
import { BASE, jsonResponse, mockFetch, MODEL_A, REQ_ID, sequence, TEST_KEY, errorResponse } from "./helpers/mock-fetch";

const TOKEN_COUNT_BODY = {
    object: "chat.completion.token_count",
    model: MODEL_A,
    input_tokens: 42,
    input_tokens_estimated: true,
    media_not_tokenized: ["image"],
    estimate: {
        input_cost_dzd: 0.0012,
        max_cost_dzd: 0.0456,
        max_output_tokens: 256,
    },
    notices: [{ code: "developer_role_mapped", message: 'Messages with role "developer" were sent with role "system" for this model.' }],
};

describe("chat.completions.countTokens (STOP S0 red)", () => {
    it("sends POST /v1/chat/completions/count_tokens and returns typed token count response", async () => {
        const mock = mockFetch(
            sequence(
                jsonResponse(TOKEN_COUNT_BODY, {
                    headers: {
                        "x-ratelimit-limit": "60",
                        "x-ratelimit-remaining": "59",
                        "x-ratelimit-reset": "1733600060000",
                        "x-devup-warnings": "developer_role_mapped",
                    },
                }),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, (...args: unknown[]) => unknown>;

        expect(typeof completions.countTokens).toBe("function");
        const promise = completions.countTokens({
            model: MODEL_A,
            messages: [{ role: "user", content: "Count these tokens." }],
            max_tokens: 256,
        }) as { withResponse(): Promise<{ data: typeof TOKEN_COUNT_BODY; requestId: string | null; warnings: string[]; rateLimit: Record<string, number | null> | null }> };

        const wrapped = await promise.withResponse();
        expect(mock.calls).toHaveLength(1);
        expect(mock.last().method).toBe("POST");
        expect(mock.last().url).toBe(`${BASE}/chat/completions/count_tokens`);
        expect(mock.last().headers.get("authorization")).toBe(`Bearer ${TEST_KEY}`);
        expect(wrapped.data).toEqual(TOKEN_COUNT_BODY);
        expect(wrapped.requestId).toBe(REQ_ID);
        expect(wrapped.warnings).toEqual(["developer_role_mapped"]);
        expect(wrapped.rateLimit).toEqual({
            limit: 60,
            remaining: 59,
            reset: 1733600060000,
            limitTokens: null,
            remainingTokens: null,
            resetTokens: null,
        });
    });

    it("uses non-billed DEFAULT_RETRY policy (retries 408, 502, 504 and mid-flight transport errors)", async () => {
        for (const status of [408, 502, 504]) {
            const mock = mockFetch(
                sequence(
                    errorResponse(status, "service_unavailable", "Temporary error", { "retry-after-ms": "0" }),
                    jsonResponse(TOKEN_COUNT_BODY),
                ),
            );
            const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch, maxRetries: 1 });
            const completions = client.chat.completions as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;

            expect(typeof completions.countTokens).toBe("function");
            const data = await completions.countTokens({
                model: MODEL_A,
                messages: [{ role: "user", content: "Hello" }],
            });
            expect(data).toEqual(TOKEN_COUNT_BODY);
            expect(mock.calls).toHaveLength(2);
        }

        // Mid-flight transport error (not just connection-refused) is retried under DEFAULT_RETRY.
        const resetErr = new TypeError("fetch failed", {
            cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
        });
        const mockNet = mockFetch(sequence(resetErr, jsonResponse(TOKEN_COUNT_BODY)));
        const clientNet = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mockNet.fetch, maxRetries: 1 });
        const dataNet = await clientNet.chat.completions.countTokens({
            model: MODEL_A,
            messages: [{ role: "user", content: "Hello" }],
        });
        expect(dataNet).toEqual(TOKEN_COUNT_BODY);
        expect(mockNet.calls).toHaveLength(2);
    });

    it("honors x-should-retry: false veto even on non-billed countTokens", async () => {
        const mock = mockFetch(
            sequence(
                errorResponse(503, "service_unavailable", "Do not repeat", { "x-should-retry": "false", "retry-after-ms": "0" }),
                jsonResponse(TOKEN_COUNT_BODY),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch, maxRetries: 2 });
        const completions = client.chat.completions as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;

        expect(typeof completions.countTokens).toBe("function");
        await expect(
            completions.countTokens({
                model: MODEL_A,
                messages: [{ role: "user", content: "Hello" }],
            }),
        ).rejects.toBeInstanceOf(DevupAPIError);
        expect(mock.calls).toHaveLength(1);
    });
});
