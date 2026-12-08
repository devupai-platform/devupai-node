// Red tests (STOP S0) for chat.completions.parse() (S-1, S-3, sdk-parity #9, #27).
import { describe, expect, it } from "vitest";
import * as z from "zod";
import DevupAI, * as Devup from "../src/index";
import { BASE, errorResponse, jsonResponse, mockFetch, MODEL_A, REQ_ID, sequence, TEST_KEY } from "./helpers/mock-fetch";

const sdk = Devup as unknown as Record<string, any>;

function completionPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: "chatcmpl-00000000-0000-4000-8000-000000000001",
        object: "chat.completion",
        created: 1700000000,
        model: MODEL_A,
        choices: [
            {
                index: 0,
                message: { role: "assistant", content: JSON.stringify({ answer: "Algiers", confidence: 0.98 }) },
                finish_reason: "stop",
            },
        ],
        usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
        _devup: { cost_dzd: 0.001, balance_dzd: 99.99, request_id: REQ_ID, latency_ms: 120 },
        ...overrides,
    };
}

describe("chat.completions.parse (STOP S0 red)", () => {
    it("parses and validates a Zod v4 schema via zodResponseFormat", async () => {
        const AnswerSchema = z.object({ answer: z.string(), confidence: z.number() });
        const mock = mockFetch(sequence(jsonResponse(completionPayload())));
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof sdk.zodResponseFormat).toBe("function");
        expect(typeof completions.parse).toBe("function");

        const result = await completions.parse({
            model: MODEL_A,
            messages: [{ role: "user", content: "Capital of Algeria?" }],
            response_format: sdk.zodResponseFormat(AnswerSchema, "capital_answer"),
        });

        expect(mock.calls).toHaveLength(1);
        const sent = mock.last().json as Record<string, any>;
        expect(sent.response_format.type).toBe("json_schema");
        expect(sent.response_format.json_schema.name).toBe("capital_answer");
        expect(sent.response_format.json_schema.strict).toBe(true);
        expect(sent.response_format.json_schema.schema.type).toBe("object");
        expect(result.choices[0].message.parsed).toEqual({ answer: "Algiers", confidence: 0.98 });
    });

    it("accepts a Standard Schema v1 object paired with an explicit JSON Schema", async () => {
        const stdSchema = {
            "~standard": {
                version: 1 as const,
                vendor: "custom",
                validate(value: unknown) {
                    if (typeof value === "object" && value !== null && "answer" in value) {
                        return { value: value as { answer: string; confidence: number } };
                    }
                    return { issues: [{ message: "missing answer" }] };
                },
            },
        };
        const jsonSchema = {
            type: "object",
            properties: { answer: { type: "string" }, confidence: { type: "number" } },
            required: ["answer", "confidence"],
            additionalProperties: false,
        };
        const mock = mockFetch(sequence(jsonResponse(completionPayload())));
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof sdk.standardSchemaResponseFormat).toBe("function");
        const result = await completions.parse({
            model: MODEL_A,
            messages: [{ role: "user", content: "Capital of Algeria?" }],
            response_format: sdk.standardSchemaResponseFormat(stdSchema, jsonSchema, "std_answer"),
        });
        expect(result.choices[0].message.parsed).toEqual({ answer: "Algiers", confidence: 0.98 });
    });

    it("accepts a plain JSON Schema with an optional validator function", async () => {
        const jsonSchema = {
            type: "object",
            properties: { answer: { type: "string" } },
            required: ["answer"],
            additionalProperties: false,
        };
        const mock = mockFetch(sequence(jsonResponse(completionPayload())));
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof sdk.jsonSchemaResponseFormat).toBe("function");
        const result = await completions.parse({
            model: MODEL_A,
            messages: [{ role: "user", content: "Capital of Algeria?" }],
            response_format: sdk.jsonSchemaResponseFormat(jsonSchema, "plain_answer", {
                validate: (raw: unknown) => {
                    const obj = raw as { answer: string };
                    return { answer: obj.answer.toUpperCase() };
                },
            }),
        });
        expect(result.choices[0].message.parsed).toEqual({ answer: "ALGIERS" });
    });

    it("rejects a Zod v3-shaped schema cleanly without a runtime dependency", async () => {
        const fakeZodV3 = { _def: { typeName: "ZodObject" }, safeParse: () => ({ success: true, data: {} }) };
        expect(typeof sdk.zodResponseFormat).toBe("function");
        expect(() => sdk.zodResponseFormat(fakeZodV3, "v3_schema")).toThrow(TypeError);
    });

    it("returns parsed: null when the model responds with message.refusal", async () => {
        const AnswerSchema = z.object({ answer: z.string() });
        const mock = mockFetch(
            sequence(
                jsonResponse(
                    completionPayload({
                        choices: [
                            {
                                index: 0,
                                message: { role: "assistant", content: null, refusal: "I cannot comply with that request." },
                                finish_reason: "stop",
                            },
                        ],
                    }),
                ),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof completions.parse).toBe("function");
        const result = await completions.parse({
            model: MODEL_A,
            messages: [{ role: "user", content: "Blocked request" }],
            response_format: sdk.zodResponseFormat(AnswerSchema, "answer"),
        });
        expect(result.choices[0].message.refusal).toBe("I cannot comply with that request.");
        expect(result.choices[0].message.parsed).toBeNull();
    });

    it("throws LengthFinishReasonError with raw completion on finish_reason: length and never retries", async () => {
        const AnswerSchema = z.object({ answer: z.string() });
        const raw = completionPayload({
            choices: [
                {
                    index: 0,
                    message: { role: "assistant", content: '{"answer":"Alg' },
                    finish_reason: "length",
                },
            ],
        });
        const mock = mockFetch(sequence(jsonResponse(raw, { headers: { "x-devup-warnings": "structured_output_not_matched" } })));
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof sdk.LengthFinishReasonError).toBe("function");
        expect(typeof completions.parse).toBe("function");

        await expect(
            completions.parse({
                model: MODEL_A,
                messages: [{ role: "user", content: "Truncated" }],
                response_format: sdk.zodResponseFormat(AnswerSchema, "answer"),
            }),
        ).rejects.toSatisfy((err: any) => {
            return err instanceof sdk.LengthFinishReasonError && err.completion?.id === raw.id && err.requestId === REQ_ID;
        });
        expect(mock.calls).toHaveLength(1);
    });

    it("throws StructuredOutputParseError with rawContent, requestId and notices on local validation failure and never retries", async () => {
        const AnswerSchema = z.object({ answer: z.string(), confidence: z.number() });
        const badContent = JSON.stringify({ answer: "Algiers", confidence: "not-a-number" });
        const mock = mockFetch(
            sequence(
                jsonResponse(
                    completionPayload({
                        choices: [{ index: 0, message: { role: "assistant", content: badContent }, finish_reason: "stop" }],
                        _devup: {
                            cost_dzd: 0.001,
                            balance_dzd: 99.99,
                            request_id: REQ_ID,
                            warnings: ["The requested schema uses constructs or exceeds size bounds that are not checked automatically; the response is returned as produced."],
                        },
                    }),
                    { headers: { "x-devup-warnings": "schema_validation_skipped" } },
                ),
            ),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof sdk.StructuredOutputParseError).toBe("function");
        expect(typeof completions.parse).toBe("function");

        await expect(
            completions.parse({
                model: MODEL_A,
                messages: [{ role: "user", content: "Bad shape" }],
                response_format: sdk.zodResponseFormat(AnswerSchema, "answer"),
            }),
        ).rejects.toSatisfy((err: any) => {
            return (
                err instanceof sdk.StructuredOutputParseError &&
                err.rawContent === badContent &&
                err.requestId === REQ_ID &&
                Array.isArray(err.warnings) &&
                err.warnings.includes("schema_validation_skipped") &&
                Array.isArray(err.notices) &&
                err.notices.length === 1
            );
        });
        expect(mock.calls).toHaveLength(1);
    });

    it("keeps a server HTTP 400 structured_output_mismatch as a normal BadRequestError (DevupAPIError)", async () => {
        const AnswerSchema = z.object({ answer: z.string() });
        const mock = mockFetch(
            sequence(errorResponse(400, "structured_output_mismatch", "Model output did not match the requested schema.")),
        );
        const client = new DevupAI({ apiKey: TEST_KEY, baseURL: BASE, fetch: mock.fetch });
        const completions = client.chat.completions as unknown as Record<string, any>;

        expect(typeof completions.parse).toBe("function");
        await expect(
            completions.parse({
                model: MODEL_A,
                messages: [{ role: "user", content: "Strict fail" }],
                response_format: sdk.zodResponseFormat(AnswerSchema, "answer"),
            }),
        ).rejects.toSatisfy((err: any) => {
            return err instanceof Devup.BadRequestError && err instanceof Devup.DevupAPIError && err.code === "structured_output_mismatch" && err.status === 400;
        });
        expect(mock.calls).toHaveLength(1);
    });
});
