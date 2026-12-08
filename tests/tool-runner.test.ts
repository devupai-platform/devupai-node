// Red tests (STOP S0) for chat.completions.runTools() (S-5, sdk-parity #29).
import { describe, expect, it } from "vitest";
import DevupAI from "../src/index";
import { BASE, errorResponse, jsonResponse, mockFetch, MODEL_A, REQ_ID, REQ_ID_2, sequence, TEST_KEY } from "./helpers/mock-fetch";
import * as Devup from "../src/index";

const sdk = Devup as unknown as Record<string, any>;

function toolCallReply(callId: string, name: string, args: string, reqId: string, promptTokens: number, completionTokens: number) {
    return {
        id: `chatcmpl-${reqId}`,
        object: "chat.completion",
        created: 1700000000,
        model: MODEL_A,
        choices: [
            {
                index: 0,
                message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [{ id: callId, type: "function", function: { name, arguments: args } }],
                },
                finish_reason: "tool_calls",
            },
        ],
        usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
        _devup: { cost_dzd: 0.001, balance_dzd: 99.0, request_id: reqId, latency_ms: 80 },
    };
}

function finalReply(content: string, reqId: string, promptTokens: number, completionTokens: number) {
    return {
        id: `chatcmpl-${reqId}`,
        object: "chat.completion",
        created: 1700000000,
        model: MODEL_A,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
        _devup: { cost_dzd: 0.002, balance_dzd: 98.998, request_id: reqId, latency_ms: 95 },
    };
}

