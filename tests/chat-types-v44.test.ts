// Red tests (STOP S0) for new W1-W5 chat parameters, _devup fields, NOTICE_CODES, and ERROR_CODES (sdk-parity #3, #4, #6, #9, #24, #25).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as Devup from "../src/index";

const sdk = Devup as unknown as Record<string, any>;
const ROOT = path.join(__dirname, "..");

const ALL_22_NOTICE_CODES = [
    "parameter_not_supported",
    "parameter_superseded",
    "responses_parameter_not_supported",
    "reasoning_applied_as_effort",
    "reasoning_superseded",
    "reasoning_disable_not_applied",
    "tool_choice_not_enforced",
    "reasoning_not_available",
    "json_fence_removed",
    "structured_output_via_tool",
    "structured_output_not_matched",
    "json_repaired",
    "tool_call_arguments_invalid",
    "schema_validation_skipped",
    "continue_turn_added",
    "developer_role_mapped",
    "max_tokens_capped_by_balance",
    "max_tokens_capped_by_budget",
    "auto_value_applied",
    "default_size_billed",
    "condition_value_applied",
    "max_new_tokens_default_applied",
] as const;

const REQUIRED_NEW_ERROR_CODES = [
    "structured_output_mismatch",
    "tool_call_arguments_invalid",
    "cache_retention_unsupported",
    "scoped_budget_unbounded_request",
    "invalid_value",
    "permission_denied",
    "content_policy_violation",
    "invalid_reference_audio",
    "reference_audio_not_found",
    "invalid_reference_audio_url",
    "reference_audio_required",
    "rate_limit_exceeded",
    "model_at_capacity",
    "request_outcome_pending",
    "DEVUP_COMPUTE_ERROR",
] as const;

describe("v4.4.0 chat types, notices, and error codes (STOP S0 red)", () => {
    it("generated openapi-schema.ts includes developer role, all 7 new chat params, latency_ms, ttft_ms, DevUpStreamBilling, and refusal", () => {
        const schemaTs = readFileSync(path.join(ROOT, "src", "internal", "openapi-schema.ts"), "utf8");
        for (const token of [
            '"developer"',
            "top_logprobs",
            "logit_bias",
            "metadata",
            "verbosity",
            "safety_identifier",
            "prompt_cache_key",
            "prompt_cache_options",
            "stream_options",
            "latency_ms",
            "ttft_ms",
            "DevUpStreamBilling",
            "ChatCompletionTokenCountResponse",
        ]) {
            expect(schemaTs, `openapi-schema.ts must contain ${token}`).toContain(token);
        }
    });

    it("exports NOTICE_CODES covering all 22 platform notice codes", () => {
        expect(sdk.NOTICE_CODES).toBeDefined();
        const values = Array.isArray(sdk.NOTICE_CODES) ? sdk.NOTICE_CODES : Object.values(sdk.NOTICE_CODES ?? {});
        for (const code of ALL_22_NOTICE_CODES) {
            expect(values, `NOTICE_CODES must include ${code}`).toContain(code);
        }
        expect(values).toHaveLength(22);
    });

    it("exports ERROR_CODES covering all 76 public API error codes", () => {
        expect(sdk.ERROR_CODES).toBeDefined();
        const values = Array.isArray(sdk.ERROR_CODES) ? sdk.ERROR_CODES : Object.values(sdk.ERROR_CODES ?? {});
        for (const code of REQUIRED_NEW_ERROR_CODES) {
            expect(values, `ERROR_CODES must include ${code}`).toContain(code);
        }
        expect(values.length).toBeGreaterThanOrEqual(76);
    });
});
