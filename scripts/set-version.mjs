import { readFileSync, writeFileSync } from "node:fs";

const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const packages = ["web", "canvas-mcp"];

function read(relativePath) {
    const path = new URL(`../${relativePath}`, import.meta.url);
    const original = readFileSync(path, "utf8");
    const bom = original.startsWith("\uFEFF") ? "\uFEFF" : "";
    return { path, original, bom, text: original.slice(bom.length) };
}

function readPackage(relativePath, lockfile = false) {
    const file = read(relativePath);
    const data = JSON.parse(file.text);
    const entries = [[relativePath, data]];
    if (lockfile) entries.push([`${relativePath} (packages[""])`, data?.packages?.[""]]);
    for (const [label, entry] of entries) {
        if (typeof entry?.version !== "string") throw new Error(`Missing version: ${label}`);
    }
    return { ...file, relativePath, data, entries };
}

function readVersions() {
    const versionFile = read("VERSION");
    const version = versionFile.text.trim().replace(/^v/, "");
    if (!versionPattern.test(version)) throw new Error("VERSION must contain a version like v0.65.0");
    const jsonFiles = packages.flatMap((dir) => [readPackage(`${dir}/package.json`), readPackage(`${dir}/package-lock.json`, true)]);
    return { version, versionFile, jsonFiles };
}

function planPackageUpdate(file, version) {
    if (file.entries.every(([, entry]) => entry.version === version)) return file.original;
    const indent = file.text.match(/^([\t ]+)"/m)?.[1];
    const newline = file.text.includes("\r\n") ? "\r\n" : "\n";
    const trailing = file.text.match(/\s*$/)[0];
    const serialize = () => file.bom + JSON.stringify(file.data, null, indent).replaceAll("\n", newline) + trailing;
    // Refuse to reformat a manifest or lockfile as a side effect of bumping its version.
    if (serialize() !== file.original) throw new Error(`Cannot preserve JSON formatting: ${file.relativePath}`);
    for (const [, entry] of file.entries) entry.version = version;
    return serialize();
}

function main(args) {
    const [arg] = args;
    const check = arg === "--check";
    const target = arg?.replace(/^v/, "");
    if (args.length !== 1 || (!check && !versionPattern.test(target))) {
        throw new Error("Usage: node scripts/set-version.mjs <X.Y.Z | --check>");
    }
    const { version, versionFile, jsonFiles } = readVersions();
    if (!check) {
        const updates = jsonFiles.map((file) => [file, planPackageUpdate(file, target)]);
        updates.push([versionFile, versionFile.bom + versionFile.text.replace(/v?\d+\.\d+\.\d+/, `v${target}`)]);
        for (const [file, text] of updates) {
            if (text !== file.original) writeFileSync(file.path, text, "utf8");
        }
    }
    const expected = check ? version : target;
    const saved = check ? { version, jsonFiles } : readVersions();
    const mismatches = saved.jsonFiles.flatMap((file) => file.entries.filter(([, entry]) => entry.version !== expected).map(([label, entry]) => `${label}: ${entry.version}`));
    if (saved.version !== expected) mismatches.unshift(`VERSION: ${saved.version}`);
    if (mismatches.length) throw new Error(`Expected ${expected}; found ${mismatches.join(", ")}`);
    console.log(`Version synchronized: v${expected}`);
}

try {
    main(process.argv.slice(2));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
