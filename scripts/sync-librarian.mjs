import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
// Local development can stage a prebuilt, API-compatible working tree (including uncommitted changes).
const local = process.env.DAZZI_LIBRARIAN_DIR;
const upstream = local ? resolve(local) : join(root, ".upstream", "autorag");
// What the app installs: the librarian as it would be published, without the clone's node_modules.
const staged = join(root, ".upstream", "librarian-package");
const installed = join(root, "node_modules", "@autorag", "librarian");
const remote = "https://github.com/Marker-Inc-Korea/AutoRAG.git";
// A release tag, or a full commit SHA while the librarian has no tag that carries what the app needs.
// v2.10.6 is the first release that pins MinSync 0.4.10+ and ships the `minsync serve` embedding daemon client.
const librarianRef = "v2.10.6";

function run(command, args, cwd = root) {
	const result = spawnSync(command, args, { cwd, stdio: "inherit" });
	if (result.error) throw result.error;
	if (result.status !== 0) process.exit(result.status ?? 1);
}

function headRevision() {
	const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: upstream, encoding: "utf8" });
	if (result.status !== 0) process.exit(result.status ?? 1);
	return result.stdout.trim();
}

const hadInstalled = existsSync(installed);
function preparePinnedRelease() {
	const hasClone = existsSync(join(upstream, ".git"));
	const previous = hasClone ? headRevision() : "";
	if (!hasClone) {
		mkdirSync(upstream, { recursive: true });
		run("git", ["init", "--quiet"], upstream);
		run("git", ["remote", "add", "origin", remote], upstream);
	}
	// `git fetch origin <ref>` takes a tag name and a commit SHA alike (GitHub serves any reachable SHA).
	run("git", ["fetch", "--depth", "1", "origin", librarianRef], upstream);
	run("git", ["checkout", "--detach", "FETCH_HEAD"], upstream);

	const revision = headRevision();

	if (previous !== revision || !existsSync(join(upstream, "dist", "index.js")) ||
		!existsSync(join(upstream, "dist", "index.d.ts")) || !existsSync(join(upstream, "node_modules"))) {
		run("bun", ["install", "--ignore-scripts"], upstream);
		run("bun", ["run", "build"], upstream);
	}
}

if (local) {
	for (const file of ["dist/index.js", "dist/core.js", "dist/index.d.ts", "dist/cli/index.js"]) {
		if (!existsSync(join(upstream, file))) throw new Error(`Build the local librarian first (missing ${file}).`);
	}
	const manifest = JSON.parse(readFileSync(join(upstream, "package.json"), "utf8"));
	const app = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	if (manifest.name !== "@autorag/librarian" ||
		manifest.dependencies["@earendil-works/pi-coding-agent"] !== app.dependencies["@earendil-works/pi-coding-agent"]) {
		throw new Error("The local librarian must use the app's pinned pi-coding-agent.");
	}
} else {
	preparePinnedRelease();
}

// A `file:` directory dependency is installed as a copy of the whole directory, node_modules
// included. Pointing it at the build clone gave node_modules/@autorag/librarian its own nested
// node_modules with a second @earendil-works/pi-*: two module instances, two provider
// registries (AutoRAG-app#225). So the app installs a staging directory holding only what
// `npm publish` would ship, and the package manager resolves the librarian's dependencies
// into the app's one node_modules, where pi is shared.
const manifest = JSON.parse(readFileSync(join(upstream, "package.json"), "utf8"));
const entries = [...new Set([...manifest.files, "LICENSE"])].filter((entry) => existsSync(join(upstream, entry)));
const { devDependencies: _devDependencies, scripts: _scripts, ...published } = manifest;
const packageJson = `${JSON.stringify(published, null, 2)}\n`;

// A branch switch (or a CLI-only rebuild) can move dist/index.js's timestamp backwards or leave it unchanged.
const digest = createHash("sha256").update(packageJson);
function hashTree(directory, relative) {
	for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
		const path = join(directory, entry.name);
		const name = join(relative, entry.name);
		if (entry.isDirectory()) hashTree(path, name);
		else digest.update(name).update("\0").update(readFileSync(path));
	}
}
for (const entry of entries) {
	const path = join(upstream, entry);
	if (statSync(path).isDirectory()) hashTree(path, entry);
	else digest.update(entry).update("\0").update(readFileSync(path));
}
const stamp = ".dazzi-build";
const version = digest.digest("hex");
function current(directory) {
	return existsSync(join(directory, stamp)) && readFileSync(join(directory, stamp), "utf8") === version &&
		existsSync(join(directory, "dist/index.js"));
}
if (!current(staged)) {
	rmSync(staged, { recursive: true, force: true });
	mkdirSync(staged, { recursive: true });
	for (const entry of entries) cpSync(join(upstream, entry), join(staged, entry), { recursive: true });
	writeFileSync(join(staged, "package.json"), packageJson);
	writeFileSync(join(staged, stamp), version);
}
// Bun installs a file dependency as a copy (and may hardlink individual files). Replace the
// published entries so identical semvers and older mtimes cannot leave the previous CLI installed.
if (hadInstalled && !current(installed)) {
	for (const entry of [...entries, "package.json", stamp]) {
		rmSync(join(installed, entry), { recursive: true, force: true });
		cpSync(join(staged, entry), join(installed, entry), { recursive: true });
	}
}
console.log(`[sync-librarian] ${local ? "local" : librarianRef} ${manifest.version} ${version.slice(0, 12)}`);
