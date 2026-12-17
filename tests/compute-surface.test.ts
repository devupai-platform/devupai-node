// The 4.5.0 surface is additive: the client.compute tree and the new exports exist, and every export of 4.4.1 is
// still exported.
import { describe, expect, expectTypeOf, it } from "vitest";
import * as sdk from "../src/index";
import DevupAI, { type ClientOptions, type ComputeCreateRequestOptions, type RequestOptions } from "../src/index";

/** The runtime exports of 4.4.1. */
const EXPORTS_4_4_1 = [
    "default", "DevupAI", "NOTICE_CODES", "ERROR_CODES", "DevupAPIError", "BadRequestError", "AuthenticationError",
    "PaymentRequiredError", "PermissionDeniedError", "NotFoundError", "ConflictError", "PayloadTooLargeError",
    "UnsupportedMediaTypeError", "UnprocessableEntityError", "RateLimitError", "InternalServerError", "APIConnectionError",
    "APITimeoutError", "LengthFinishReasonError", "StructuredOutputParseError", "MaxToolIterationsError", "parseRateLimit",
    "APIPromise", "Stream", "VERSION", "zodResponseFormat", "standardSchemaResponseFormat", "jsonSchemaResponseFormat",
    "ChatCompletionStream", "DEFAULT_MAX_TOOL_ITERATIONS", "verifyWebhookSignature", "constructWebhookEvent", "Webhooks",
    "DevupWebhookVerificationError",
];

const TREE: Record<string, string[]> = {
    gpuTypes: ["list"],
    cpuTypes: ["list"],
    regions: ["list"],
    templates: ["list"],
    quotes: ["create"],
    limits: ["retrieve"],
    usage: ["retrieve"],
    instances: ["create", "list", "retrieve", "stop", "start", "delete"],
    volumes: ["create", "list", "retrieve", "delete"],
};

describe("4.5.0 public surface", () => {
    it("every 4.4.1 runtime export is still exported", () => {
        const exported = Object.keys(sdk);
        expect(EXPORTS_4_4_1.filter((name) => !exported.includes(name))).toEqual([]);
    });

    it("adds MissingAPIKeyError and ComputeCreatePromise", () => {
        expect(typeof sdk.MissingAPIKeyError).toBe("function");
        expect(new sdk.MissingAPIKeyError(0, "x")).toBeInstanceOf(sdk.AuthenticationError);
        expect(typeof sdk.ComputeCreatePromise).toBe("function");
        expect(sdk.ComputeCreatePromise.prototype).toBeInstanceOf(sdk.APIPromise);
    });

    it("client.compute has every resource and method", () => {
        const client = new DevupAI({ computeApiKey: "fixture-compute-key" });
        for (const [resource, methods] of Object.entries(TREE)) {
            const target = (client.compute as unknown as Record<string, Record<string, unknown>>)[resource];
            expect(target, resource).toBeDefined();
            for (const method of methods) expect(typeof target![method], `${resource}.${method}`).toBe("function");
        }
        expect(typeof client.compute.instances.credentials.retrieve).toBe("function");
        expect(typeof client.compute.instances.charges.list).toBe("function");
        expect(typeof client.compute.instances.load.retrieve).toBe("function");
    });

    it("the existing resources are unchanged", () => {
        const client = new DevupAI({ apiKey: "fixture-model-key" });
        for (const name of ["chat", "responses", "models", "images", "embeddings", "rerank", "audio", "video", "inference", "balance", "me", "health", "webhooks"]) {
            expect((client as unknown as Record<string, unknown>)[name], name).toBeDefined();
        }
    });

    it("types: apiKey is optional, computeApiKey exists, create options take idempotencyKey", () => {
        expectTypeOf<ClientOptions["apiKey"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<ClientOptions["computeApiKey"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<ComputeCreateRequestOptions>().toMatchTypeOf<RequestOptions>();
        expectTypeOf<ComputeCreateRequestOptions["idempotencyKey"]>().toEqualTypeOf<string | undefined>();
        expectTypeOf<{ apiKey: string }>().toMatchTypeOf<ClientOptions>();
    });
});

// 4.6.0 is additive too: no export and no method is removed; the new compute fields are optional in what the caller
// sends and present in what the API returns.
describe("4.6.0 public surface", () => {
    it("the 4.5.0 compute exports and the client.compute tree are unchanged", () => {
        expect(typeof sdk.MissingAPIKeyError).toBe("function");
        expect(typeof sdk.ComputeCreatePromise).toBe("function");
        const client = new DevupAI({ computeApiKey: "fixture-compute-key" });
        for (const [resource, methods] of Object.entries(TREE)) {
            const target = (client.compute as unknown as Record<string, Record<string, unknown>>)[resource];
            for (const method of methods) expect(typeof target![method], `${resource}.${method}`).toBe("function");
        }
    });

    it("types: the new fields are optional to send and typed on the answers", () => {
        expectTypeOf<{ type: "cpu"; cpu_type: string; vcpu_count: number }>().toMatchTypeOf<sdk.ComputeInstanceCreateParams>();
        expectTypeOf<{ type: "cpu"; cpu_type: string; vcpu_count: number; auto_terminate_after_minutes: number }>().toMatchTypeOf<sdk.ComputeInstanceCreateParams>();
        expectTypeOf<sdk.ComputeInstance>().toHaveProperty("auto_terminate_at");
        expectTypeOf<sdk.ComputeLimits>().toHaveProperty("idempotency_window_hours");
        expectTypeOf<sdk.ComputeLimits>().toHaveProperty("spending_cap_dzd");
        expectTypeOf<sdk.ComputeLimits>().toHaveProperty("spending_cap_used_dzd");
        expectTypeOf<Record<string, never>>().toMatchTypeOf<sdk.ComputeInstanceListParams>();
        expectTypeOf<{ name: string }>().toMatchTypeOf<sdk.ComputeInstanceListParams>();
    });
});
