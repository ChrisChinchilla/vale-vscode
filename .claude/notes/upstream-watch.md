# Upstream release watch

A weekly scheduled task reviews new `vale-cli/vale` and `vale-cli/vale-ls`
releases and records the last tags reviewed here. It pushes a branch and
notifies, but never opens a PR.

Last reviewed: Vale v3.29.0 (2026-12-01), vale-ls v0.6.0 (no new release).
`LSP_TAG` is v0.6.0, so nothing to bump.

## Review of Vale 3.27.0-3.29.0 (from commit history)
Needed no extension work (handled by the `vale` binary):
- `.yaml` rule files now load alongside `.yml`; the extension never filtered
  on the suffix.
- `IgnoredPaths` config key, `Lang`-driven language models downloaded on
  `sync`, tree-sitter grammars as WebAssembly, native reStructuredText,
  AsciiDoc, Markdoc, LaTeX and Typst reading, performance work.
- `vale ls-metrics` takes several paths; `src/cli.ts` still passes one.
Done: added `typst` and `markdoc` to the `vale.startOnLanguages` default.
Open (check release notes, not just commits): any new minimum-version
thresholds for `vale.valeCLI` features; whether the slimmer Docker image in
3.28/3.29 drops tools the Docker wrapper relies on.
