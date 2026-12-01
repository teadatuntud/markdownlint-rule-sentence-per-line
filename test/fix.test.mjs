// @ts-check

// The fixer must turn each input into test/fix/<name>.fixed.md, and leave
// reports on exactly the lines in the cases table. Each test writes its own
// markdownlint-cli2 configuration into a temporary directory, because the
// fixer runs through markdownlint-cli2.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fixTexts } from "../fix.mjs";

const BIN = fileURLToPath(
  new URL("../bin/sentence-per-line.mjs", import.meta.url),
);

/** @param {string} file */
function fixture(file) {
  return readFile(new URL(file, import.meta.url), "utf8");
}

/**
 * @param {import("node:test").TestContext} t
 * @param {object} options markdownlint-cli2 options
 */
async function project(t, options) {
  const directory = await mkdtemp(path.join(tmpdir(), "sentence-per-line-"));
  t.after(() => rm(directory, { "recursive": true }));
  await writeFile(
    path.join(directory, ".markdownlint-cli2.jsonc"),
    JSON.stringify(options),
  );
  return directory;
}

/**
 * @param {string} directory
 * @param {string} name
 * @param {string} text
 */
async function fix(directory, name, text) {
  const file = path.join(directory, name);
  await writeFile(file, text);
  const outcomes = await fixTexts(directory, new Map([[file, text]]));
  const outcome = /** @type {import("../fix.mjs").Outcome} */ (
    outcomes.get(file)
  );
  return {
    "text": outcome.text,
    "lines": outcome.issues.map((issue) => issue.lineNumber),
  };
}

/** @type {Record<string, { config: unknown, remaining: number[] }>} */
const cases = {
  "fixtures/default.md": { "config": true, "remaining": [] },
  "fixtures/extra-abbreviations.md": {
    "config": { "abbreviations": ["dr.", "prof."] },
    "remaining": [],
  },
  // Two trailing spaces, which the rule does not accept as a hard break.
  "fixtures/limits.md": { "config": true, "remaining": [34] },
  // The same hard break, three splits that would start a new block, and a
  // paragraph whose fix would change the parse.
  "fix/containers.md": {
    "config": true,
    "remaining": [41, 46, 48, 50, 56],
  },
};

for (const [input, { config, remaining }] of Object.entries(cases)) {
  test(input, async (t) => {
    const directory = await project(t, {
      "config": { "default": false, "sentence-per-line": config },
    });
    const name = path.basename(input);
    const expected = await fixture(`fix/${name.replace(/\.md$/, ".fixed.md")}`);

    const fixed = await fix(directory, name, await fixture(input));
    assert.equal(fixed.text, expected);
    assert.deepEqual(fixed.lines, remaining);

    const again = await fix(directory, name, expected);
    assert.equal(again.text, expected, "a second run changes nothing");
  });
}

test("a paragraph with a disabled report stays as it is", async (t) => {
  const directory = await project(t, {
    "config": { "default": false, "sentence-per-line": true },
  });
  const text = [
    "One. <!-- markdownlint-disable-line sentence-per-line --> Two.",
    "Three. Four.",
    "",
    "Five. Six.",
    "",
  ].join("\n");
  const fixed = await fix(directory, "disabled.md", text);
  assert.equal(
    fixed.text,
    text.replace("Five. Six.", "Five.\nSix."),
    "only the paragraph without a disable comment changes",
  );
  assert.deepEqual(fixed.lines, [2]);
});

test("CRLF line endings stay CRLF", async (t) => {
  const directory = await project(t, {
    "config": { "default": false, "sentence-per-line": true },
  });
  const fixed = await fix(
    directory,
    "crlf.md",
    "One. Two.\r\nThe third\r\nsentence.\r\n",
  );
  assert.equal(fixed.text, "One.\r\nTwo.\r\nThe third sentence.\r\n");
});

test("each line keeps its own line ending", async (t) => {
  const directory = await project(t, {
    "config": { "default": false, "sentence-per-line": true },
  });
  const fixed = await fix(
    directory,
    "mixed.md",
    "Alpha.\r\nOne. Two.\nThe third\r\nsentence.\n",
  );
  assert.equal(fixed.text, "Alpha.\r\nOne.\nTwo.\nThe third sentence.\n");
});

test("a byte order mark stays and does not shift the first line", async (t) => {
  const directory = await project(t, {
    "config": { "default": false, "sentence-per-line": true },
  });
  const fixed = await fix(
    directory,
    "bom.md",
    "\uFEFFOne here. Two follows.\n",
  );
  assert.equal(fixed.text, "\uFEFFOne here.\nTwo follows.\n");
  assert.deepEqual(fixed.lines, []);
});

test("an ignored file or a disabled rule leaves the text alone", async (t) => {
  const directory = await project(t, {
    "ignores": ["ignored.md"],
    "config": { "default": false, "sentence-per-line": true },
    "overrides": [
      {
        "filter": ["off.md"],
        "combine": "merge",
        "config": { "sentence-per-line": false },
      },
    ],
  });
  for (const name of ["ignored.md", "off.md"]) {
    const fixed = await fix(directory, name, "One. Two.\n");
    assert.equal(fixed.text, "One. Two.\n", name);
    assert.deepEqual(fixed.lines, [], name);
  }
});

test("the bin fixes files in place and from stdin", async (t) => {
  const directory = await project(t, {
    "globs": ["*.md"],
    "config": { "default": false, "sentence-per-line": true },
  });
  /** @param {string[]} args @param {string} [input] */
  const run = (args, input) =>
    spawnSync(process.execPath, [BIN, ...args], {
      "cwd": directory,
      "encoding": "utf8",
      input,
    });
  const file = path.join(directory, "a.md");

  await writeFile(file, "One. Two.\n");
  const named = run(["a.md"]);
  assert.equal(named.status, 0, named.stderr);
  assert.equal(await readFile(file, "utf8"), "One.\nTwo.\n");

  await writeFile(file, "A pipe is 3 inches  \nwide. One. Two.\n");
  const globbed = run([]);
  assert.equal(globbed.status, 1);
  assert.equal(
    await readFile(file, "utf8"),
    "A pipe is 3 inches  \nwide.\nOne.\nTwo.\n",
  );
  assert.match(globbed.stderr, /^a\.md:1 sentence-per-line Line ends/);

  // With --stdin-filename the exit code stays 0 when reports remain. An
  // editor would otherwise discard the output.
  const piped = run(["--stdin-filename", "b.md"], "One. Two.\n");
  assert.equal(piped.status, 0, piped.stderr);
  assert.equal(piped.stdout, "One.\nTwo.\n");
});

test("the bin prints usage and exits with 2 on an error", async (t) => {
  const directory = await project(t, {
    "config": { "default": false, "sentence-per-line": true },
  });
  /** @param {string[]} args */
  const run = (args) =>
    spawnSync(process.execPath, [BIN, ...args], {
      "cwd": directory,
      "encoding": "utf8",
      "input": "",
    });

  const help = run(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage:/);

  const both = run(["--stdin-filename", "a.md", "b.md"]);
  assert.equal(both.status, 2);
  assert.match(both.stderr, /^Usage:/);

  const missing = run(["missing.md"]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /^sentence-per-line: .*missing\.md/);

  const unknown = run(["--unknown"]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /^sentence-per-line: /);
});
