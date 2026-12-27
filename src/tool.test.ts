import { describe, expect, it } from "vitest";
import type { ExtensionToolContext, ToolLoadout } from "@earendil-works/pi-coding-agent";

import type { CodemodeExecutor } from "./codemode.ts";
import { createSnippetTool, missingSnippetError, promptSnippetFromDescription, snippetReach } from "./tool.ts";
import type { Snippet, SnippetStatus } from "./types.ts";

function snippet(overrides: Partial<Snippet> = {}): Snippet {
	return {
		name: "demo",
		label: "demo",
		description: "Demo snippet.",
		input: { type: "object", properties: {} },
		body: "return input;",
		path: "/user/snippets/demo.js",
		scope: "user",
		enabled: true,
		...overrides,
	};
}

function fakeExecutor(): CodemodeExecutor {
	return {
		async execute(_toolCallId, _params, _signal, _onUpdate, _ctx) {
			return { content: [{ type: "text", text: "ok" }], details: {} };
		},
	};
}

const CTX = {} as unknown as ExtensionToolContext;

describe("promptSnippetFromDescription", () => {
	it("takes the first sentence", () => {
		expect(promptSnippetFromDescription("List PRs. Then more text.")).toBe("List PRs.");
	});

	it("falls back to the first line", () => {
		expect(promptSnippetFromDescription("List PRs\nmore")).toBe("List PRs");
	});

	it("truncates long text", () => {
		const long = "x".repeat(200);
		const snippet = promptSnippetFromDescription(long);
		expect(snippet.length).toBe(120);
		expect(snippet.endsWith("...")).toBe(true);
	});
});

describe("createSnippetTool", () => {
	it("maps snippet fields onto the tool definition", () => {
		const tool = createSnippetTool(
			snippet({
				label: "Demo Label",
				description: "Demo snippet. More.",
				input: { type: "object", properties: { a: { type: "string" } } },
				annotations: { readOnlyHint: true },
				promptGuidelines: ["Rule one."],
			}),
			{ executor: fakeExecutor() },
		);
		expect(tool.name).toBe("demo");
		expect(tool.label).toBe("Demo Label");
		expect(tool.description).toBe("Demo snippet. More.");
		expect(tool.promptSnippet).toBe("Demo snippet.");
		expect(tool.parameters).toEqual({ type: "object", properties: { a: { type: "string" } } });
		expect(tool.exposure).toBe("direct");
		expect(tool.annotations).toEqual({ readOnlyHint: true });
		expect(tool.promptGuidelines).toEqual(["Rule one."]);
		expect(typeof tool.reachesTools).toBe("function");
	});

	it("runs the snippet when executed", async () => {
		const tool = createSnippetTool(snippet({ body: "return input.a;" }), { executor: fakeExecutor() });
		const result = await tool.execute("call_1", { a: 1 }, undefined, undefined, CTX);
		expect(result.content).toEqual([{ type: "text", text: "ok" }]);
		expect(result.details).toEqual({ snippet: "demo", path: "/user/snippets/demo.js" });
	});

	it("carries the directCallError hook when given one", () => {
		const tool = createSnippetTool(snippet(), {
			executor: fakeExecutor(),
			directCallError: (toolName) => (toolName === "demo" ? `Tool "${toolName}" is a snippet.` : undefined),
		});
		expect(tool.directCallError).toBeDefined();
		expect(tool.directCallError?.("demo", undefined as unknown as ToolLoadout)).toBe('Tool "demo" is a snippet.');
	});

	it("omits directCallError when none is given", () => {
		const tool = createSnippetTool(snippet(), { executor: fakeExecutor() });
		expect(tool.directCallError).toBeUndefined();
	});
});

describe("missingSnippetError", () => {
	function status(overrides: Partial<SnippetStatus> = {}): SnippetStatus {
		return {
			snippets: [snippet()],
			issues: [],
			shadowed: [],
			registered: [],
			...overrides,
		};
	}

	const LOADOUT = { declared: [] } as unknown as ToolLoadout;

	it("answers for a loaded snippet whose tool is not registered", () => {
		const error = missingSnippetError("demo", status(), LOADOUT);
		expect(error).toContain("/user/snippets/demo.js");
		expect(error).toContain("no tool is registered for it");
		expect(error).toContain("/snippet list");
	});

	it("names a disabled snippet's reason", () => {
		const error = missingSnippetError(
			"demo",
			status({ snippets: [snippet({ enabled: false })] }),
			LOADOUT,
		);
		expect(error).toContain("it is disabled in its pragma");
	});

	it("names a shadowed snippet's conflict", () => {
		const error = missingSnippetError(
			"demo",
			status({
				shadowed: [
					{
						name: "demo",
						path: "/project/.pi/snippets/demo.js",
						scope: "project",
						shadowedPath: "/user/snippets/demo.js",
						shadowedScope: "user",
					},
				],
			}),
			LOADOUT,
		);
		expect(error).toContain("shadowed by a higher-precedence snippet");
		expect(error).toContain("/project/.pi/snippets/demo.js");
	});

	it("carries the registration issue's message", () => {
		const error = missingSnippetError(
			"demo",
			status({
				issues: [
					{ path: "/user/snippets/demo.js", name: "demo", message: "tool name \"demo\" is already registered by another tool; snippet skipped" },
				],
			}),
			LOADOUT,
		);
		expect(error).toContain("already registered by another tool");
	});

	it("stays silent for a tool the turn has", () => {
		const loadout = { declared: [{ name: "demo" }] } as unknown as ToolLoadout;
		expect(missingSnippetError("demo", status(), loadout)).toBeUndefined();
	});

	it("stays silent for a registered snippet", () => {
		expect(missingSnippetError("demo", status({ registered: ["demo"] }), LOADOUT)).toBeUndefined();
	});

	it("stays silent for a name no snippet has", () => {
		expect(missingSnippetError("other", status(), LOADOUT)).toBeUndefined();
	});
});

describe("snippetReach", () => {
	it("returns the words of a plain body", () => {
		const reach = snippetReach(snippet({ body: 'const r = await tools.mcp__docs__search({ q: "x" });\nreturn r;' }), {});
		expect(reach).not.toBe("all");
		expect(reach).toContain("mcp__docs__search");
	});

	it("returns \"all\" when the body uses a discovery global", () => {
		const reach = snippetReach(snippet({ body: "return await searchTools(\"mcp__docs\");" }), {});
		expect(reach).toBe("all");
	});

	it("includes input words, so an input-named tool is reachable", () => {
		const body = "return await tools[input.name]({});",
		reach = snippetReach(snippet({ body }), { name: "mcp__docs__search" });
		expect(reach).not.toBe("all");
		expect(reach).toContain("mcp__docs__search");
	});
});