describe("chat.completions.runTools (STOP S0 red)", () => {
    it("exports DEFAULT_MAX_TOOL_ITERATIONS and executes a bounded loop aggregating usage and per-step _devup", async () => {
        expect(typeof sdk.DEFAULT_MAX_TOOL_ITERATIONS).toBe("number");
        expect(sdk.DEFAULT_MAX_TOOL_ITERATIONS).toBeGreaterThanOrEqual(1);

        const mock = mockFetch(
            sequence(
                jsonResponse(toolCallReply("call_1", "add", '{"a":2,"b":3}', REQ_ID, 10, 5)),
                jsonResponse(finalReply("The sum is 5.", REQ_ID_2, 20, 6)),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;
        expect(typeof completions.runTools).toBe("function");

        const result = await completions.runTools({
            model: MODEL_A,
            messages: [{ role: "user", content: "What is 2 + 3?" }],
            tools: [
                {
                    type: "function",
                    function: {
                        name: "add",
                        description: "Add two numbers",
                        parameters: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
                        run: ({ a, b }: { a: number; b: number }) => ({ sum: a + b }),
                    },
                },
            ],
        });

        expect(mock.calls).toHaveLength(2);
        expect(result.iterations).toBe(2);
        expect(result.finalContent).toBe("The sum is 5.");
        expect(result.usage).toMatchObject({ prompt_tokens: 30, completion_tokens: 11, total_tokens: 41 });
        expect(result.devups).toHaveLength(2);
        expect(result.devups[0].request_id).toBe(REQ_ID);
        expect(result.devups[1].request_id).toBe(REQ_ID_2);
    });

    it("throws MaxToolIterationsError when maxIterations is reached", async () => {
        const mock = mockFetch(
            sequence(
                jsonResponse(toolCallReply("call_1", "ping", "{}", REQ_ID, 10, 5)),
                jsonResponse(toolCallReply("call_2", "ping", "{}", REQ_ID_2, 15, 5)),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof sdk.MaxToolIterationsError).toBe("function");
        expect(typeof completions.runTools).toBe("function");

        await expect(
            completions.runTools({
                model: MODEL_A,
                messages: [{ role: "user", content: "Loop forever" }],
                maxIterations: 2,
                tools: [{ type: "function", function: { name: "ping", parameters: { type: "object" }, run: () => "pong" } }],
            }),
        ).rejects.toSatisfy((err: any) => {
            return err instanceof sdk.MaxToolIterationsError && err.maxIterations === 2 && err.completions?.length === 2;
        });
        expect(mock.calls).toHaveLength(2);
    });

    it("stops early when the caller AbortSignal is aborted", async () => {
        const controller = new AbortController();
        const mock = mockFetch(
            sequence(
                jsonResponse(toolCallReply("call_1", "work", "{}", REQ_ID, 10, 5)),
                jsonResponse(finalReply("Should never arrive", REQ_ID_2, 20, 6)),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;
        expect(typeof completions.runTools).toBe("function");

        await expect(
            completions.runTools(
                {
                    model: MODEL_A,
                    messages: [{ role: "user", content: "Stop mid-run" }],
                    tools: [
                        {
                            type: "function",
                            function: {
                                name: "work",
                                parameters: { type: "object" },
                                run: () => {
                                    controller.abort(new Error("user cancelled"));
                                    return "done";
                                },
                            },
                        },
                    ],
                },
                { signal: controller.signal },
            ),
        ).rejects.toThrow("user cancelled");
        expect(mock.calls).toHaveLength(1);
    });

    it("passes a throwing tool's error back to the model as a tool result without retrying", async () => {
        let toolInvocations = 0;
        const mock = mockFetch(
            sequence(
                jsonResponse(toolCallReply("call_err", "boom", "{}", REQ_ID, 10, 5)),
                jsonResponse(finalReply("The tool reported an error.", REQ_ID_2, 25, 8)),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;
        expect(typeof completions.runTools).toBe("function");

        const result = await completions.runTools({
            model: MODEL_A,
            messages: [{ role: "user", content: "Call boom" }],
            tools: [
                {
                    type: "function",
                    function: {
                        name: "boom",
                        parameters: { type: "object" },
                        run: () => {
                            toolInvocations += 1;
                            throw new Error("disk full");
                        },
                    },
                },
            ],
        });

        expect(toolInvocations).toBe(1);
        expect(mock.calls).toHaveLength(2);
        const secondReq = mock.calls[1]!.json as { messages: Array<{ role: string; tool_call_id?: string; content: string }> };
        const toolMsg = secondReq.messages.find((m) => m.role === "tool" && m.tool_call_id === "call_err");
        expect(toolMsg?.content).toContain("disk full");
        expect(result.finalContent).toBe("The tool reported an error.");
    });

    it("never resends a billed request outside BILLED_POST_RETRY (502 stops on first attempt)", async () => {
        const mock = mockFetch(sequence(errorResponse(502, "DEVUP_COMPUTE_ERROR", "Temporary error")));
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch, maxRetries: 2 });
        const completions = client.chat.completions as unknown as Record<string, any>;
        expect(typeof completions.runTools).toBe("function");

        await expect(
            completions.runTools({
                model: MODEL_A,
                messages: [{ role: "user", content: "Hi" }],
                tools: [{ type: "function", function: { name: "noop", parameters: { type: "object" }, run: () => "ok" } }],
            }),
        ).rejects.toBeInstanceOf(Devup.InternalServerError);
        expect(mock.calls).toHaveLength(1);
    });

    it("validates maxIterations >= 1 and returns unknown tool errors to the model", async () => {
        const mock = mockFetch(
            sequence(
                jsonResponse(toolCallReply("call_missing", "does_not_exist", "{}", REQ_ID, 10, 5)),
                jsonResponse(finalReply("Handled missing tool.", REQ_ID_2, 20, 5)),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });

        await expect(
            client.chat.completions.runTools({
                model: MODEL_A,
                messages: [{ role: "user", content: "Invalid bound" }],
                maxIterations: 0,
                tools: [{ type: "function", function: { name: "noop", run: () => "ok" } }],
            }),
        ).rejects.toBeInstanceOf(RangeError);
        expect(mock.calls).toHaveLength(0);

        const result = await client.chat.completions.runTools({
            model: MODEL_A,
            messages: [{ role: "user", content: "Missing tool" }],
            tools: [{ type: "function", function: { name: "noop", run: () => "ok" } }],
        });
        expect(mock.calls).toHaveLength(2);
        const secondReq = mock.calls[1]!.json as { messages: Array<{ role: string; tool_call_id?: string; content: string }> };
        const toolMsg = secondReq.messages.find((m) => m.role === "tool" && m.tool_call_id === "call_missing");
        expect(toolMsg?.content).toContain("does_not_exist");
        expect(result.finalContent).toBe("Handled missing tool.");
    });
});
