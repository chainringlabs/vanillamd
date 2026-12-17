# vanillamd

## Overview

Simple single-user WYSIWYG note-taking app. Notes are plain Markdown files on
disk organized in folders; edits autosave. No database, no inter-note linking,
no calendars — deliberately minimal. Delivered as one container with a mapped
volume for storage, intended to run behind Cloudflare Zero Trust (the app does
no auth of its own).

## Tech Stack

- Language: TypeScript (strict)
- Backend: Fastify (serves the API and the built SPA from one process)
- Frontend: React + Milkdown (Crepe) WYSIWYG editor, built with Vite
- Storage: the filesystem (`DATA_DIR`), no database
- Tooling: Biome (lint + format), Vitest, npm workspaces

## Commands

- `npm run dev` — server on :8080 + Vite dev server on :5173 (proxies `/api`)
- `npm run build` — build client then server
- `npm start` — run the built server (`server/dist/index.js`)
- `npm test` — server unit + HTTP integration tests (Vitest)
- `npm run lint` — Biome lint across the repo
- `npm run typecheck` — typecheck both workspaces
- `npm run format` / `npm run format:check` — Biome formatter

Run the full gate before pushing: `npm run lint && npm run typecheck && npm test && npm run build`.

## Architecture

- `server/src/paths.ts` — untrusted-path validation + containment check. The
  single source of truth for what paths are allowed. Touches no filesystem.
- `server/src/notes.ts` — `NoteService`: all file I/O, scoped to `DATA_DIR`,
  with symlink-escape defense and atomic writes.
- `server/src/hosts.ts` — the hostname allowlist (`ALLOWED_HOSTS` plus loopback)
  and the `Host`/`Origin` check that `app.ts` runs on every request.
- `server/src/routes.ts` — thin `/api` handlers; validation lives in NoteService.
- `server/src/app.ts` — Fastify wiring: helmet, error mapping, static SPA + fallback.
- `client/src/App.tsx` — orchestrates tree state, selection, autosave.
- `client/src/components/Editor.tsx` — note pane: title bar, `EditorToolbar`,
  and the editing surface (Crepe WYSIWYG or a raw-markdown textarea).
  Remounted per note via React `key`.
- `client/src/useCrepe.ts` — mounts Milkdown Crepe (uncontrolled) and exposes
  `run(action)` so the toolbar can drive it. URL sanitizer is wired here.
- `client/src/components/editorCommands.ts` — every toolbar action as a
  Milkdown `Ctx` function (headings, lists, tables, …). Toolbar is UI only.
- `client/src/components/Sidebar.tsx` / `TreeItem.tsx` — many-notes-style tree:
  chevrons, indent guides, per-row ⋮ menu; root actions under the ☰ menu.
- `client/src/useAutosave.ts` — debounced save; flushes on note switch / tab hide.
- `client/src/useViewport.ts` — `useMediaQuery` (phone breakpoint; sidebar
  becomes an overlay drawer) and `useVisualViewportVars` (mirrors the visual
  viewport into `--app-height`/`--app-top` so the iOS keyboard shrinks the
  editor instead of covering the toolbar). Phone styles live under the
  `max-width: 768px` and `hover: none` media queries in `styles.css`.
- `client/src/cleanMarkdown.ts` — copy-out form of a note: strips Milkdown's
  `<br />` empty-paragraph placeholders. Used by `CopyMarkdownButton` in the
  note header; never changes what is saved.

## Security rules (do not regress)

- Never trust a client path. Everything goes through `normalizeLogicalPath` +
  `resolveWithin` before any `fs` call. Note paths must end in `.md`.
- Do not follow symlinks out of `DATA_DIR`; keep them out of the tree.
- The app must not add its own auth/SSO — Cloudflare Zero Trust fronts it.
- Keep writes atomic (temp + rename).
- Serve a request only when its `Host` (and `Origin`, when present) is in the
  allowlist (`server/src/hosts.ts`). The check runs before every other hook; do
  not exempt a route from it or default it open.

## Environment Variables

`DATA_DIR`, `PORT`, `HOST`, `MAX_NOTE_BYTES`, `LOG_LEVEL`, `ALLOWED_HOSTS`. See `env.example`.
Copy it to `.env` for local dev (`.env` is gitignored; never commit it).

## Dependency notes

- `mise.toml` pins the exact Node version for local shells and for `ci.yml`;
  `mise.lock` holds its checksums. After changing the version, run
  `mise lock --platform linux-x64,macos-arm64` and commit both. Keep the major in
  step with the Node images in the `Dockerfile`.
- Every root `overrides` entry must be a `$name` reference to a root dependency
  (`katex` → `$katex` in `dependencies`, `postcss` → `$postcss` and `dompurify` →
  `$dompurify` in `devDependencies`), never a plain range. npm resolves `$name`
  against root devDependencies, optionalDependencies, dependencies, then
  peerDependencies (not workspace deps). Renovate then bumps the package as a
  normal dependency. A plain-range override breaks Renovate two ways: bumping
  the range emitted a lockfile with katex missing entirely (PR #40), and a
  lockfile-only bump that fits the range fails with npm `EOVERRIDE` ("conflicts
  with direct dependency"), shipping a PR whose lockfile is out of sync (PR #56).
  katex stays in `dependencies` because micromark-extension-math still pins
  ^0.16 and one copy must win.
- `glob` is a root dependency + `$glob` override for the same reason:
  `@fastify/static` 10.x pins glob ^13, whose minimatch 10 carries open
  advisories (GHSA-3g3m-2fjr-6pw4, GHSA-g3hv-75wg-m249, 2026-10-30), and
  Dependabot refuses to cross a parent's range. Drop both once
  `@fastify/static` accepts glob >=14 or stops depending on glob.
