// Regression & red tests (STOP S0) ensuring billed POST retry policy and x-should-retry veto stay unchanged (S-0 §0, sdk-parity #19, #30).
import { describe, expect, it } from "vitest";
import DevupAI, { DevupAPIError, InternalServerError } from "../src/index";
import { BASE, errorResponse, jsonResponse, mockFetch, MODEL_A, sequence, TEST_KEY } from "./helpers/mock-fetch";

const OK_CHAT = {
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1700000000,
    model: MODEL_A,
    choices: [{ index: 0, message: { role: "assistant", content: '{"ok":true}' }, finish_reason: "stop" }],
};

describe("billed POST retry policy unchanged (STOP S0)", () => {
    it("chat.completions.create retries only 429 and 503, never 408/500/502/504, and honors x-should-retry: false", async () => {
        for (const status of [408, 500, 502, 504]) {
            const mock = mockFetch(sequence(errorResponse(status, "DEVUP_COMPUTE_ERROR", "err", { "retry-after-ms": "0" }), jsonResponse(OK_CHAT)));
            const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch, maxRetries: 2 });
            await expect(client.chat.completions.create({ model: MODEL_A, messages: [{ role: "user", content: "hi" }] })).rejects.toBeInstanceOf(DevupAPIError);
            expect(mock.calls, `status ${status} must not retry`).toHaveLength(1);
        }

        for (const status of [429, 503]) {
            const mock = mockFetch(sequence(errorResponse(status, "service_unavailable", "busy", { "retry-after-ms": "0" }), jsonResponse(OK_CHAT)));
            const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch, maxRetries: 1 });
            await client.chat.completions.create({ model: MODEL_A, messages: [{ role: "user", content: "hi" }] });
            expect(mock.calls, `status ${status} should retry`).toHaveLength(2);
        }

        for (const status of [429, 503]) {
            const mock = mockFetch(
                sequence(errorResponse(status, "service_unavailable", "stop", { "x-should-retry": "false", "retry-after-ms": "0" }), jsonResponse(OK_CHAT)),
            );
            const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch, maxRetries: 2 });
            await expect(client.chat.completions.create({ model: MODEL_A, messages: [{ role: "user", content: "hi" }] })).rejects.toBeInstanceOf(DevupAPIError);
            expect(mock.calls, `x-should-retry: false must veto status ${status}`).toHaveLength(1);
        }
    });

    it("chat.completions.parse inherits billed POST retry (no 502 retry, x-should-retry: false veto)", async () => {
        const mock502 = mockFetch(sequence(errorResponse(502, "DEVUP_COMPUTE_ERROR", "err"), jsonResponse(OK_CHAT)));
        const client502 = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock502.fetch, maxRetries: 2 });
        const completions502 = client502.chat.completions as unknown as Record<string, any>;

        expect(typeof completions502.parse).toBe("function");
        await expect(
            completions502.parse({
                model: MODEL_A,
                messages: [{ role: "user", content: "hi" }],
                response_format: { type: "json_schema", json_schema: { name: "ok", schema: { type: "object" } } },
            }),
        ).rejects.toBeInstanceOf(InternalServerError);
        expect(mock502.calls).toHaveLength(1);

        const mockVeto = mockFetch(
            sequence(
                errorResponse(503, "service_unavailable", "stop", { "x-should-retry": "false", "retry-after-ms": "0" }),
                jsonResponse(OK_CHAT),
            ),
        );
        const clientVeto = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mockVeto.fetch, maxRetries: 2 });
        await expect(
            clientVeto.chat.completions.parse({
                model: MODEL_A,
                messages: [{ role: "user", content: "hi" }],
                response_format: { type: "json_schema", json_schema: { name: "ok", schema: { type: "object" } } },
            }),
        ).rejects.toBeInstanceOf(DevupAPIError);
        expect(mockVeto.calls).toHaveLength(1);
    });
});
