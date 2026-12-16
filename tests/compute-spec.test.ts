// Spec sync pins for compute: the vendored spec has the 16 compute paths and 20 operations, the generated schema
// has the compute types, and IDEMPOTENCY_KEY_PATTERN is generated from the spec (checked by check:types).
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { IDEMPOTENCY_KEY_PATTERN } from "../src/internal/spec-constants";

const ROOT = path.join(__dirname, "..");
const SPEC_PATH = path.join(ROOT, "openapi", "devupai-v1.yaml");
const PARENT_SPEC_PATH = path.join(ROOT, "..", "openapi", "devupai-v1.yaml");
const CONSTANTS_PATH = path.join(ROOT, "src", "internal", "spec-constants.ts");

interface Spec {
    info: { version: string };
    paths: Record<string, Record<string, { operationId?: string }>>;
    components: { parameters: Record<string, { schema?: { pattern?: string } }> };
}

const SPEC = load(readFileSync(SPEC_PATH, "utf8")) as Spec;

const OPERATIONS: ReadonlyArray<readonly [string, string, string]> = [
    ["get", "/v1/compute/gpu-types", "listComputeGpuTypes"],
    ["get", "/v1/compute/cpu-types", "listComputeCpuTypes"],
    ["get", "/v1/compute/regions", "listComputeRegions"],
    ["get", "/v1/compute/templates", "listComputeTemplates"],
    ["post", "/v1/compute/quotes", "createComputeQuote"],
    ["get", "/v1/compute/limits", "getComputeLimits"],
    ["get", "/v1/compute/usage", "getComputeUsage"],
    ["get", "/v1/compute/instances", "listComputeInstances"],
    ["post", "/v1/compute/instances", "createComputeInstance"],
    ["get", "/v1/compute/instances/{id}", "getComputeInstance"],
    ["delete", "/v1/compute/instances/{id}", "deleteComputeInstance"],
    ["post", "/v1/compute/instances/{id}/stop", "stopComputeInstance"],
    ["post", "/v1/compute/instances/{id}/start", "startComputeInstance"],
    ["get", "/v1/compute/instances/{id}/credentials", "getComputeInstanceCredential"],
    ["get", "/v1/compute/instances/{id}/charges", "listComputeInstanceCharges"],
    ["get", "/v1/compute/instances/{id}/load", "getComputeInstanceLoad"],
    ["get", "/v1/compute/volumes", "listComputeVolumes"],
    ["post", "/v1/compute/volumes", "createComputeVolume"],
    ["get", "/v1/compute/volumes/{id}", "getComputeVolume"],
    ["delete", "/v1/compute/volumes/{id}", "deleteComputeVolume"],
];

function versionParts(version: string): number[] {
    return version.split(".").map((part) => Number(part));
}

describe("vendored spec: compute", () => {
    it("is at least the first spec version with the compute API", () => {
        const [major, minor] = versionParts(SPEC.info.version);
        expect(major! > 1 || (major === 1 && minor! >= 10)).toBe(true);
    });

    it.skipIf(!existsSync(PARENT_SPEC_PATH))("has the same info.version as the platform spec it was copied from", () => {
        const parent = load(readFileSync(PARENT_SPEC_PATH, "utf8")) as Spec;
        expect(SPEC.info.version).toBe(parent.info.version);
    });

    it("has the 16 compute paths and the 20 compute operations", () => {
        const computePaths = Object.keys(SPEC.paths).filter((p) => p.startsWith("/v1/compute/"));
        expect(computePaths).toHaveLength(16);
        const found: string[] = [];
        for (const p of computePaths) {
            for (const [method, operation] of Object.entries(SPEC.paths[p]!)) {
                if (operation?.operationId) found.push(`${method} ${p} ${operation.operationId}`);
            }
        }
        expect(found.sort()).toEqual(OPERATIONS.map((op) => op.join(" ")).sort());
    });

    it("the generated schema has the compute types and operations", () => {
        const schema = readFileSync(path.join(ROOT, "src", "internal", "openapi-schema.ts"), "utf8");
        for (const name of ["ComputeInstance", "ComputeCreatedInstance", "ComputeInstanceCredential", "ComputeVolume", "ComputeQuote", "ComputeLimits", "ComputeUsageTotals"]) {
            expect(schema, name).toContain(`        ${name}: `);
        }
        for (const [, , operationId] of OPERATIONS) expect(schema, operationId).toContain(`    ${operationId}: {`);
    });
});

describe("IDEMPOTENCY_KEY_PATTERN", () => {
    it("is the spec's ComputeIdempotencyKey pattern, without flags", () => {
        const pattern = SPEC.components.parameters.ComputeIdempotencyKey?.schema?.pattern;
        expect(typeof pattern).toBe("string");
        expect(IDEMPOTENCY_KEY_PATTERN.source).toBe(new RegExp(pattern!).source);
        expect(IDEMPOTENCY_KEY_PATTERN.flags).toBe("");
    });

    it("lives in a generated file", () => {
        expect(readFileSync(CONSTANTS_PATH, "utf8").split("\n")[0]).toContain("Do not edit");
    });

    it("check:types fails when the constants file differs from the spec", () => {
        const dir = mkdtempSync(path.join(os.tmpdir(), "devupai-check-constants-"));
        try {
            const copy = path.join(dir, "spec-constants.ts");
            copyFileSync(CONSTANTS_PATH, copy);
            writeFileSync(copy, readFileSync(copy, "utf8").replace("{1,128}", "{1,64}"));
            const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "check-types.mjs"), "--constants", copy], {
                cwd: ROOT,
                encoding: "utf8",
                shell: false,
            });
            expect(result.status).toBe(1);
            expect(result.stderr).toMatch(/generate:types/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 60_000);
});
