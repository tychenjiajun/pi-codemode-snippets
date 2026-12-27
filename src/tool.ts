// ---------------------------------------------------------------------------
// Turning a snippet into a pi tool
// ---------------------------------------------------------------------------
//
// Each enabled snippet becomes one ordinary `pi.registerTool()` tool with an
// explicit `exposure: "direct"` (pi's default for extension tools since 1.2.0): the
// tool is declared to the model and callable from scripts (and from
// `ctx.executeTool`) while active. It is set rather than relied on so the
// contract survives a change of default.

import type { ToolDefinition, ToolLoadout } from "@earendil-works/pi-coding-agent";

import { buildSnippetCode } from "./codegen.ts";
import type { CodemodeExecutor } from "./codemode.ts";
import { runSnippet } from "./execute.ts";
import type { Snippet, SnippetStatus } from "./types.ts";

type SnippetToolParameters = ToolDefinition["parameters"];

/**
 * Script globals that list or look up tools, which the script may then call by
 * any name — same rule as the built-in codemode tool's `reachesTools`.
 */
const DISCOVERY_GLOBALS = /\b(searchTools|describeNamespace|describeTool|ALL_TOOLS)\b/;

/**
 * The tools a snippet call may reach (`ToolDefinition.reachesTools`, since pi 1.2.0):
 * every tool when the generated script uses a discovery global, else the words
 * of the generated script, so `tools.mcp__docs__search` and
 * `tools["mcp__docs__" + name]` both name the `mcp__docs` namespace. The MCP
 * extension uses it to wait for the servers a call needs before it runs.
 */
export function snippetReach(snippet: Snippet, input: Record<string, unknown>): "all" | readonly string[] {
	const code = buildSnippetCode(snippet, input);
	return DISCOVERY_GLOBALS.test(code) ? "all" : (code.match(/\w+/g) ?? []);
}

/**
 * The error text for the model's call of a tool the turn does not have, when
 * that name is a loaded snippet whose tool is not registered (pi 1.11.0's
 * `ToolDefinition.directCallError`): pi would otherwise answer such a call
 * with a bare `Tool <name> not found` and the model retries blind. Undefined
 * for a name pi already handles — a tool in `loadout.declared`, a snippet
 * registered this session, or no snippet at all.
 */
export function missingSnippetError(
	toolName: string,
	status: SnippetStatus,
	loadout: ToolLoadout,
): string | undefined {
	if (loadout.declared.some((tool) => tool.name === toolName)) return undefined;
	if (status.registered.includes(toolName)) return undefined;
	const known = status.snippets.find((candidate) => candidate.name === toolName);
	if (!known) return undefined;

	const conflict = status.shadowed.find((entry) => entry.name === toolName);
	const issue = status.issues.find((entry) => entry.name === toolName);
	const reason =
		issue?.message ??
		(conflict
			? `"${toolName}" is shadowed by a higher-precedence snippet at ${conflict.path}`
			: known.enabled
				? "registration failed; see /snippet list"
				: "it is disabled in its pragma");
	return (
		`Tool "${toolName}" is the snippet at ${known.path}, but no tool is registered for it: ${reason}. ` +
		"Run /snippet list for details."
	);
}

export interface CreateSnippetToolOptions {
	/** The captured built-in codemode executor. */
	readonly executor: CodemodeExecutor;
	/** Defaults to `DEFAULT_MAX_NESTING_DEPTH`. */
	readonly maxNestingDepth?: number;
	/**
	 * pi 1.11.0 `directCallError`: the error text for the model's call of a
	 * tool the turn does not have, when that name is a loaded snippet whose
	 * tool is not registered (see `missingSnippetError`).
	 */
	readonly directCallError?: (toolName: string, loadout: ToolLoadout) => string | undefined;
}

/** The one-line prompt snippet derived from a description's first sentence. */
export function promptSnippetFromDescription(description: string): string {
	const firstLine = description.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
	const sentence = /^(.*?[.!?])(?:\s|$)/.exec(firstLine)?.[1];
	const snippet = sentence ?? firstLine;
	return snippet.length > 120 ? `${snippet.slice(0, 117)}...` : snippet;
}

/** Build the pi tool definition for one snippet. */
export function createSnippetTool(snippet: Snippet, options: CreateSnippetToolOptions): ToolDefinition {
	return {
		name: snippet.name,
		label: snippet.label,
		description: snippet.description,
		promptSnippet: promptSnippetFromDescription(snippet.description),
		...(snippet.promptGuidelines ? { promptGuidelines: [...snippet.promptGuidelines] } : {}),
		parameters: snippet.input as unknown as SnippetToolParameters,
		exposure: "direct",
		...(snippet.annotations ? { annotations: { ...snippet.annotations } } : {}),
		reachesTools: (input) => snippetReach(snippet, input),
		...(options.directCallError ? { directCallError: options.directCallError } : {}),
		execute: (toolCallId, params, signal, onUpdate, ctx) =>
			runSnippet({
				snippet,
				input: params,
				toolCallId,
				signal,
				onUpdate,
				ctx,
				executor: options.executor,
				...(options.maxNestingDepth !== undefined ? { maxNestingDepth: options.maxNestingDepth } : {}),
			}),
	};
}
