# markdownlint-rule-sentence-per-line

A [markdownlint](https://github.com/DavidAnson/markdownlint) custom rule that enforces strict semantic line breaks.
Each line has one full sentence, and a sentence never spans two lines.
Other semantic line break tools also allow a break at a clause boundary, which this rule forbids.

The package also has a `sentence-per-line` command that fixes most of what the rule reports, as [Fix](#fix) describes.

## Install

The package is not on the npm registry.
Install it from git, pinned to a tag:

```sh
npm install --save-dev github:teadatuntud/markdownlint-rule-sentence-per-line#v1.0.0
```

The rule reads micromark tokens, so it needs markdownlint 0.36 or later.
markdownlint-cli2 includes that version from 0.15.0.

## Configure

Name the package in `customRules` and turn the rule on in `.markdownlint-cli2.yaml`:

```yaml
customRules:
  - markdownlint-rule-sentence-per-line

config:
  sentence-per-line: true
```

markdownlint-cli2 looks for the package from the directory of its config file.
A global install of markdownlint-cli2 therefore still finds a rule installed in the project.

To turn the rule off for some files, use an override:

```yaml
overrides:
  - filter:
      - "CHANGELOG.md"
    combine: merge
    config:
      sentence-per-line: false
```

### Options

| Option          | Type       | Default | Effect                                                         |
| --------------- | ---------- | ------- | -------------------------------------------------------------- |
| `abbreviations` | `string[]` | `[]`    | Words whose full stop does not end a sentence, such as `"dr."` |

The configured words add to the built-in list, which is `e.g.`, `i.e.`, `etc.`, `vs.`, `cf.`, `al.`, `fig.`, and `no.`.
Matching ignores case.

```yaml
config:
  sentence-per-line:
    abbreviations: ["dr.", "prof."]
```

## What the rule reports

The rule checks every paragraph, including those in list items and blockquotes, and skips HTML blocks.
It reports a line for either of these two problems.

- "Second sentence starts on the same line" for a line that has a sentence end with more text after it.
- "Line ends mid-sentence" for a line before the last line of a paragraph that does not end at a sentence end.

The last line of a paragraph may end without a full stop, so a heading-like fragment is accepted there.

The rule splits sentences with the Unicode sentence rules, through `Intl.Segmenter`.
These do not count as sentence ends:

- abbreviations from the list above, initials such as `D. A.`, and ellipses
- a full stop followed by a lowercase word, as in `e.g. this`
- a full stop without a space after it, as in `2.0` and `.NET`
- full stops in code spans, link destinations, URLs, HTML tags, and images
- a full stop inside an open parenthesis or double quotation, even across a line break

A line that ends in a full stop, question mark, or exclamation mark ends its sentence, so the next line may start with a lowercase command name.
A line may also end mid-sentence when it ends with a backslash hard break, or when it has a single token such as a long URL or path.

## Known limits

- A sentence that ends in a listed abbreviation is missed when a second sentence follows it on the same line.
- A sentence that starts with a lowercase word or a digit in the middle of a line is read as the previous sentence continuing.
- A question mark or exclamation mark ends a sentence even when a lowercase word follows it, as in `view! macro`.
- A parenthesis with two sentences counts as one sentence, so a line break between them is reported.
- A lone straight quote, such as an inch mark, makes the rest of its paragraph count as quoted text, so every later line in the paragraph is reported as ending mid-sentence.
- A hard break made of two trailing spaces is not accepted, because it is invisible in the source.

## Fix

The `sentence-per-line` command rewrites the line breaks that the rule reports.
It needs markdownlint-cli2 0.24 or later, installed in the same project, because it lints through markdownlint-cli2's API.

It fixes the named files in place.
Without a file, it fixes the files that the configuration's globs select.
With `--stdin-filename`, it reads stdin and writes the fixed text to stdout, using the configuration for the given path.

```sh
npx sentence-per-line docs/guide.md
npx sentence-per-line
npx sentence-per-line --stdin-filename docs/guide.md < in.md > out.md
```

Run it from the directory that has `.markdownlint-cli2.yaml`, because markdownlint-cli2 looks for its configuration from there.
It uses the same abbreviations, overrides, ignores and disable comments as markdownlint-cli2.
It runs its own copy of the rule, whatever `customRules` names.

A fix only changes whitespace inside a paragraph.

- The whitespace before a sentence that starts mid-line becomes a line break, and the new line takes the paragraph's list indent and blockquote markers.
- A line break inside a sentence becomes a space.

The command leaves some reports for a manual fix, and prints them to stderr:

- a paragraph in which a disable comment hides one of the reports
- a split that would start a line with block syntax, such as `#`, `-`, `>` or `<`
- a join after two trailing spaces, which are a hard break
- a paragraph whose fix changes how the file parses, which the command checks by parsing the result

The fix shares the rule's [known limits](#known-limits).
A sentence that the rule misses is not split.
An abbreviation missing from the list gets a line break after it, as in `Mrs.`.
Add such words to `abbreviations`.
A lone straight quote joins the rest of its paragraph onto one line.

| Exit code | Meaning                                                  |
| --------- | -------------------------------------------------------- |
| 0         | No report remains, or the text came from stdin           |
| 1         | Reports remain after fixing files                        |
| 2         | An error, such as a configuration that does not load     |

A pre-commit hook can fix the staged files and stage the result, as in this [lefthook](https://github.com/evilmartians/lefthook) job:

```yaml
pre-commit:
  jobs:
    - name: sentence-per-line
      glob: "*.md"
      run: npx sentence-per-line {staged_files}
      stage_fixed: true
```

In Neovim, [conform.nvim](https://github.com/stevearc/conform.nvim) can run the command on save:

```lua
local util = require("conform.util")

require("conform").setup({
  formatters = {
    ["sentence-per-line"] = {
      command = util.from_node_modules("sentence-per-line"),
      args = { "--stdin-filename", "$FILENAME" },
      cwd = util.root_file({
        ".markdownlint-cli2.yaml",
        ".markdownlint-cli2.jsonc",
      }),
      require_cwd = true,
    },
  },
  formatters_by_ft = { markdown = { "sentence-per-line" } },
  format_on_save = { timeout_ms = 2000 },
})
```

One file takes about a second to fix, mostly while markdownlint-cli2 loads.
The timeout of 2000 ms leaves room for that.

## Develop

```sh
npm install
npm test
npm run lint
```

The fixtures in `test/fixtures/` mark every line the rule must report with the word `FLAGME`.
The comment at the top of `test/rule.test.mjs` describes how the test reads them.
`test/fix/` has the command's expected output for each fixture, and inputs of its own, which `test/fix.test.mjs` compares.

## Licence

The rule is released under the [MIT licence](LICENSE).
