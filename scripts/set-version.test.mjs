import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const files = ["VERSION", "web/package.json", "web/package-lock.json", "canvas-mcp/package.json", "canvas-mcp/package-lock.json"];

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), "awesome-canvas-version-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const dir of ["scripts", "web", "canvas-mcp"]) mkdirSync(join(root, dir));
    for (const name of ["scripts/set-version.mjs", ...files]) copyFileSync(new URL(`../${name}`, import.meta.url), join(root, name));
    const read = (name) => readFileSync(join(root, name), "utf8");
    const run = (arg) => spawnSync(process.execPath, [join(root, "scripts", "set-version.mjs"), arg], { cwd: tmpdir(), encoding: "utf8" });
    return { root, read, run };
}

test("updates only the release version fields, preserving lockfile contents and line endings", (t) => {
    const { root, read, run } = fixture(t);
    const manifest = "web/package.json";
    writeFileSync(join(root, manifest), "\uFEFF" + read(manifest).replaceAll(/\r?\n/g, "\r\n"));
    const original = files.map(read);
    const current = original[0].trim().replace(/^v/, "");
    const target = current === "999.999.999" ? "999.999.998" : "999.999.999";
    const result = run(`v${target}`);
    assert.equal(result.status, 0, result.stderr);
    const check = run("--check");
    assert.equal(check.status, 0, check.stderr);
    assert.match(check.stdout, new RegExp(`v${target.replaceAll(".", "\\.")}`));
    assert.deepEqual(files.map((file, i) => i === 0 ? read(file).replace(target, current) : read(file).replace(new RegExp(`"version": "${target.replaceAll(".", "\\.")}"`, "g"), `"version": "${current}"`)), original);
});

test("check reports a mismatched lockfile and invalid input leaves all files untouched", (t) => {
    const { root, read, run } = fixture(t);
    const lock = "canvas-mcp/package-lock.json";
    writeFileSync(join(root, lock), read(lock).replace(/("version"\s*:\s*")[^"]+/, "$1999.0.0"));
    const original = files.map(read);
    const check = run("--check");
    assert.equal(check.status, 1);
    assert.match(check.stderr, /canvas-mcp\/package-lock\.json/);
    const invalid = run("latest");
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /Usage:/);
    assert.deepEqual(files.map(read), original);
});
