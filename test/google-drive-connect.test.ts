import { describe, expect, it, vi } from "vitest";
import { createDriveConnection } from "../src/main/google-drive-connect";
import { evidenceSourceUrl, isLocalEvidenceSource } from "../src/renderer/src/state/evidence";

const config = "/test config.json";
const client = "/private/client.json";
function fixture() {
	const chooseClient = vi.fn(async (): Promise<string | undefined> => client);
	const run = vi.fn(async (_args: string[], _signal: AbortSignal) => true);
	return { chooseClient, run, flow: createDriveConnection({ configPath: () => config, chooseClient, isAvailable: () => true, run }) };
}

describe("Google Drive", () => {
	it.each([null, "Folder_1"])("runs the installed CLI against the app config with scope %s", async folder => {
		const { run, flow } = fixture();
		expect(await flow.connect(folder)).toBe("connected");
		expect(run.mock.calls[0]?.[0]).toEqual(["connect", "google-drive", "--config", config, "--client-json", client, ...(folder ? ["--folder", folder] : [])]);
	});

	it("rejects invalid IDs before opening a picker and retries after dismissal or a failed CLI", async () => {
		const { chooseClient, run, flow } = fixture();
		expect(await flow.connect("--folder bad")).toBe("failed");
		expect(chooseClient).not.toHaveBeenCalled();
		chooseClient.mockResolvedValueOnce(undefined);
		expect(await flow.connect(null)).toBe("cancelled");
		expect(run).not.toHaveBeenCalled();
		run.mockRejectedValueOnce(new Error("private child diagnostic"));
		expect(await flow.connect(null)).toBe("failed");
		expect(await flow.connect(null)).toBe("connected");
	});

	it("cancels the in-flight login and allows a fresh attempt", async () => {
		const { run, flow } = fixture();
		run.mockImplementationOnce((_args, signal) => new Promise(resolve => signal.addEventListener("abort", () => resolve(false))));
		const pending = flow.connect(null);
		expect(await flow.connect(null)).toBe("busy");
		flow.cancel();
		expect(await pending).toBe("cancelled");
		expect(await flow.connect(null)).toBe("connected");
	});

	it("opens a versioned Drive citation by its file ID", () => {
		const source = "/google-drive/folder_2/drive-files/File-1/versions/8/chunks/File-1-p2";
		expect(evidenceSourceUrl(source)).toBe("https://drive.google.com/open?id=File-1");
		expect(isLocalEvidenceSource(source)).toBe(false);
		expect(evidenceSourceUrl("/Users/me/Documents/drive-files/notes.xlsx")).toBeNull();
	});
});
