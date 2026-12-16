// Vendored spec and generated types in sync, no literal version in src, and the public text and model id checks.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.join(__dirname, "..");
const PKG_VERSION: string = (JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string }).version;

function listFiles(dir: string, ext: RegExp): string[] {
    if (!existsSync(dir)) return [];
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) out.push(...listFiles(full, ext));
        else if (ext.test(name)) out.push(full);
    }
    return out;
}

const rel = (file: string): string => path.relative(ROOT, file).split(path.sep).join("/");

describe("vendored spec and generated types", () => {
    it("openapi/SPEC_SHA256 is the sha256 of openapi/devupai-v1.yaml", () => {
        const bytes = readFileSync(path.join(ROOT, "openapi", "devupai-v1.yaml"));
        const recorded = readFileSync(path.join(ROOT, "openapi", "SPEC_SHA256"), "utf8");
        expect(recorded).toMatch(/^[0-9a-f]{64}\n$/);
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(recorded.trim());
    });

    it("npm run check:types passes (hash and regenerated schema match)", () => {
        const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "check-types.mjs")], { cwd: ROOT, encoding: "utf8", shell: false });
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
    }, 60_000);

    it("check:types fails with an actionable message when the recorded hash differs", () => {
        const dir = mkdtempSync(path.join(os.tmpdir(), "devupai-check-types-"));
        try {
            const badHash = path.join(dir, "SPEC_SHA256");
            writeFileSync(badHash, `${"0".repeat(64)}\n`);
            const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "check-types.mjs"), "--hash", badHash], {
                cwd: ROOT,
                encoding: "utf8",
                shell: false,
            });
            expect(result.status).toBe(1);
            expect(result.stderr).toMatch(/sync:spec|generate:types/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 60_000);
});

describe("version", () => {
    it("src/ contains no literal copy of the package version", () => {
        const hits = listFiles(path.join(ROOT, "src"), /\.ts$/).filter((f) => {
            const text = readFileSync(f, "utf8");
            return text.includes(`"${PKG_VERSION}"`) || text.includes(`'${PKG_VERSION}'`) || text.includes(`devupai-node/${PKG_VERSION}`);
        });
        expect(hits.map(rel)).toEqual([]);
    });
});

/** The environment variable that names the private word-list file. */
const TERMS_ENV = "DEVUP_PUBLIC_TERMS_FILE";

interface PublicTerms {
    hashes: Set<string>;
    /** Why the list is empty (a local run without the file). */
    unavailable?: string;
}

function inCi(env: NodeJS.ProcessEnv): boolean {
    return !["", "0", "false", "no"].includes((env.CI ?? "").trim().toLowerCase());
}

/**
 * sha256 (first 16 hex chars) of lower-cased terms that must not appear in public text: 13 wording-rule entries and
 * 26 review-list entries. The list is not part of this repository. It is the private file that `DEVUP_PUBLIC_TERMS_FILE`
 * names (a CI secret, JSON with a `node` list). Without it the word tests fail in CI and are skipped locally.
 */
function loadPublicTerms(env: NodeJS.ProcessEnv): PublicTerms {
    const file = (env[TERMS_ENV] ?? "").trim();
    if (file && existsSync(file) && statSync(file).isFile()) {
        const data = JSON.parse(readFileSync(file, "utf8")) as { node?: unknown };
        const list = data.node;
        if (!Array.isArray(list) || !list.every((v) => typeof v === "string" && /^[0-9a-f]{16}$/.test(v))) {
            throw new Error(`${TERMS_ENV}: 'node' must be a list of 16 lower-case hex chars`);
        }
        return { hashes: new Set(list as string[]) };
    }
    const reason = file ? `${TERMS_ENV} names no readable file` : `${TERMS_ENV} is not set`;
    if (inCi(env)) throw new Error(`${reason}: the public-text word check needs the private word list in CI`);
    return { hashes: new Set(), unavailable: reason };
}

const TERMS = loadPublicTerms(process.env);
const FORBIDDEN_TERM_HASHES = TERMS.hashes;
const SKIP_WORDS = TERMS.unavailable !== undefined;
if (SKIP_WORDS) console.warn(`public-text word check skipped locally: ${TERMS.unavailable} (CI fails without it)`);

