// @ts-check

// Every sentence must start a line, and every line must start a sentence.
// A paragraph's last line may be a fragment.

/**
 * @typedef {import("markdownlint").MicromarkToken} Token
 * @typedef {import("markdownlint").RuleOnError} OnError
 */

// A full stop after these does not end a sentence, so a sentence that really
// ends in one is missed. Only list words that are rarely anything else.
const ABBREVIATIONS = new Set([
  "e.g.",
  "i.e.",
  "etc.",
  "vs.",
  "cf.",
  "al.",
  "fig.",
  "no.",
]);

const SENTENCES = new Intl.Segmenter("en", { "granularity": "sentence" });

const LINE_END = /[.?!]["'\u201d\u2019)\]]*$/;

// Masked so their punctuation does not count. The mask is upper case,
// because a lowercase word after a full stop continues the sentence.
const FILLED = new Set([
  "autolink",
  "codeText",
  "htmlText",
  "image",
  "literalAutolink",
  "mathText",
]);

const SKIPPED = new Set([
  "blockQuotePrefix",
  "gfmFootnoteCall",
  "linePrefix",
  "listItemIndent",
  "reference",
  "resource",
]);

/**
 * @typedef {{
 *   lineNumber: number,
 *   text: string,
 *   columns: number[],
 *   hardBreak: boolean,
 * }} Line
 */

/** @param {Token} paragraph */
function proseLines(paragraph) {
  /** @type {Line[]} */
  const lines = [];
  /** @type {Line} */
  let line;

  /** @param {number} lineNumber */
  const newLine = (lineNumber) => {
    line = { lineNumber, text: "", columns: [], hardBreak: false };
    lines.push(line);
  };
  newLine(paragraph.startLine);

  /**
   * @param {number} column
   * @param {string} text
   */
  const append = (column, text) => {
    line.text += text;
    for (let index = 0; index < text.length; index += 1) {
      line.columns.push(column + index);
    }
  };

  /** @param {Token[]} tokens */
  const walk = (tokens) => {
    for (const token of tokens) {
      if (token.type === "lineEnding") {
        newLine(line.lineNumber + 1);
      } else if (token.type === "hardBreakEscape") {
        // Only backslash breaks. Trailing spaces are invisible in the source.
        line.hardBreak = true;
      } else if (FILLED.has(token.type)) {
        token.text.split("\n").forEach((part, index) => {
          if (index > 0) {
            newLine(line.lineNumber + 1);
          }
          append(index === 0 ? token.startColumn : 1, "X".repeat(part.length));
        });
      } else if (
        SKIPPED.has(token.type) ||
        /(Marker|Sequence)$/.test(token.type)
      ) {
        continue;
      } else if (token.children.length > 0) {
        walk(token.children);
      } else {
        append(token.startColumn, token.text);
      }
    }
  };

  walk(paragraph.children);

  // A line may contain only markup, such as a footnote call.
  return lines.flatMap((line) => {
    const lead = line.text.search(/\S/);
    return lead === -1
      ? []
      : [
          {
            ...line,
            text: line.text.slice(lead),
            columns: line.columns.slice(lead),
          },
        ];
  });
}

// Skips HTML blocks, because the HTML decides how their text wraps.
/**
 * @param {Token[]} tokens
 * @returns {Generator<Token>}
 */
function* paragraphs(tokens) {
  for (const token of tokens) {
    if (token.type === "paragraph") {
      yield token;
    } else if (token.type !== "htmlFlow") {
      yield* paragraphs(token.children);
    }
  }
}

/**
 * @param {string} sentence
 * @param {Set<string>} abbreviations
 */
function endsInAbbreviation(sentence, abbreviations) {
  const text = sentence.trimEnd().replace(/["'\u201d\u2019)\]]+$/, "");
  if (!text.endsWith(".")) {
    return false;
  }

  const word = (/[A-Za-z.]+$/.exec(text) ?? [""])[0];
  // An initial is a lone capital, so the "O." that ends "I/O." is not one.
  const initial = /(?:^|[\s("\u201c])[A-Z]\.$/.test(text);

  return (
    word.endsWith("..") || abbreviations.has(word.toLowerCase()) || initial
  );
}

// Single quotes are skipped, because they double as apostrophes. A lone
// straight quote, such as an inch mark, joins the rest of the paragraph into
// one sentence, so the rule reports each later line. A wrong report is easier
// to spot than a missed one.
/** @param {string} sentence */
function leavesSpanOpen(sentence) {
  let brackets = 0;
  let quotes = 0;
  let straight = false;

  for (const character of sentence) {
    if (character === "(") {
      brackets += 1;
    } else if (character === ")") {
      brackets = Math.max(0, brackets - 1);
    } else if (character === "\u201c") {
      quotes += 1;
    } else if (character === "\u201d") {
      quotes = Math.max(0, quotes - 1);
    } else if (character === '"') {
      straight = !straight;
    }
  }

  return brackets > 0 || quotes > 0 || straight;
}

/**
 * @param {string} text
 * @param {number[]} lineStarts
 * @param {Set<string>} abbreviations
 */
function sentenceStarts(text, lineStarts, abbreviations) {
  const candidates = new Set();
  for (const { index } of SENTENCES.segment(text)) {
    // Segmenter also splits inside ".NET", so only take splits after spaces.
    if (/\s/.test(text[index - 1] ?? "")) {
      candidates.add(index);
    }
  }
  // Line-final punctuation always ends a sentence, even before a lowercase
  // command name.
  for (const first of lineStarts) {
    if (LINE_END.test(text.slice(0, first).trimEnd())) {
      candidates.add(first);
    }
  }

  const starts = [];
  let from = 0;
  for (const index of [...candidates].sort((a, b) => a - b)) {
    const sentence = text.slice(from, index);
    if (
      endsInAbbreviation(sentence, abbreviations) ||
      leavesSpanOpen(sentence)
    ) {
      continue;
    }
    starts.push(index);
    from = index;
  }

  return starts;
}

/**
 * @param {string} line
 * @param {number} from
 */
function snippet(line, from) {
  // Take closing quotes and emphasis too, so **"Done."** stays whole.
  const closers = /^[*_"'\u201d\u2019)\]]*/.exec(line.slice(from)) ?? [""];
  const end = from + closers[0].length;
  return line.slice(Math.max(0, end - 30), end).trimStart() || line.trim();
}

/**
 * `endColumn` is the source column of the previous sentence's last
 * character, and `gapColumn` is the column of the whitespace before the
 * next sentence.
 *
 * @typedef {{ lineNumber: number, endColumn: number, gapColumn: number }} Split
 */

/**
 * Lines with only markup may come between `lineNumber` and
 * `nextLineNumber`. A join covers every line break from one to the other.
 *
 * @typedef {{ lineNumber: number, nextLineNumber: number }} Join
 */

/**
 * @param {Line[]} lines
 * @param {Set<string>} abbreviations
 * @returns {{ splits: Split[], joins: Join[] }}
 */
function analyseParagraph(lines, abbreviations) {
  let text = "";
  /** @type {number[]} */
  const lineStarts = [];
  for (const line of lines) {
    text += text === "" ? "" : " ";
    lineStarts.push(text.length);
    text += line.text;
  }

  const starts = sentenceStarts(text, lineStarts, abbreviations);
  const startSet = new Set(starts);

  /** @type {Split[]} */
  const splits = [];
  for (const start of starts) {
    const index = lineStarts.findLastIndex((first) => first <= start);
    if (lineStarts[index] === start) {
      continue;
    }
    const { lineNumber, columns } = lines[index];
    const previousEnd = text.slice(0, start).trimEnd().length - 1;
    splits.push({
      lineNumber,
      "endColumn": columns[previousEnd - lineStarts[index]],
      // Never a line start, which keeps the whitespace before it on this line.
      "gapColumn": columns[start - 1 - lineStarts[index]],
    });
  }

  /** @type {Join[]} */
  const joins = [];
  lines.forEach((line, index) => {
    const next = lineStarts[index + 1];
    if (
      next === undefined ||
      startSet.has(next) ||
      line.hardBreak ||
      // A single word, such as a long URL, cannot be broken.
      !/\s/.test(line.text.trim())
    ) {
      return;
    }
    joins.push({
      "lineNumber": line.lineNumber,
      "nextLineNumber": lines[index + 1].lineNumber,
    });
  });

  return { splits, joins };
}

/**
 * @param {{ splits: Split[], joins: Join[] }} analysis
 * @param {readonly string[]} source
 * @param {OnError} onError
 */
function report({ splits, joins }, source, onError) {
  /** @type {Set<number>} */
  const reported = new Set();
  for (const { lineNumber, endColumn } of splits) {
    if (reported.has(lineNumber)) {
      continue;
    }
    reported.add(lineNumber);
    onError({
      lineNumber,
      "detail": "Second sentence starts on the same line",
      "context": snippet(source[lineNumber - 1], endColumn),
    });
  }

  for (const { lineNumber } of joins) {
    const sourceLine = source[lineNumber - 1];
    onError({
      lineNumber,
      "detail": "Line ends mid-sentence; break at sentence boundaries only",
      "context": snippet(sourceLine, sourceLine.trimEnd().length),
    });
  }
}

/**
 * Has one file's tokens and the paragraphs whose line breaks disagree with
 * their sentences. Line numbers leave out the front matter.
 *
 * @typedef {{
 *   name: string,
 *   frontMatterLines: number,
 *   tokens: Token[],
 *   paragraphs: {
 *     startLine: number,
 *     endLine: number,
 *     startColumn: number,
 *     splits: Split[],
 *     joins: Join[],
 *   }[],
 * }} Analysis
 */

/**
 * Builds the rule. The optional listener receives each file's analysis.
 *
 * @param {(analysis: Analysis) => void} [listener]
 * @returns {import("markdownlint").Rule}
 */
export function createRule(listener) {
  return {
    "names": ["sentence-per-line"],
    "description": "Each line has exactly one sentence",
    "information": new URL(
      "https://github.com/teadatuntud/markdownlint-rule-sentence-per-line#readme",
    ),
    "tags": ["whitespace", "prose"],
    "parser": "micromark",
    // fixInfo is left out, because joining two lines takes edits on both
    // lines for a single report. fix.mjs rewrites whole paragraphs instead.
    "function": (params, onError) => {
      /** @type {string[]} */
      const configured = params.config.abbreviations ?? [];
      const abbreviations = new Set([
        ...ABBREVIATIONS,
        ...configured.map((word) => word.toLowerCase()),
      ]);

      /** @type {Analysis["paragraphs"]} */
      const found = [];
      for (const paragraph of paragraphs(params.parsers.micromark.tokens)) {
        const analysis = analyseParagraph(proseLines(paragraph), abbreviations);
        report(analysis, params.lines, onError);
        if (analysis.splits.length > 0 || analysis.joins.length > 0) {
          const { startLine, endLine, startColumn } = paragraph;
          found.push({ startLine, endLine, startColumn, ...analysis });
        }
      }

      listener?.({
        "name": params.name,
        "frontMatterLines": params.frontMatterLines.length,
        "tokens": params.parsers.micromark.tokens,
        "paragraphs": found,
      });
    },
  };
}

export default createRule();
