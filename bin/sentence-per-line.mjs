#!/usr/bin/env node
// @ts-check

// Fixes the line breaks that sentence-per-line reports, in place or from
// stdin to stdout. Run it from the directory that has the markdownlint-cli2
// configuration.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { text } from "node:stream/consumers";
import { fixConfigured, fixTexts } from "../fix.mjs";

const USAGE = `Usage:
  sentence-per-line [file ...]
  sentence-per-line --stdin-filename <file> < input > output

Fixes the files in place. Without a file, it fixes the files that the
markdownlint-cli2 configuration's globs select. With --stdin-filename, it
reads stdin and writes the fixed text to stdout, using the configuration for
the given path.

Reports the command cannot fix go to stderr. The exit code is 1 when any remain
after fixing files, and 2 on an error. Reading stdin exits with 0 unless an
error occurs. An editor would otherwise discard the output.`;

/**
 * @param {string} file
 * @param {{ lineNumber: number, detail: string }[]} issues
 */
function printIssues(file, issues) {
  const name = path.relative(process.cwd(), file) || file;
  for (const { lineNumber, detail } of issues) {
    process.stderr.write(`${name}:${lineNumber} sentence-per-line ${detail}\n`);
  }
}

async function run() {
  const { values, positionals } = parseArgs({
    "allowPositionals": true,
    "options": {
      "stdin-filename": { "type": "string" },
      "help": { "type": "boolean", "short": "h" },
    },
  });
  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }

  const directory = process.cwd();
  const stdinFile = values["stdin-filename"];
  if (stdinFile !== undefined) {
    if (positionals.length > 0) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    const file = path.resolve(stdinFile);
    const outcomes = await fixTexts(
      directory,
      new Map([[file, await text(process.stdin)]]),
    );
    const outcome = outcomes.get(file);
    if (outcome) {
      process.stdout.write(outcome.text);
      printIssues(file, outcome.issues);
    }
    return 0;
  }

  /** @type {Map<string, string>} */
  const texts = new Map();
  for (const file of positionals) {
    const resolved = path.resolve(file);
    texts.set(resolved, await readFile(resolved, "utf8"));
  }
  const outcomes =
    texts.size > 0
      ? await fixTexts(directory, texts)
      : await fixConfigured(directory);

  let remaining = 0;
  for (const [file, outcome] of outcomes) {
    const original = texts.get(file) ?? (await readFile(file, "utf8"));
    if (outcome.text !== original) {
      await writeFile(file, outcome.text);
    }
    printIssues(file, outcome.issues);
    remaining += outcome.issues.length;
  }
  return remaining > 0 ? 1 : 0;
}

try {
  process.exitCode = await run();
} catch (error) {
  process.stderr.write(
    `sentence-per-line: ${error instanceof Error ? error.message : error}\n`,
  );
  process.exitCode = 2;
}