/** A legitimate use of a listed word: a literal text removed from a line before its words are checked. */
interface AllowedText {
    text: string;
    /**
     * Limits the entry to these files: a path (relative to the package root, `/` separators)
     * or a pattern. Without it, the entry applies everywhere.
     */
    files?: ReadonlyArray<string | RegExp>;
    why: string;
}

const SCHEMA_FILE = ["src/internal/openapi-schema.ts"];
const AI_ENTRY_FILE = ["src/provider.ts"];

/**
 * The exception list. Matching is by whole word (see `words`), so longer words that only
 * contain a listed word, such as "placeholders" or "cached_tokens", are never hits and
 * need no entry. This file names every entry, so every entry applies to it.
 */
const ALLOWED_TEXT: AllowedText[] = [
    // URLs and names that are part of the public API.
    { text: "/images/proxy", why: "URL path of the generated-file endpoint, kept in URL literals" },
    { text: "proxyImage", files: SCHEMA_FILE, why: "operation id of that endpoint in the vendored spec" },
    { text: "images.proxy", files: ["tests/types.test.ts", "MIGRATION_V3_TO_V4.md", "CHANGELOG.md", /^docs\/v3\/[^/]+\.md$/], why: "the 3.x method name: migration notes, 3.x history, and the type test that checks it is gone" },
    { text: '"proxy" in client.images', files: ["tests/resources.test.ts"], why: "the runtime check that the 3.x method name is gone" },
    { text: "settlement:", why: "field name of the webhook payloads" },
    { text: ".settlement", why: "the same webhook field, read from an event" },
    { text: '"settled"', why: "a value of that webhook field" },
    { text: "cached?:", files: SCHEMA_FILE, why: "price field of a model for reused prompt tokens" },
    { text: "cached:", files: ["tests/contract.test.ts"], why: "the same price field, in a schema fixture" },
    { text: "cached input tokens", files: SCHEMA_FILE, why: "spec description of that price field" },
    { text: "one field holding JSON text", files: SCHEMA_FILE, why: "plain English verb in the spec's image option text (multipart edit), not a billing term" },
    { text: "one field holding the JSON text", files: SCHEMA_FILE, why: "plain English verb in the spec's image option text (structured options), not a billing term" },
    { text: "these options hold one of the listed values", files: SCHEMA_FILE, why: "plain English verb in the spec's image option text (`when` and `send_when`), not a billing term" },
    { text: "The model list is cached for up to 5 minutes", files: SCHEMA_FILE, why: "how long the spec says a model list answer can be reused (Cache-Control), not a billing term" },
    { text: "read the same cached prefix", files: SCHEMA_FILE, why: "spec description of prompt_cache_key" },
    { text: "writes the cache", files: SCHEMA_FILE, why: "spec description of prompt_cache_key and prompt_cache_options" },
    { text: "https://docs.devupai.com/docs/prompt-caching", files: SCHEMA_FILE, why: "public docs URL for prompt_cache_key and prompt_cache_options in the vendored spec" },
    { text: "Prompt cache options.", files: SCHEMA_FILE, why: "spec description of prompt_cache_options" },
    { text: "keeps the prompt prefix cached", files: SCHEMA_FILE, why: "spec description of prompt_cache_options" },
    { text: "Prompt cache retention", files: SCHEMA_FILE, why: "spec description of prompt_cache_options and ResponsesRequest.prompt_cache_key" },
    { text: "The code `server_configuration_error`", files: SCHEMA_FILE, why: "spec InternalError response description documenting the 500 code" },
    { text: "https://docs.devupai.com/docs/errors#error-server_configuration_error", files: SCHEMA_FILE, why: "spec InternalError docs anchor URL" },
    { text: "Cache-Control", why: "HTTP header name" },
    // The Compute API part of the vendored spec (1.10.0).
    { text: "the catalog lists, which hold every item on one page", files: SCHEMA_FILE, why: "plain English verb in the spec's compute list text (has_more), not a billing term" },
    { text: "The most network volumes the account can hold", files: SCHEMA_FILE, why: "plain English verb in the spec's compute limits text (max_network_volumes), not a billing term" },
    { text: "do not cache or store this answer", files: SCHEMA_FILE, why: "spec text of the Cache-Control: no-store header of every compute answer" },
    { text: "ComputeCacheControl", files: SCHEMA_FILE, why: "spec component name of that Cache-Control header" },
    { text: "The network volumes the account holds now", files: SCHEMA_FILE, why: "generated from the public 1.10.0 spec text" },
    { text: "The samples the step holds", files: SCHEMA_FILE, why: "generated from the public 1.10.0 spec text" },
    // The Vercel AI SDK integration (devupai/ai): package, file and identifier names it must use.
    { text: "@ai-sdk/provider", why: "npm package of the AI SDK model interfaces, a peer dependency (also matches its -utils package)" },
    { text: "src/provider", why: "source file and import path of the devupai/ai entry point" },
    { text: "dist/provider.mjs", why: "build output of devupai/ai" },
    { text: "dist/provider.d.mts", why: "build output of devupai/ai" },
    { text: "ProviderV4", why: "AI SDK interface name" },
    { text: "OpenAICompatibleProvider", why: "AI SDK type name" },
    { text: "createProviderRegistry", why: "AI SDK function name" },
    { text: "providerOptions", why: "AI SDK call option" },
    { text: "get provider()", files: AI_ENTRY_FILE, why: "property required by the AI SDK image model interface" },
    { text: "this.model.provider", files: AI_ENTRY_FILE, why: "the same property, read from the wrapped model" },
    // CI.
    { text: "cache: npm", files: [".github/workflows/ci.yml"], why: "actions/setup-node option that keeps npm downloads between CI runs" },
];

