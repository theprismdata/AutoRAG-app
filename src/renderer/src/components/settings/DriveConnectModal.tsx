import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ModalActions, ModalShell } from "./SettingsKit";
import type { DriveConnectResult } from "../../../../shared/settings-contract";

export function DriveConnectModal({ onClose, onConnected }: {
	readonly onClose: () => void;
	readonly onConnected: () => Promise<void>;
}) {
	const { t } = useTranslation();
	const [specific, setSpecific] = useState(false);
	const [folder, setFolder] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<"failed" | "timeout" | "busy" | null>(null);
	const pending = useRef(false);
	useEffect(() => () => {
		if (pending.current) void window.autorag.settings.driveConnectCancel();
	}, []);

	async function connect() {
		if (pending.current) return;
		pending.current = true;
		setBusy(true);
		setError(null);
		try {
			const result: DriveConnectResult = await window.autorag.settings.driveConnect(specific ? folder.trim() : null);
			pending.current = false;
			if (result === "connected") await onConnected();
			else if (result !== "cancelled") setError(result);
		} catch {
			setError("failed");
		} finally {
			pending.current = false;
			setBusy(false);
		}
	}
	const valid = !specific || (/^[A-Za-z0-9_-]+$/.test(folder.trim()) && folder.trim() !== "root");
	return (
		<ModalShell onClose={onClose}>
			<h2>Google Drive</h2>
			<p>{t("settingsSources.drive.instructions")}</p>
			<label>{t("settingsSources.drive.scope")}
				<select className="linear-select" value={specific ? "folder" : "all"} disabled={busy} onChange={e => setSpecific(e.target.value === "folder")}>
					<option value="all">{t("settingsSources.drive.all")}</option>
					<option value="folder">{t("settingsSources.drive.folder")}</option>
				</select>
			</label>
			{specific && <label>{t("settingsSources.drive.folderId")}
				<input value={folder} disabled={busy} onChange={e => setFolder(e.target.value)} />
			</label>}
			{busy && <p role="status">{t("settingsSources.drive.waiting")}</p>}
			{error && <p role="alert">{t(`settingsSources.drive.${error}`)}</p>}
			<ModalActions>
				<button type="button" className="linear-btn" onClick={onClose}>{t("common.cancel")}</button>
				<button type="button" className="linear-btn settings-btn-primary" disabled={busy || !valid} onClick={() => void connect()}>{t("settingsSources.drive.choose")}</button>
			</ModalActions>
		</ModalShell>
	);
}
