# Threat model: vanillamd

<!-- threat-model-format: 1 -->

## System

vanillamd is a single-user note application. One Fastify process serves a JSON API under `/api` and the built
React and Milkdown client; notes are Markdown files in one directory (`DATA_DIR`) on a mapped volume. It ships as
one container image published to GHCR, running as the non-root uid 65532 with a read-only root filesystem. The
application does no authentication: it is deployed bound to localhost behind Cloudflare Zero Trust or an equivalent
authenticating proxy, single-tenant. Tests (`*.test.ts`), `.claude/`, `scripts/` and `docs/` do not ship.

## Principals

- P1 Network party: anyone who can send HTTP to the port without passing the proxy. Controls: every part of a
  request. Trusted for: nothing. In the intended deployment nobody is in this position (assumed).
- P2 Cross-site page: a page on another origin open in the user's browser. Controls: cross-origin requests that
  carry the user's proxy session; cannot read responses. Trusted for: nothing.
- P3 Content source: whoever wrote text that the user pastes into a note, or another tool that writes to the
  volume. Controls: note bodies and, on the volume, entry names, entry types and symlinks (assumed). Trusted for:
  nothing.
- P4 User: the one person the proxy lets through. Controls: all API input. Trusted for: reading, writing, moving
  and deleting anything under `DATA_DIR`. Not trusted to reach anything outside it.
- P5 Contributor: the author of a pull request, Renovate included. Controls: the content of the change. Trusted
  for: nothing until an owner merges.
- P6 Operator: sets the environment variables, the volume and the proxy. Trusted for: everything.

## Assets

- A1 Files outside `DATA_DIR` in the container or on the host: read, written, moved or deleted.
- A2 The notes: their confidentiality, integrity and availability.
- A3 The application's browser origin: script that runs there has the user's full access to the notes.
- A4 Availability of the service: sockets, memory and space on the volume.
- A5 The published image and the secrets of the pipeline (registry push, review and scanning keys).
- A6 The client address in the logs, the only record of who sent a request.

## Wanted

- W1 A read, write, move or delete outside `DATA_DIR`, through a path string, a symlink on the volume, or a race
  between a check and the filesystem call. Where: S2. Why: stated as the first security rule of the project.
- W2 Script execution in the application's origin from a note body or an entry name, including link and image
  URLs, raw HTML in Markdown, and any way around the content security policy. Where: S3, S1. Why: A3.
- W3 A cross-site request that changes or reads notes: a mutating route that needs no preflight, or a change that
  adds CORS headers. Where: S1. Why: the application has no CSRF token by design.
- W4 A state that the interface does not show: an entry that the API can create, fill or delete but the tree never
  lists, or a file outside the `.md` namespace. Where: S2. Why: read and write must agree on what exists.
- W5 Loss or corruption of a note: a write that is not atomic, a move that replaces an existing entry, a delete
  that removes more than the named entry. Where: S2. Why: A2.
- W6 Exhaustion of sockets, memory or the volume by one client: an unbounded body, request, recursion or total
  size. Where: S1, S2. Why: A4 (assumed priority).
- W7 A client address in the logs that the sender chose. Where: S1, S4. Why: A6.
- W8 A change that gives a pull request access to pipeline secrets, or alters the published image outside review:
  an unpinned action or base image, a widened permission, an install script that runs. Where: S5. Why: A5
  (assumed priority).

## Not wanted

- N1 The application has no authentication or authorization of its own.
  Reason: handled elsewhere, by the fronting proxy; the application must not add its own. Source: README
  "Security model", CLAUDE.md "Security rules".
- N2 The user (P4) can read, change or delete any note under `DATA_DIR`.
  Reason: trusted principal; the application is single-user. Source: README "Security model".
- N3 No CSRF token is issued.
  Reason: handled by the JSON and CORS posture of the routes. A way around that posture is W3 and is wanted.
  Source: comment on `registerRoutes` in `server/src/routes.ts`.
- N4 `style-src` allows `'unsafe-inline'`.
  Reason: accepted; the editor injects inline styles. Source: comment in `buildApp` in `server/src/app.ts`.
- N5 A weakness that only the operator's configuration causes, such as publishing the port directly or setting
  `TRUST_PROXY=true`.
  Reason: trusted principal. Source: README "Security model", comments in `server/src/config.ts`.

## Validation

- V1 A finding names the request (method, route, query or body), the principal that sends it, and the path from
  the handler in `server/src/routes.ts` to the filesystem call or the DOM sink.
- V2 A finding under W1 shows the input string and why `normalizeLogicalPath`, `resolveWithin` and
  `assertNoSymlinkEscape` each accept it, or the state of the volume and the window of the race that it needs.
- V3 A finding under W2 shows the Markdown or the entry name, the sink, and whether `script-src 'self'` stops the
  script. One that the policy stops is still reported, at lower severity (assumed).
- V4 A finding under W6 counts only if one request causes it, or one client within the rate limit (assumed).
- V5 Check with `npm test` (Vitest; tests sit beside the code as `*.test.ts`). The full gate is
  `npm run lint && npm run typecheck && npm test && npm run build`.

## Surfaces

### S1 HTTP API and static serving

- paths: `server/src/app.ts`, `server/src/routes.ts`, `server/src/index.ts`, `server/src/hosts.ts`
- reached by: P1, P2, P4
- input: method, URL, the `path` query parameter, the JSON fields `path`, `content`, `from` and `to`, and headers
  including `X-Forwarded-*` and `Content-Type`
