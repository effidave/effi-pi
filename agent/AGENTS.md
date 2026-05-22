# AGENTS.md — global context for pi sessions on this machine

## Pi Session Format

FYI:
- Session files live at `C:\Users\DavidSant\.pi\agent\sessions`.
- Session files are JSONL and contain message entries, model changes, thinking-level changes, labels, compactions, branch summaries, and extension entries. A single session file may be several MB in size.
- For parsers, extensions, SDK usage, and the full SessionManager API, see [Session Format](session-format.md).

## Pi Extension Information

FYI:
- Documentation for building and maintaining extensions for pi C:\Users\DavidSant\npm-global\node_modules\@earendil-works\pi-coding-agent\docs\extensions.md

## Environment

FYI:
- **os**: You are working on Windows 11.
- **bash**: bash (Git Bash / MSYS) is the default for the `bash` tool. PowerShell available where needed.
- **home directory**: `C:\Users\DavidSant\` (Windows) ≡ `/c/Users/DavidSant/` (msys bash) ≡ `~/` (universal).
- **pi config**: `~/.pi/agent/` (extensions, skills, settings).
- **filepaths and escape characters**: any command which ends in `\"` will be interpreted by Windows as an escaped quote, for example:
```
$ ls "C:\Users\DavidSant\npm-global\node_modules\@earendil-works\pi-coding-agent\examples\extensions\"

/usr/bin/bash: -c: line 1: unexpected EOF while looking for matching `"'
```
