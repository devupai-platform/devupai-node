// Compute error codes and errors: every compute code of the vendored spec is in ERROR_CODES; compute errors map to
// the existing classes by status and keep code, message, requestId, rate-limit metadata and retryAfterMs.
import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import {
    AuthenticationError,
    BadRequestError,
    ConflictError,
    DevupAPIError,
    ERROR_CODES,
    InternalServerError,
    NotFoundError,
    PayloadTooLargeError,
    PaymentRequiredError,
    PermissionDeniedError,
    RateLimitError,
    UnprocessableEntityError,
    type KnownErrorCode,
} from "../src/index";
import { errorResponse } from "./helpers/mock-fetch";
import { computeSetup } from "./helpers/compute-fixtures";

const SPEC_TEXT = readFileSync(path.join(__dirname, "..", "openapi", "devupai-v1.yaml"), "utf8");
const SPEC = load(SPEC_TEXT) as { components: { examples: Record<string, { value?: { error?: { code?: unknown } } }> } };

/** The codes of the spec's compute error examples. */
const EXAMPLE_CODES = [
    ...new Set(
        Object.entries(SPEC.components.examples)
            .filter(([name]) => name.startsWith("Compute"))
            .map(([, example]) => example.value?.error?.code)
            .filter((code): code is string => typeof code === "string"),
    ),
];
/** Codes the spec names in compute descriptions only (no example object carries them). */
const PROSE_CODES = ["method_not_allowed", "compute_usage_unavailable", "endpoint_not_found"];

/** The codes this release adds (only the compute endpoints return them). */
const ADDED_COMPUTE_CODES = [
    "compute_access_restricted", "compute_consent_required", "compute_instance_limit_reached", "compute_key_required",
    "compute_scope_insufficient", "compute_temporarily_unavailable", "compute_top_up_required", "compute_usage_unavailable",
    "compute_volume_limit_reached", "credential_not_available", "duplicate_request", "forbidden_origin",
    "idempotency_key_required", "idempotency_key_reused", "instance_terminated", "insufficient_capacity", "invalid_cursor",
    "invalid_date_range", "invalid_flavor", "invalid_gpu", "invalid_instance_state", "invalid_request",
    "invalid_ssh_public_key", "invalid_template", "invalid_template_input", "invalid_vcpu_count", "method_not_allowed",
    "network_volume_in_use", "network_volume_not_found", "not_found", "out_of_stock", "template_gpu_count",
    "template_not_compatible", "validation_error",
];

describe("compute error codes", () => {
    it("the spec's compute examples and descriptions give the compute codes", () => {
        expect(EXAMPLE_CODES.length).toBeGreaterThan(0);
        for (const code of PROSE_CODES) expect(SPEC_TEXT, code).toContain(`\`${code}\``);
    });

    it("every compute code of the spec is in ERROR_CODES", () => {
        const known = new Set<string>(ERROR_CODES);
        const all = [...new Set([...EXAMPLE_CODES, ...PROSE_CODES])];
        expect(all.filter((code) => !known.has(code))).toEqual([]);
    });

    it("ERROR_CODES has no duplicate and lists the 76 model codes plus the 34 compute codes", () => {
        expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
        expect(ADDED_COMPUTE_CODES).toHaveLength(34);
        expect(ERROR_CODES).toHaveLength(76 + 34);
        expect(ERROR_CODES.slice(-34)).toEqual(ADDED_COMPUTE_CODES);
        const knownCode: KnownErrorCode = "duplicate_request";
        expect(ERROR_CODES).toContain(knownCode);
    });

    it("the two stable fallback codes the spec does not document stay out of the table", () => {
        expect(ERROR_CODES).not.toContain("forbidden");
        expect(ERROR_CODES).not.toContain("conflict");
    });
});

describe("compute errors keep their class and metadata", () => {
    const RATE = { "x-ratelimit-limit": "9", "x-ratelimit-remaining": "8", "x-ratelimit-reset": "7" };

    it.each([
        [400, "validation_error", BadRequestError],
        [401, "invalid_api_key", AuthenticationError],
        [402, "compute_top_up_required", PaymentRequiredError],
        [403, "compute_scope_insufficient", PermissionDeniedError],
        [404, "network_volume_not_found", NotFoundError],
        [405, "method_not_allowed", DevupAPIError],
        [409, "invalid_instance_state", ConflictError],
        [413, "payload_too_large", PayloadTooLargeError],
        [422, "idempotency_key_reused", UnprocessableEntityError],
        [429, "rate_limit_exceeded", RateLimitError],
        [500, "internal_error", InternalServerError],
        [503, "compute_temporarily_unavailable", InternalServerError],
    ] as const)("%i %s", async (status, code, cls) => {
        const { client } = computeSetup(
            () => errorResponse(status, code, "Fixture message.", { ...RATE, "x-request-id": "req_fedcba9876543210fedcba9876543210", "retry-after-ms": "5" }, "fixture_param"),
            { maxRetries: 0 },
        );
        const err = await client.compute.limits.retrieve().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(cls);
        expect(err).toBeInstanceOf(DevupAPIError);
        const e = err as DevupAPIError;
        expect(e.status).toBe(status);
        expect(e.code).toBe(code);
        expect(e.message).toBe("Fixture message.");
        expect(e.param).toBe("fixture_param");
        expect(e.requestId).toBe("req_fedcba9876543210fedcba9876543210");
        expect(e.rateLimit).toEqual({ limit: 9, remaining: 8, reset: 7, limitTokens: null, remainingTokens: null, resetTokens: null });
        expect(e.retryAfterMs).toBe(5);
    });

    it("withResponse() of a compute read exposes requestId and rateLimit like a model method", async () => {
        const { client } = computeSetup(() =>
            new Response(JSON.stringify({ object: "list", data: [], has_more: false, first_id: null, last_id: null }), {
                status: 200,
                headers: { "content-type": "application/json", "x-request-id": "req_fedcba9876543210fedcba9876543210", "x-ratelimit-limit": "9", "x-ratelimit-remaining": "8", "x-ratelimit-reset": "7" },
            }),
        );
        const result = await client.compute.volumes.list().withResponse();
        expect(result.requestId).toBe("req_fedcba9876543210fedcba9876543210");
        expect(result.rateLimit?.remaining).toBe(8);
        expect(Object.keys(result).sort()).toEqual(["clientRequestId", "data", "rateLimit", "requestId", "response", "warnings"]);
    });
});