- invariants:
  - I1 A handler passes client paths to `NoteService` and makes no filesystem call itself. Enforced:
    `server/src/routes.ts` `registerRoutes`.
  - I2 Every mutating route uses a method or a content type that forces a CORS preflight, and no response carries
    CORS headers. Enforced: `server/src/routes.ts` `registerRoutes`, `server/src/app.ts` `buildApp`.
  - I3 A response with status 500 or above carries no detail of the error. Enforced: `server/src/app.ts`
    `buildApp` (`setErrorHandler`).
  - I4 The body size, the request time, the number of sockets and the request rate of a client are bounded.
    Enforced: `server/src/app.ts` `buildApp`.
  - I5 Scripts load from the application's origin only, and objects from nowhere. Enforced: `server/src/app.ts`
    `buildApp` (helmet directives).
  - I6 A source map is never served. Enforced: `server/src/app.ts` `isSourceMapRequest`.
  - I24 A request is refused before any other hook when its `Host` header, or its `Origin` header when it has one,
    names a host outside the loopback names and `ALLOWED_HOSTS`. Enforced: `server/src/hosts.ts`
    `isAllowedRequest`, `server/src/app.ts` `buildApp`.
- sinks: calls into `NoteService`, static file serving and the `index.html` fallback, the request log

### S2 Path validation and file access

- paths: `server/src/paths.ts`, `server/src/notes.ts`
- reached by: P1, P2, P4 through S1; P3 through the content of the volume
- input: logical path strings and note content from requests; names, types and symlinks of entries on the volume
- invariants:
  - I7 Every public method of `NoteService` validates each client path with `normalizeLogicalPath` and resolves it
    with `safeAbsolute` before any filesystem call. Enforced: `server/src/notes.ts` `NoteService.safeAbsolute`,
    `server/src/paths.ts` `normalizeLogicalPath`, `resolveWithin`.
  - I8 The real path of the nearest existing ancestor of a target is inside the real root. Enforced:
    `server/src/notes.ts` `NoteService.assertNoSymlinkEscape`.
  - I9 No segment is `.` or `..`, starts with a dot, or holds a separator or a control character. Enforced:
    `server/src/paths.ts` `validateSegment`.
  - I10 A note is read, written, created and deleted only at a path that ends in `.md`; a move keeps a file in
    that namespace and a folder out of it. Enforced: `server/src/paths.ts` `assertMarkdownPath`,
    `server/src/notes.ts` `NoteService.move`.
  - I11 A note is written to a new temporary file inside the root and renamed over the target. Enforced:
    `server/src/notes.ts` `NoteService.atomicWrite`.
  - I12 A move fails when the destination exists. Enforced: `server/src/notes.ts` `publishMove`.
  - I13 The tree lists no symlink and no dot-prefixed entry, and stops at `MAX_DEPTH`. Enforced:
    `server/src/notes.ts` `NoteService.readDir`.
  - I14 The size of a note, the total stored bytes and the number of entries are bounded. Enforced:
    `server/src/notes.ts` `NoteService.assertWithinSizeLimit`, `NoteService.reserve`.
- sinks: `readFile`, `writeFile`, `rename`, `link`, `unlink`, `mkdir`, `rm` (recursive for a folder)

### S3 Note rendering in the client

- paths: `client/src/**`, `client/index.html`
- reached by: P3 through note bodies and entry names; P4
- input: Markdown text of a note, names of notes and folders, the JSON of API responses
- invariants:
  - I15 Every link `href` and image `src` in the document model has an allowed scheme (`http`, `https`, `mailto`,
    `tel`, `ftp`; `data:image/` for images only). Enforced: `client/src/urlSanitizerPlugin.ts` `sanitizeDocUrls`,
    `client/src/urlSafety.ts` `sanitizeUrl`, wired in `client/src/useCrepe.ts`.
  - I16 The client sends a path to the API only as an encoded query value or a JSON field. Enforced:
    `client/src/api.ts`.
- sinks: the editor's DOM (links, images, HTML nodes), the clipboard

### S4 Configuration

- paths: `server/src/config.ts`
- reached by: P6
- input: environment variables
- invariants:
  - I17 `X-Forwarded-*` is trusted only from the addresses in `TRUST_PROXY`; unset means nobody, and a hop count
    is refused at startup. Enforced: `server/src/config.ts` `parseTrustProxy`.
  - I18 A numeric setting that is not a positive integer stops startup. Enforced: `server/src/config.ts`
    `intFromEnv`.
- sinks: the Fastify options and the `NoteService` limits

### S5 Build and release

- paths: `Dockerfile`, `docker-compose.yml`, `.github/workflows/*.yml`, `.npmrc`, `renovate.json`,
  `package.json`, `package-lock.json`, `server/package.json`, `client/package.json`, `client/vite.config.ts`
- reached by: P5
- input: the content of a pull request: workflow files, dependency versions, base image references
- invariants:
  - I19 Every action, reusable workflow and base image is referenced by a commit or an image digest. Enforced:
    `.github/workflows/ci.yml`, `Dockerfile`.
  - I20 Every workflow starts with no permissions and grants them for each job. Enforced:
    `.github/workflows/ci.yml` (`permissions: {}`), and the same line in the other workflows.
  - I21 An npm install runs no dependency install script and resolves no version younger than seven days.
    Enforced: `.npmrc`.
  - I22 The runtime image runs as a non-root user. Enforced: `Dockerfile` (`USER 65532`).
  - I23 The client build emits no source map. Enforced: `client/vite.config.ts`.
- sinks: the published image, the pipeline's secrets, the registry

## Global invariants

- G1 No code outside `server/src/notes.ts` touches the data directory. Enforced: `server/src/notes.ts`
  `NoteService`.