const SELF = "tests/public-surface.test.ts";

function appliesTo(entry: AllowedText, file: string): boolean {
    if (file === SELF || !entry.files) return true;
    return entry.files.some((f) => (typeof f === "string" ? f === file : f.test(file)));
}

/** The listed words left in `line` of `file` once the allowed texts of that file are removed. */
function lineHits(file: string, line: string): string[] {
    let rest = line;
    for (const entry of ALLOWED_TEXT) {
        if (appliesTo(entry, file)) rest = rest.split(entry.text).join(" ");
    }
    return words(rest).filter((w) => FORBIDDEN_TERM_HASHES.has(termHash(w)));
}

function termHash(term: string): string {
    return createHash("sha256").update(term.toLowerCase()).digest("hex").slice(0, 16);
}

/** Words of a text: identifiers and hyphenated words, plus their hyphen and camelCase parts. */
function words(text: string): string[] {
    const out: string[] = [];
    for (const token of text.match(/[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*/g) ?? []) {
        out.push(token);
        for (const part of token.split("-")) {
            out.push(part);
            out.push(...part.split(/(?<=[a-z0-9])(?=[A-Z])/));
        }
    }
    return out;
}

function publicFiles(): string[] {
    const files = [
        ...listFiles(path.join(ROOT, "src"), /\.ts$/),
        ...listFiles(path.join(ROOT, "tests"), /\.ts$/),
        ...listFiles(path.join(ROOT, "scripts"), /\.(m?js|cjs)$/),
        ...listFiles(path.join(ROOT, "docs", "v3"), /\.md$/),
    ];
    for (const name of ["README.md", "CHANGELOG.md", "MIGRATION_V3_TO_V4.md", "package.json", path.join(".github", "workflows", "ci.yml")]) {
        const full = path.join(ROOT, name);
        if (existsSync(full)) files.push(full);
    }
    return files;
}

describe("public text", () => {
    it("the self-check hashes the way the list was built", () => {
        expect(termHash("Example")).toBe(termHash("example"));
        expect(words("fooBar baz-qux")).toEqual(expect.arrayContaining(["fooBar", "foo", "Bar", "baz-qux", "baz", "qux"]));
    });

    it.skipIf(SKIP_WORDS)("the private list has the 13 wording-rule and 26 review-list entries", () => {
        expect(FORBIDDEN_TERM_HASHES.size).toBe(13 + 26);
    });

    it("the word list is read from the private file, CI fails without it and a local run skips", () => {
        const dir = mkdtempSync(path.join(os.tmpdir(), "devupai-terms-"));
        try {
            const good = path.join(dir, "terms.json");
            writeFileSync(good, JSON.stringify({ node: [termHash("fixtureterm")] }));
            expect([...loadPublicTerms({ [TERMS_ENV]: good }).hashes]).toEqual([termHash("fixtureterm")]);
            expect(() => loadPublicTerms({ CI: "true" })).toThrow(TERMS_ENV);
            expect(() => loadPublicTerms({ CI: "1", [TERMS_ENV]: path.join(dir, "missing.json") })).toThrow(TERMS_ENV);
            expect(loadPublicTerms({}).unavailable).toBe(`${TERMS_ENV} is not set`);
            expect(loadPublicTerms({ CI: "false" }).hashes.size).toBe(0);
            const bad = path.join(dir, "bad.json");
            writeFileSync(bad, JSON.stringify({ node: ["x"] }));
            expect(() => loadPublicTerms({ [TERMS_ENV]: bad })).toThrow(TERMS_ENV);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("no hash list is stored in this repository", () => {
        // The list lives only in the private file: a run of quoted 16-hex strings in tests or scripts is a regression.
        const run = /(?:["'][0-9a-f]{16}["']\s*,\s*){4,}["'][0-9a-f]{16}["']/;
        const files = [...listFiles(path.join(ROOT, "tests"), /\.(m?[jt]s)$/), ...listFiles(path.join(ROOT, "scripts"), /\.(m?js|cjs)$/)];
        expect(files.filter((f) => run.test(readFileSync(f, "utf8"))).map(rel)).toEqual([]);
    });

    it.skipIf(SKIP_WORDS)("the exception list removes only its own text, and whole-word matching skips longer words", () => {
        const unique = (list: string[]): string[] => [...new Set(list)];
        for (const entry of ALLOWED_TEXT) {
            // Each entry contains at least one listed word, so it is a real exception...
            const listed = unique(words(entry.text).filter((w) => FORBIDDEN_TERM_HASHES.has(termHash(w))));
            expect(listed, entry.text).not.toEqual([]);
            const file = entry.files?.find((f): f is string => typeof f === "string") ?? "README.md";
            // ...it removes itself in a file it applies to...
            expect(lineHits(file, `a ${entry.text} b`), entry.text).toEqual([]);
            // ...the same word outside the entry is still a hit...
            expect(unique(lineHits(file, `a ${entry.text} b ${listed[0]!} c`)), entry.text).toEqual([listed[0]]);
            // ...and a file-limited entry is not an exception anywhere else.
            if (entry.files) expect(lineHits("README.md", `a ${entry.text} b`), entry.text).not.toEqual([]);
        }
        for (const longer of ["placeholders", "cached_tokens"]) expect(lineHits("README.md", longer)).toEqual([]);
    });

    it("docs/v3 is part of the checked files", () => {
        const checked = publicFiles().map(rel);
        expect(checked.filter((f) => /^docs\/v3\/[^/]+\.md$/.test(f)).length).toBeGreaterThan(0);
        expect(checked).toContain(SELF);
    });

    it.skipIf(SKIP_WORDS)("no word of the wording-rule and review lists and no non-public error code in src, tests, scripts, docs/v3, README, CHANGELOG, migration notes, package.json or CI, outside the commented exception list", () => {
        const hits: string[] = [];
        for (const file of publicFiles()) {
            const name = rel(file);
            const lines = readFileSync(file, "utf8").split(/\r?\n/);
            lines.forEach((line, i) => {
                const found = lineHits(name, line);
                if (found.length > 0) hits.push(`${name}:${i + 1} [${[...new Set(found)].join(", ")}]`);
            });
        }
        expect(hits.join("\n")).toBe("");
    });
});

describe("model ids", () => {
    it("tests and hand-written src use only synthetic ids or placeholders as model values", () => {
        const files = [
            ...listFiles(path.join(ROOT, "tests"), /\.ts$/),
            ...listFiles(path.join(ROOT, "src"), /\.ts$/).filter((f) => !rel(f).startsWith("src/internal/")),
        ];
        const bad: string[] = [];
        for (const file of files) {
            const text = readFileSync(file, "utf8");
            for (const m of text.matchAll(/\bmodel\s*:\s*["'`]([^"'`]+)["'`]/g)) {
                const value = m[1]!;
                if (!/^fixture\/[a-z0-9-]+$/.test(value) && !/^<[^>]+>$/.test(value)) bad.push(`${rel(file)}: ${value}`);
            }
        }
        expect(bad).toEqual([]);
    });
});
