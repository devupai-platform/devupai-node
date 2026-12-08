// Red tests (STOP S0) for chat.completions.stream() helper (S-4, sdk-parity #6, #9, #26, #28).
import { describe, expect, it } from "vitest";
import * as z from "zod";
import DevupAI, * as Devup from "../src/index";
import { BASE, chunk, dataEvent, DONE, mockFetch, MODEL_A, REQ_ID, sequence, sseResponse, TEST_KEY, USAGE } from "./helpers/mock-fetch";

const sdk = Devup as unknown as Record<string, any>;

describe("chat.completions.stream helper (STOP S0 red)", () => {
    it("sets stream: true and stream_options.include_usage: true, ignores keep-alive comments, emits deltas and exposes final accessors", async () => {
        const devupStreamMeta = {
            cost_dzd: 0.0025,
            balance_dzd: 98.5,
            request_id: REQ_ID,
            latency_ms: 420,
            ttft_ms: 95,
            warnings: ["Minor JSON formatting syntax was corrected before returning the response."],
        };
        const pieces = [
            ": keep-alive\n\n",
            dataEvent(chunk({ choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "Step 1." }, finish_reason: null }] })),
            ": keep-alive\n\n",
            dataEvent(chunk({ choices: [{ index: 0, delta: { content: "Hello" }, finish_reason: null }] })),
            dataEvent(chunk({ choices: [{ index: 0, delta: { content: " world" }, finish_reason: "stop" }] })),
            dataEvent(chunk({ choices: [], usage: USAGE, _devup: devupStreamMeta })),
            DONE,
        ];
        const mock = mockFetch(sequence(() => sseResponse(pieces, { headers: { "x-devup-warnings": "json_repaired" } })));
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof completions.stream).toBe("function");
        const stream = completions.stream({
            model: MODEL_A,
            messages: [{ role: "user", content: "Say hello" }],
        });

        const contentDeltas: string[] = [];
        const reasoningDeltas: string[] = [];
        let chunkCount = 0;
        let ended = false;

        stream.on("content", (delta: string) => contentDeltas.push(delta));
        stream.on("reasoning", (delta: string) => reasoningDeltas.push(delta));
        stream.on("chunk", () => {
            chunkCount += 1;
        });
        stream.on("end", () => {
            ended = true;
        });

        const finalCompletion = await stream.finalChatCompletion();
        const sent = mock.last().json as Record<string, any>;

        expect(sent.stream).toBe(true);
        expect(sent.stream_options).toEqual({ include_usage: true });
        expect(contentDeltas).toEqual(["Hello", " world"]);
        expect(reasoningDeltas).toEqual(["Step 1."]);
        expect(chunkCount).toBe(4);
        expect(ended).toBe(true);
        expect(await stream.finalContent()).toBe("Hello world");
        expect((await stream.finalMessage()).reasoning_content).toBe("Step 1.");
        expect(await stream.finalUsage()).toEqual(USAGE);
        expect(await stream.finalDevup()).toEqual(devupStreamMeta);
        expect(finalCompletion._devup).toEqual(devupStreamMeta);
    });

    it("accumulates tool_calls arguments across chunks and emits toolCall", async () => {
        const pieces = [
            dataEvent(
                chunk({
                    choices: [
                        {
                            index: 0,
                            delta: {
                                role: "assistant",
                                tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "get_weather", arguments: '{"city":' } }],
                            },
                            finish_reason: null,
                        },
                    ],
                }),
            ),
            dataEvent(
                chunk({
                    choices: [
                        {
                            index: 0,
                            delta: {
                                tool_calls: [{ index: 0, function: { arguments: '"Algiers"}' } }],
                            },
                            finish_reason: "tool_calls",
                        },
                    ],
                }),
            ),
            dataEvent(chunk({ choices: [], usage: USAGE })),
            DONE,
        ];
        const mock = mockFetch(sequence(() => sseResponse(pieces)));
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof completions.stream).toBe("function");
        const stream = completions.stream({ model: MODEL_A, messages: [{ role: "user", content: "Weather?" }] });

        const toolCalls: any[] = [];
        stream.on("toolCall", (tc: any) => toolCalls.push(tc));

        const msg = await stream.finalMessage();
        expect(toolCalls).toHaveLength(1);
        expect(toolCalls[0]).toMatchObject({
            id: "call_1",
            type: "function",
            function: { name: "get_weather", arguments: '{"city":"Algiers"}' },
        });
        expect(msg.tool_calls).toHaveLength(1);
        expect(msg.tool_calls[0].function.arguments).toBe('{"city":"Algiers"}');
    });

    it("surfaces an in-band stream error after HTTP 200 as a typed DevupAPIError with code and requestId", async () => {
        const pieces = [
            ": keep-alive\n\n",
            dataEvent({
                error: {
                    message: "The model returned an empty response. The request was not billed.",
                    type: "devup_error",
                    code: "DEVUP_COMPUTE_ERROR",
                },
            }),
            DONE,
        ];
        const mock = mockFetch(sequence(() => sseResponse(pieces)));
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof completions.stream).toBe("function");
        const stream = completions.stream({ model: MODEL_A, messages: [{ role: "user", content: "Think" }] });

        const seenErrors: unknown[] = [];
        stream.on("error", (err: unknown) => seenErrors.push(err));

        await expect(stream.finalChatCompletion()).rejects.toSatisfy((err: any) => {
            return err instanceof Devup.DevupAPIError && err.code === "DEVUP_COMPUTE_ERROR" && err.requestId === REQ_ID;
        });
        expect(seenErrors).toHaveLength(1);
        expect(seenErrors[0]).toBeInstanceOf(Devup.DevupAPIError);
    });

    it("aborts an open stream cleanly via abort()", async () => {
        let cancelled = false;
        const pieces = [
            dataEvent(chunk({ choices: [{ index: 0, delta: { content: "Part 1" }, finish_reason: null }] })),
        ];
        const mock = mockFetch(
            sequence(
                () =>
                    sseResponse(pieces, {
                        keepOpen: true,
                        onCancel: () => {
                            cancelled = true;
                        },
                    }),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof completions.stream).toBe("function");
        const stream = completions.stream({ model: MODEL_A, messages: [{ role: "user", content: "Long" }] });

        for await (const _chunk of stream) {
            stream.abort();
            break;
        }
        expect(cancelled).toBe(true);
    });

    it("parses final message when given a Zod v4 response_format", async () => {
        const Schema = z.object({ city: z.string() });
        const pieces = [
            dataEvent(chunk({ choices: [{ index: 0, delta: { role: "assistant", content: '{"city":' }, finish_reason: null }] })),
            dataEvent(chunk({ choices: [{ index: 0, delta: { content: '"Oran"}' }, finish_reason: "stop" }] })),
            dataEvent(chunk({ choices: [], usage: USAGE })),
            DONE,
        ];
        const mock = mockFetch(sequence(() => sseResponse(pieces)));
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof completions.stream).toBe("function");
        expect(typeof sdk.zodResponseFormat).toBe("function");

        const stream = completions.stream({
            model: MODEL_A,
            messages: [{ role: "user", content: "Pick a city" }],
            response_format: sdk.zodResponseFormat(Schema, "city_schema"),
        });

        const final = await stream.finalChatCompletion();
        expect(final.choices[0].message.parsed).toEqual({ city: "Oran" });
    });

    it("surfaces an in-band stream error during for-await iteration and rejects schema length/refusal accurately", async () => {
        const Schema = z.object({ city: z.string() });
        const errPieces = [
            ": keep-alive\n\n",
            dataEvent({ error: { message: "Stream failed.", type: "devup_error", code: "DEVUP_COMPUTE_ERROR" } }),
            DONE,
        ];
        const lengthPieces = [
            dataEvent(chunk({ choices: [{ index: 0, delta: { role: "assistant", content: '{"city":"Or' }, finish_reason: "length" }] })),
            dataEvent(chunk({ choices: [], usage: USAGE })),
            DONE,
        ];
        const refusalPieces = [
            dataEvent(chunk({ choices: [{ index: 0, delta: { role: "assistant", refusal: "Cannot answer." }, finish_reason: "stop" }] })),
            dataEvent(chunk({ choices: [], usage: USAGE })),
            DONE,
        ];
        const mock = mockFetch(
            sequence(
                () => sseResponse(errPieces),
                () => sseResponse(lengthPieces),
                () => sseResponse(refusalPieces),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });

        const errStream = client.chat.completions.stream({ model: MODEL_A, messages: [{ role: "user", content: "Err" }] });
        const iterate = async () => {
            for await (const _c of errStream) {
                // drain
            }
        };
        await expect(iterate()).rejects.toSatisfy(
            (err: any) => err instanceof Devup.DevupAPIError && err.code === "DEVUP_COMPUTE_ERROR" && err.requestId === REQ_ID,
        );

        const lenStream = client.chat.completions.stream({
            model: MODEL_A,
            messages: [{ role: "user", content: "Trunc" }],
            response_format: Devup.zodResponseFormat(Schema, "city_len"),
        });
        await expect(lenStream.finalChatCompletion()).rejects.toBeInstanceOf(Devup.LengthFinishReasonError);

        const refStream = client.chat.completions.stream({
            model: MODEL_A,
            messages: [{ role: "user", content: "Refuse" }],
            response_format: Devup.zodResponseFormat(Schema, "city_ref"),
        });
        const refFinal = await refStream.finalChatCompletion();
        expect(refFinal.choices[0]?.message?.refusal).toBe("Cannot answer.");
        expect(refFinal.choices[0]?.message?.parsed).toBeNull();
    });
});
