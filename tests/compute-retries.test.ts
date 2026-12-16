// Retry policy per compute method, from the existing policy constants only, and a byte-equal pin of those constants
// and of the `x-should-retry: false` veto (sha256 of the lines as they were before the compute resource was added).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BILLED_POST_RETRY, DEFAULT_RETRY, NON_IDEMPOTENT_POST_RETRY } from "../src/core/client";
import { errorResponse } from "./helpers/mock-fetch";
import { COMPUTE_CALLS, computeJson, computeSetup, type ComputeCall } from "./helpers/compute-fixtures";

const CLIENT_FILE = path.join(__dirname, "..", "src", "core", "client.ts");
const NO_WAIT = { "retry-after-ms": "0" };

function sha256(text: string): string {
    return createHash("sha256").update(text).digest("hex");
}

/** `count` lines from the line that starts with `anchor`, CR stripped, each LF-terminated (as `sed -n` prints them). */
function block(lines: string[], anchor: string, count: number): string {
    const start = lines.findIndex((line) => line.startsWith(anchor));
    expect(start, anchor).toBeGreaterThanOrEqual(0);
    return lines.slice(start, start + count).map((line) => `${line}\n`).join("");
}

describe("the retry constants and the veto are unchanged", () => {
    const lines = readFileSync(CLIENT_FILE, "utf8").replace(/\r/g, "").split("\n");

    it("each pinned block is byte-equal to the baseline", () => {
        expect(sha256(block(lines, "export const DEFAULT_RETRY: RetryPolicy = {", 4))).toBe("4025723b6762a3c060c7506406824acb0eb979116baa1957b33c670070b732c0");
        expect(sha256(block(lines, "export const BILLED_POST_RETRY: RetryPolicy = {", 4))).toBe("6764e9b99a3b504af4ff4c76ae67acede54fcec04e214e3da2b8fd2cd6636cba");
        expect(sha256(block(lines, "export const NON_IDEMPOTENT_POST_RETRY: RetryPolicy = {", 4))).toBe("c06daa28fece034ebd6a13e7541d6db3647649ecdeae91ba74c8dfbc321dc909");
        expect(sha256(block(lines, "function retryRefused(headers: Headers): boolean {", 3))).toBe("57be58cca80903b1ff8c11095a807b71843cc5a17fc9ff243819f2f8001abcfe");
        // The whole region: the three constants, the veto and their comments.
        expect(sha256(block(lines, "/** The retries of every request that is not a billed `POST`", 41))).toBe("a9712d04fd3eac31d16318312633c8320c4fd4eb5c61b245b98165b3c8529fb4");
        const veto = lines.filter((line) => line.includes("if (!retryRefused(response.headers)"));
        expect(veto).toHaveLength(1);
        expect(sha256(`${veto[0]!}\n`)).toBe("a2ae232c55107b32e355a29814410f4f0a0e0872bd216e580352a2b2ae84b27a");
    });

    it("the constants keep their values", () => {
        expect([...DEFAULT_RETRY.statuses]).toEqual([408, 429, 502, 503, 504]);
        expect(DEFAULT_RETRY.connectionErrors).toBe("all");
        expect([...BILLED_POST_RETRY.statuses]).toEqual([429, 503]);
        expect(BILLED_POST_RETRY.connectionErrors).toBe("not_sent");
        expect([...NON_IDEMPOTENT_POST_RETRY.statuses]).toEqual([429, 503]);
        expect(NON_IDEMPOTENT_POST_RETRY.connectionErrors).toBe("not_sent");
    });
});

const READS = COMPUTE_CALLS.filter((call) => call.kind === "read");
const NARROW = COMPUTE_CALLS.filter((call) => call.kind !== "read");

async function attempts(call: ComputeCall, status: number, extraHeaders: Record<string, string> = {}): Promise<number> {
    const { client, mock } = computeSetup(() => errorResponse(status, "fixture_code", "Fixture message.", { ...NO_WAIT, ...extraHeaders }), { maxRetries: 1 });
    await call.run(client).catch(() => undefined);
    return mock.calls.length;
}

async function connectionAttempts(call: ComputeCall, code: string): Promise<number> {
    const failure = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("socket"), { code }) });
    const { client, mock } = computeSetup((_req, index) => {
        if (index === 0) throw failure;
        return computeJson(call.answer);
    }, { maxRetries: 1 });
    await call.run(client).catch(() => undefined);
    return mock.calls.length;
}

describe("reads and quotes.create use the read policy", () => {
    it.each(READS.map((call) => [call.name, call] as const))("%s: sent again after 408, 429, 502, 503, 504 and any connection error; not after 400, 409 or 500", async (_name, call) => {
        for (const status of [408, 429, 502, 503, 504]) expect(await attempts(call, status), `${status}`).toBe(2);
        for (const status of [400, 409, 500]) expect(await attempts(call, status), `${status}`).toBe(1);
        expect(await connectionAttempts(call, "ECONNRESET")).toBe(2);
        expect(await connectionAttempts(call, "ECONNREFUSED")).toBe(2);
    });
});

describe("creates, stop, start and both deletes use the narrow policies", () => {
    it.each(NARROW.map((call) => [call.name, call] as const))("%s: sent again only after 429, 503 or a connection never opened", async (_name, call) => {
        for (const status of [429, 503]) expect(await attempts(call, status), `${status}`).toBe(2);
        for (const status of [400, 408, 409, 500, 502, 504]) expect(await attempts(call, status), `${status}`).toBe(1);
        expect(await connectionAttempts(call, "ECONNRESET")).toBe(1);
        expect(await connectionAttempts(call, "ECONNREFUSED")).toBe(2);
    });
});

describe("x-should-retry: false is honoured on every compute method", () => {
    it.each(COMPUTE_CALLS.map((call) => [call.name, call] as const))("%s: a 503 with x-should-retry: false is not sent again", async (_name, call) => {
        expect(await attempts(call, 503, { "x-should-retry": "false" })).toBe(1);
        expect(await attempts(call, 503, { "x-should-retry": "true" })).toBe(2);
    });
});

describe("maxRetries caps every compute retry", () => {
    it("maxRetries: 0 sends each compute call once", async () => {
        for (const call of COMPUTE_CALLS) {
            const { client, mock } = computeSetup(() => errorResponse(503, "service_unavailable", "Fixture message.", NO_WAIT), { maxRetries: 0 });
            await call.run(client).catch(() => undefined);
            expect(mock.calls, call.name).toHaveLength(1);
        }
    });
});
