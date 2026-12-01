// @ts-check

// Rewrites the line breaks of the paragraphs that sentence-per-line reports.
// markdownlint-cli2 runs this package's copy of the rule with the project's
// configuration, and the rule passes its analysis back through a listener. A
// fix therefore follows the same sentences, abbreviations and disable
// comments as the report.
//
// A fix only changes whitespace. The space before a sentence start becomes a
// line break, and a line break inside a sentence becomes a space. The file is
// parsed again afterwards, and a paragraph whose fix changes the parse is
// left as it was.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { main } from "markdownlint-cli2";
import { createRule } from "./sentence-per-line.mjs";

/**
 * @typedef {import("./sentence-per-line.mjs").Analysis} Analysis
 * @typedef {Analysis["paragraphs"][number]} Paragraph
 * @typedef {import("markdownlint").MicromarkToken} Token
 * @typedef {{ lineNumber: number, detail: string }} Issue
 * @typedef {{ text: string, issues: Issue[] }} Outcome
 * @typedef {{ paragraphs: Paragraph[], analysis: Analysis, issues: Issue[] }} Plan
 */

const RULE = "sentence-per-line";

// A line that starts like this would open a new block, such as a list item,
// a heading, a fence, an HTML block, or a setext underline.
const BLOCK_START =
  /^(?:[-+*](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|#{1,6}(?:[ \t]|$)|[>|<]|`{3}|~{3}|=+[ \t]*$|-+[ \t]*$)/;

const CONTINUATION_PREFIX = /^[ \t>]*/;

// Two trailing spaces make a hard break, which a join would remove.
const TRAILING_BREAK = / {2,}$/;

/**
 * List markers become spaces, and blockquote markers stay.
 *
 * @param {string} prefix
 */
function continuationPrefix(prefix) {
  return prefix.replace(/[-+*]|\d{1,9}[.)]/g, (marker) =>
    " ".repeat(marker.length),
  );
}

/**
 * A cut is skipped when the text after it would start a new block.
 *
 * @param {string} content
 * @param {number[]} gaps
 */
function cut(content, gaps) {
  const pieces = [];
  let from = 0;
  for (const gap of [...gaps].sort((a, b) => a - b)) {
    if (gap < from || !/[ \t]/.test(content[gap] ?? "")) {
      continue;
    }
    let left = gap;
    while (left > from && /[ \t]/.test(content[left - 1])) {
      left -= 1;
    }
    let right = gap + 1;
    while (right < content.length && /[ \t]/.test(content[right])) {
      right += 1;
    }
    if (BLOCK_START.test(content.slice(right))) {
      continue;
    }
    pieces.push(content.slice(from, left));
    from = right;
  }
  pieces.push(content.slice(from));
  return pieces;
}

/**
 * A line break that a split adds takes the ending of the line it splits.
 *
 * @param {readonly string[]} lines all lines of the file
 * @param {readonly string[]} endings the line ending after each line
 * @param {number} offset the number of front matter lines, which token line
 *   numbers leave out
 * @param {Paragraph} paragraph
 */
function rewriteParagraph(lines, endings, offset, paragraph) {
  const first = paragraph.startLine + offset;
  const last = paragraph.endLine + offset;
  const newPrefix = continuationPrefix(
    lines[first - 1].slice(0, paragraph.startColumn - 1),
  );

  /** @type {Set<number>} */
  const joined = new Set();
  for (const { lineNumber, nextLineNumber } of paragraph.joins) {
    for (let number = lineNumber; number < nextLineNumber; number += 1) {
      if (!TRAILING_BREAK.test(lines[number + offset - 1])) {
        joined.add(number + offset);
      }
    }
  }

  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const outEndings = [];
  let current = "";
  for (let number = first; number <= last; number += 1) {
    const source = lines[number - 1];
    const prefixLength =
      number === first
        ? paragraph.startColumn - 1
        : (CONTINUATION_PREFIX.exec(source)?.[0].length ?? 0);
    const gaps = paragraph.splits
      .filter((split) => split.lineNumber + offset === number)
      .map((split) => split.gapColumn - 1 - prefixLength);
    const [head, ...rest] = cut(source.slice(prefixLength), gaps);

    if (joined.has(number - 1)) {
      current = `${current.trimEnd()} ${head}`;
    } else {
      if (number > first) {
        out.push(current);
        outEndings.push(endings[number - 2]);
      }
      current = source.slice(0, prefixLength) + head;
    }
    for (const piece of rest) {
      out.push(current);
      outEndings.push(endings[number - 1]);
      current = newPrefix + piece;
    }
  }
  out.push(current);
  outEndings.push(endings[last - 1]);
  return { "lines": out, "endings": outEndings };
}

/**
 * markdownlint counts columns without a leading byte order mark. The mark is
 * removed here and added back at the end.
 *
 * @param {string} text
 * @param {number} offset
 * @param {Paragraph[]} paragraphs
 */
function applyParagraphs(text, offset, paragraphs) {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const parts = text.slice(bom.length).split(/(\r?\n)/);
  const lines = parts.filter((_, index) => index % 2 === 0);
  const endings = [...parts.filter((_, index) => index % 2 === 1), ""];
  const sorted = [...paragraphs].sort((a, b) => b.startLine - a.startLine);
  for (const paragraph of sorted) {
    const start = paragraph.startLine + offset - 1;
    const count = paragraph.endLine - paragraph.startLine + 1;
    const rewritten = rewriteParagraph(lines, endings, offset, paragraph);
    lines.splice(start, count, ...rewritten.lines);
    endings.splice(start, count, ...rewritten.endings);
  }
  return bom + lines.map((line, index) => line + endings[index]).join("");
}

/**
 * Describes the parse without line breaks or indentation. Two texts that
 * differ only in where their lines break get the same description.
 *
 * @param {Token[]} tokens
 */
function signature(tokens) {
  /** @type {string[]} */
  const parts = [];
  /** @param {Token[]} children */
  const walk = (children) => {
    for (const token of children) {
      if (token.type === "lineEnding") {
        parts.push(" ");
      } else if (token.type.startsWith("hardBreak")) {
        parts.push("<br>");
      } else if (
        token.type === "blockQuotePrefix" ||
        token.type === "linePrefix" ||
        token.type === "listItemIndent"
      ) {
        continue;
      } else if (token.children.length === 0) {
        parts.push(token.text);
      } else {
        parts.push(`<${token.type}>`);
        walk(token.children);
        parts.push(`</${token.type}>`);
      }
    }
  };
  walk(tokens);
  return parts.join("").replace(/\s+/g, " ");
}

/** @param {string} file */
function posix(file) {
  return path.resolve(file).split(path.sep).join("/");
}

/**
 * Runs markdownlint-cli2 with the project's configuration and this package's
 * rule as the only custom rule. That copy of the rule carries the listener.
 *
 * @param {string} directory
 * @param {Parameters<typeof main>[0]} params
 */
async function runRule(directory, params) {
  /** @type {Map<string, Analysis>} */
  const analyses = new Map();
  /** @type {Map<string, Issue[]>} */
  const issues = new Map();
  /** @type {string[]} */
  const errors = [];

  await main({
    ...params,
    directory,
    "optionsOverride": {
      "customRules": [
        createRule((analysis) => analyses.set(analysis.name, analysis)),
      ],
      "fix": false,
      "outputFormatters": [
        [
          /** @type {import("markdownlint-cli2").OutputFormatter} */
          ({ results }) => {
            for (const result of results) {
              if (!result.ruleNames.includes(RULE)) {
                continue;
              }
              const file = posix(path.resolve(directory, result.fileName));
              const list = issues.get(file) ?? [];
              list.push({
                "lineNumber": result.lineNumber,
                "detail": result.errorDetail ?? result.ruleDescription,
              });
              issues.set(file, list);
            }
          },
        ],
      ],
    },
    "logMessage": () => {},
    "logError": (/** @type {string} */ message) => errors.push(message),
  });

  if (errors.length > 0) {
    throw new Error(errors.join("\n"));
  }
  return { analyses, issues };
}

/**
 * A path that does not exist is linted with the configuration of the
 * directory.
 *
 * @param {string} directory
 * @param {Map<string, string>} texts by absolute path
 */
async function lint(directory, texts) {
  /** @type {Record<string, string>} */
  const fileContents = {};
  /** @type {Record<string, string>} */
  const nonFileContents = {};
  for (const [file, text] of texts) {
    (existsSync(file) ? fileContents : nonFileContents)[posix(file)] = text;
  }
  const literals = Object.keys(fileContents).map((file) => `:${file}`);
  if (literals.length === 0 && Object.keys(nonFileContents).length === 0) {
    return { "analyses": new Map(), "issues": new Map() };
  }
  return runRule(directory, {
    "argv": ["--no-globs", ...literals],
    fileContents,
    nonFileContents,
  });
}

/**
 * Picks the paragraphs where no report is hidden by a disable comment.
 *
 * @param {Analysis} analysis
 * @param {Issue[]} issues
 */
function fixable(analysis, issues) {
  const reported = new Set(issues.map((issue) => issue.lineNumber));
  const offset = analysis.frontMatterLines;
  return analysis.paragraphs.filter((paragraph) =>
    [...paragraph.splits, ...paragraph.joins].every((found) =>
      reported.has(found.lineNumber + offset),
    ),
  );
}

/**
 * Fixes the given texts and returns each one with the reports that remain.
 * A text that the configuration ignores comes back unchanged.
 *
 * @param {string} directory where markdownlint-cli2 looks for configuration
 * @param {Map<string, string>} texts by path
 * @returns {Promise<Map<string, Outcome>>}
 */
export async function fixTexts(directory, texts) {
  const originals = new Map(
    [...texts].map(([file, text]) => [posix(file), text]),
  );
  const outcomes = await fixLinted(
    directory,
    originals,
    await lint(directory, originals),
  );

  return new Map(
    [...texts.keys()].map((file) => [
      file,
      /** @type {Outcome} */ (outcomes.get(posix(file))),
    ]),
  );
}

/**
 * Fixes the files that markdownlint-cli2 lints when it is given no file,
 * which are the ones the configuration's globs select.
 *
 * @param {string} directory
 * @returns {Promise<Map<string, Outcome>>} by absolute path
 */
export async function fixConfigured(directory) {
  const before = await runRule(directory, { "argv": [] });
  const originals = new Map(
    await Promise.all(
      [...before.analyses.keys()].map(
        async (file) =>
          /** @type {[string, string]} */ ([
            file,
            await readFile(file, "utf8"),
          ]),
      ),
    ),
  );
  return fixLinted(directory, originals, before);
}

/**
 * @param {string} directory
 * @param {Map<string, string>} originals by absolute POSIX path
 * @param {Awaited<ReturnType<typeof runRule>>} before the lint of originals
 * @returns {Promise<Map<string, Outcome>>}
 */
async function fixLinted(directory, originals, before) {
  /** @type {Map<string, Plan>} */
  const plans = new Map();
  /** @type {Map<string, string>} */
  const candidates = new Map();
  for (const [file, text] of originals) {
    const analysis = before.analyses.get(file);
    const issues = before.issues.get(file) ?? [];
    const paragraphs = analysis ? fixable(analysis, issues) : [];
    if (!analysis || paragraphs.length === 0) {
      continue;
    }
    const candidate = applyParagraphs(
      text,
      analysis.frontMatterLines,
      paragraphs,
    );
    if (candidate !== text) {
      plans.set(file, { paragraphs, analysis, issues });
      candidates.set(file, candidate);
    }
  }
  const after = await lint(directory, candidates);

  /** @type {Map<string, Outcome>} */
  const outcomes = new Map();
  for (const [file, text] of originals) {
    const plan = plans.get(file);
    const candidate = candidates.get(file);
    const checked = after.analyses.get(file);
    if (!plan || candidate === undefined || !checked) {
      outcomes.set(file, { text, "issues": before.issues.get(file) ?? [] });
    } else if (signature(checked.tokens) === signature(plan.analysis.tokens)) {
      outcomes.set(file, {
        "text": candidate,
        "issues": after.issues.get(file) ?? [],
      });
    } else {
      outcomes.set(file, await fixOneByOne(directory, file, text, plan));
    }
  }
  return outcomes;
}

/**
 * Keeps the paragraphs that leave the parse unchanged on their own. If they
 * change it together, the text stays as it was.
 *
 * @param {string} directory
 * @param {string} file
 * @param {string} text
 * @param {Plan} plan
 * @returns {Promise<Outcome>}
 */
async function fixOneByOne(directory, file, text, plan) {
  const { paragraphs, analysis, issues } = plan;
  const expected = signature(analysis.tokens);
  const offset = analysis.frontMatterLines;
  /** @param {Paragraph[]} chosen */
  const attempt = async (chosen) => {
    const candidate = applyParagraphs(text, offset, chosen);
    const result = await lint(directory, new Map([[file, candidate]]));
    const checked = result.analyses.get(file);
    return checked && signature(checked.tokens) === expected
      ? { "text": candidate, "issues": result.issues.get(file) ?? [] }
      : undefined;
  };

  const kept = [];
  for (const paragraph of paragraphs) {
    if (await attempt([paragraph])) {
      kept.push(paragraph);
    }
  }
  const combined = kept.length > 0 ? await attempt(kept) : undefined;
  if (combined) {
    return combined;
  }
  return { text, issues };
}
