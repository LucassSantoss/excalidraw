# CLAUDE.md

## Project Structure

Excalidraw is a **monorepo** with a clear separation between the core library and the application:

- **`packages/excalidraw/`** - Main React component library published to npm as `@excalidraw/excalidraw`
- **`excalidraw-app/`** - Full-featured web application (excalidraw.com) that uses the library
- **`packages/`** - Core packages: `@excalidraw/common`, `@excalidraw/element`, `@excalidraw/history`, `@excalidraw/math`, `@excalidraw/utils`
- **`examples/`** - Integration examples (NextJS, browser script)
- **`excalidraw-app/notes-server/`** - Local notes API. To read or create notes programmatically, follow its `README.md`, and keep that file up to date when changing the API
- **`excalidraw-app/notes/`** - This fork's notes app (gallery, note editor, quick search), the app's entry point
- **`desktop/`** - The desktop app (Electron) for macOS, Windows and Linux, running the notes server; its own `pnpm --dir desktop install`

## Development Workflow

1. **Package Development**: Work in `packages/*` for editor features
2. **App Development**: Work in `excalidraw-app/` for app-specific features
3. **Testing**: Always run `pnpm test:update` before committing
4. **Type Safety**: Use `pnpm test:typecheck` to verify TypeScript

## This Fork

- Node 24 (the notes server uses `node:sqlite`); the GitHub workflows run on it too
- After pulling or merging upstream, run `pnpm install` (and `pnpm --dir desktop install`) before building: dependencies change
- Don't leave `packages/excalidraw/dist` around (e.g. after `build:esm` or size-limit) when running tests: some tests then import the built package and fail with a null `appState`
- The fork's changes to `packages/excalidraw` are listed in `README.md` ("Atualizar com o Excalidraw oficial"); keep that list current
- PR titles follow upstream's format, type and scope: `feat(app): …`, `fix(editor): …`, `ci(repo): …`

## Development Commands

```bash
pnpm test:typecheck  # TypeScript type checking
pnpm test:update     # Run all tests (with snapshot updates)
pnpm fix             # Auto-fix formatting and linting issues
```

## Architecture Notes

### Package System

- Uses pnpm workspaces for monorepo management
- Internal packages depend on each other via `workspace:*` and resolve to their sources through the `excalidraw-source` export condition (enabled in tsconfig, Vite, Vitest and the esbuild scripts); `publishConfig.exports` holds the published dist exports
- A package can't import itself by name: use relative imports inside a package
- Build system uses esbuild for packages, Vite for the app
- TypeScript throughout with strict configuration
