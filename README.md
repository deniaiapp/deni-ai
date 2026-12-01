# deni-ai (monorepo)

Trial monorepo for the Deni AI platform.

- `apps/web` — Deni AI web app
- `apps/support` — help center
- `services/run-worker` — Deni Run worker
- `packages/*` — shared workspace packages (db, billing, client-contract, ui,
  emails, i18n, ai, auth, run, disposable-email-domains)

Flixa (and its backend) lives in its own repository.

```bash
pnpm install
pnpm dev          # apps/web on http://localhost:3000
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build
```

See `AGENTS.md` for the layout and workspace rules.
