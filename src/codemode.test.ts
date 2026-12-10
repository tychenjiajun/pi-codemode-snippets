import { describe, expect, it, vi } from "vitest";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";

import { captureCodemodeExecutor } from "./codemode.ts";

function fakePi(registered: ToolDefinition[]): ExtensionAPI {
	return {
		registerTool: (tool: ToolDefinition) => registered.push(tool),
		appendEntry: () => {},
		getAllTools: () => [],
		getSettings: () => ({}),
		on: vi.fn(),
	} as unknown as ExtensionAPI;
}

describe("captureCodemodeExecutor", () => {
	it("captures the built-in codemode executor without registering a tool", () => {
		const registered: ToolDefinition[] = [];
		const pi = fakePi(registered);
		const executor = captureCodemodeExecutor(pi);
		expect(executor).toBeDefined();
		expect(typeof executor?.execute).toBe("function");
		// The facade swallows the registration, so the model's tool set is unchanged.
		expect(registered).toEqual([]);
		// Capturing an executor must not install a second codemode prompt hook.
		expect(pi.on).not.toHaveBeenCalled();
	});
});
