// Every compute fixture is valid against its schema in the vendored spec, so the compute tests use the real shapes.
import Ajv, { type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { load } from "js-yaml";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { CPU_INSTANCE_BODY, FIXTURES_BY_SCHEMA, GPU_INSTANCE_BODY, QUOTE_BODY, VOLUME_BODY } from "./helpers/compute-fixtures";

const SPEC_ID = "devupai-v1-compute";
const validators: Record<string, ValidateFunction> = {};

function expectValid(name: string, value: unknown): void {
    const validate = validators[name];
    if (!validate) throw new Error(`no validator for ${name}`);
    const ok = validate(value) as boolean;
    expect(validate.errors ?? null, name).toBeNull();
    expect(ok, name).toBe(true);
}

describe("compute fixtures match the vendored spec", () => {
    beforeAll(() => {
        const spec = load(readFileSync(path.join(__dirname, "..", "openapi", "devupai-v1.yaml"), "utf8")) as { components: Record<string, unknown> };
        const ajv = new Ajv({ strict: false, allErrors: true });
        addFormats(ajv);
        ajv.addFormat("double", true);
        ajv.addFormat("binary", true);
        ajv.addSchema({ $id: SPEC_ID, components: spec.components });
        const names = [
            ...FIXTURES_BY_SCHEMA.map(([name]) => name),
            "ComputeQuoteRequest",
            "ComputeInstanceCreateRequest",
            "ComputeVolumeCreateRequest",
        ];
        for (const name of names) validators[name] = ajv.compile({ $ref: `${SPEC_ID}#/components/schemas/${name}` });
    });

    it.each(FIXTURES_BY_SCHEMA.map(([name, value]) => [name, value] as const))("%s", (name, value) => {
        expectValid(name, value);
    });

    it("the request bodies of the tests are valid request bodies", () => {
        expectValid("ComputeQuoteRequest", QUOTE_BODY);
        expectValid("ComputeInstanceCreateRequest", CPU_INSTANCE_BODY);
        expectValid("ComputeInstanceCreateRequest", GPU_INSTANCE_BODY);
        expectValid("ComputeVolumeCreateRequest", VOLUME_BODY);
    });

    it("a fixture with an unknown status fails the spec schema (the SDK still accepts it at run time)", () => {
        const [, instance] = FIXTURES_BY_SCHEMA.find(([name]) => name === "ComputeInstance")!;
        expect(validators.ComputeInstance!({ ...(instance as object), status: "fixture_future_status" })).toBe(false);
    });
});
