// markdownlint-cli2 ships JavaScript without declaration files, and tsc does
// not read types from JavaScript inside node_modules. This declares the part
// of the package that fix.mjs uses.

declare module "markdownlint-cli2" {
  import type { LintError, Rule } from "markdownlint";

  export type LintResult = LintError & { fileName: string };

  export type OutputFormatter = (options: {
    results: LintResult[];
  }) => void | Promise<void>;

  export type Options = {
    customRules?: Rule[];
    fix?: boolean;
    outputFormatters?: [OutputFormatter, ...unknown[]][];
  };

  export function main(params: {
    directory?: string;
    argv?: string[];
    fileContents?: Record<string, string>;
    nonFileContents?: Record<string, string>;
    optionsOverride?: Options;
    logMessage?: (message: string) => void;
    logError?: (message: string) => void;
  }): Promise<number>;
}
