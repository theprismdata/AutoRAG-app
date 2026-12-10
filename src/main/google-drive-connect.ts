import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { DriveConnectResult } from "../shared/settings-contract";

type ConnectDeps = {
	chooseClient: () => Promise<string | undefined>;
	configPath: () => string;
	isAvailable: () => boolean;
	run?: (args: string[], signal: AbortSignal) => Promise<boolean>;
};

/** Run the CLI shipped beside the library imported by main. OAuth URLs and child diagnostics stay private. */
function runLibrarian(args: string[], signal: AbortSignal): Promise<boolean> {
	const entry = createRequire(import.meta.url).resolve("@autorag/librarian");
	const cli = join(dirname(entry), "cli", "index.js");
	return new Promise((resolve) => {
		const child = spawn(process.execPath, [cli, ...args], {
			stdio: "ignore",
			env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
			windowsHide: true,
		});
		const stop = () => { child.kill(); };
		signal.addEventListener("abort", stop, { once: true });
		if (signal.aborted) stop();
		child.on("error", () => resolve(false));
		child.once("close", (code) => {
			signal.removeEventListener("abort", stop);
			resolve(code === 0);
		});
	});
}

export function createDriveConnection(deps: ConnectDeps) {
	let active: AbortController | undefined;
	return {
		cancel: () => active?.abort(),
		async connect(folder: unknown): Promise<DriveConnectResult> {
			if (active) return "busy";
			if (!deps.isAvailable() || (folder !== null &&
				(typeof folder !== "string" || folder === "root" || !/^[A-Za-z0-9_-]+$/.test(folder)))) return "failed";
			const controller = new AbortController();
			active = controller;
			try {
				const config = deps.configPath();
				const client = await deps.chooseClient();
				if (!client || controller.signal.aborted) return "cancelled";
				const args = ["connect", "google-drive", "--config", config, "--client-json", client];
				if (typeof folder === "string") args.push("--folder", folder);
				const timeout = AbortSignal.timeout(5 * 60_000);
				const signal = AbortSignal.any([controller.signal, timeout]);
				const ok = await (deps.run ?? runLibrarian)(args, signal);
				if (ok) return "connected"; // The CLI exits successfully only after it writes the config.
				if (timeout.aborted) return "timeout";
				return controller.signal.aborted ? "cancelled" : "failed";
			} catch {
				return "failed";
			} finally {
				active = undefined;
			}
		},
	};
}
