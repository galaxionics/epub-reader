# Contributing to EPUB Reader

Thanks for your interest in contributing! This guide covers local setup, verification commands, and pull request expectations.

## Prerequisites (Windows)

- **Node.js** 24+
- **pnpm** 11+
- **Rust** (`stable-x86_64-pc-windows-msvc` via `rustup`)
- **Visual Studio C++ Build Tools** (MSVC + Windows SDK)
- **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 10/11)

## Local Setup

```powershell
git clone --recurse-submodules https://github.com/galaxionics/epub-reader.git
cd epub-reader
pnpm install
pnpm tauri dev
```

If you cloned without `--recurse-submodules`, initialize `foliate-js` with:

```powershell
git submodule update --init --recursive
```

## Verification Before Opening a PR

Please make sure all checks pass locally (the same checks run in GitHub Actions CI):

```powershell
pnpm exec tsc --noEmit
pnpm test
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml
```

## Core Design Principles

1. **Publisher-First EPUB Fidelity** — Never override book `font-family` or `line-height` with `!important`; never invert illustrations in dark mode; keep `<pre>` indentation intact with horizontal scroll.
2. **Non-Destructive Local Storage** — Never modify or delete user source files outside the app's managed library folder.
3. **Keep Dependencies Lean** — Avoid heavy runtime dependencies when native Web Platform / Rust stdlib APIs suffice.

## Pull Requests

- Keep each PR focused on a single bug fix or well-scoped improvement.
- Include unit tests for engine logic, state management, or Rust backend changes.
- Update [CHANGELOG.md](../CHANGELOG.md) when adding user-facing features or fixes.
