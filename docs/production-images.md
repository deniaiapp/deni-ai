# Production images

`.github/workflows/production-images.yml` builds the production images on GitHub Actions
and pushes them to ghcr.io; minidock only pulls and starts them.

| App (minidock service)          | Image                                        |
| ------------------------------- | -------------------------------------------- |
| `deni-ai` (deniai.app)          | `ghcr.io/deniaiapp/deni-ai-web:production`     |
| `support` (support.deniai.app)  | `ghcr.io/deniaiapp/deni-ai-support:production` |

A push to `master` builds the apps whose files changed since their published image (read
from its `org.opencontainers.image.revision` label), pushes `production` and
`sha-<commit>`, and calls the service's minidock webhook. A manual run on `master` builds
both. The workflow ends when minidock accepts the deployment: whether the new container
passed its health check is on the service's Deployments tab.

## Settings

Repository variables (Settings → Secrets and variables → Actions → Variables). Use the
values of the `deni-ai` app's Build-time Arguments in minidock:

| Variable                             | Without it                         |
| ------------------------------------ | ---------------------------------- |
| `NEXT_PUBLIC_BETTER_AUTH_URL`        | The build stops                    |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`     | The build stops                    |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | The build stops                    |
| `NEXT_PUBLIC_SENTRY_DSN`             | Warning: no browser error reports  |
| `SENTRY_ORG`, `SENTRY_PROJECT`       | Warning: no source maps in Sentry  |
| `NEXT_PUBLIC_BILLING_DISABLED`       | Optional                           |

Repository secrets:

| Secret                    | Value                                                                    |
| ------------------------- | ------------------------------------------------------------------------ |
| `SENTRY_AUTH_TOKEN`       | The `deni-ai` app's build secret; without it no source maps are uploaded |
| `MINIDOCK_DENI_AI_SECRET` | Webhook secret of `deni-ai` (its Deployments tab)                        |
| `MINIDOCK_SUPPORT_SECRET` | Webhook secret of `support` (its Deployments tab)                        |

After the switch, change a public value here and run the workflow by hand; the Build-time
Arguments in minidock are no longer used. Runtime variables stay in minidock.

## Switching over

Until a service's provider is changed, minidock keeps building it from git, and without the
webhook secrets the workflow deploys nothing. Do these in order:

1. Set the variables and `SENTRY_AUTH_TOKEN`. Leave the two `MINIDOCK_*` secrets unset.
2. Merge the workflow to `master`. Both images are built and pushed. The `Deploy` step must
   say that the webhook is reachable; if it warns instead, let `/hooks/*` of
   `minidock.deniai.app` through Cloudflare first.
3. Let the server pull them: either make both packages public (GitHub → Packages → Package
   settings; the images hold only the built app, whose source is public), or check that
   `MINIDOCK_GITHUB_TOKEN` can read packages.
4. In minidock, set the provider of `support` to **Docker** with the image above, press
   **Deploy** and open the site. Then do the same for `deni-ai`.
5. Set `MINIDOCK_SUPPORT_SECRET` and `MINIDOCK_DENI_AI_SECRET`.
6. Add a weekly schedule in minidock: `docker image prune --force --filter until=168h`.
   minidock does not delete pulled images, so replaced ones would fill the disk.

To go back, set the provider to **GitHub** again (branch `master`, build path `.`, the same
Dockerfile), press **Deploy** and delete the service's `MINIDOCK_*` secret.

## Rolling back a release

Use **Rollback** in minidock while the old image is on the server. For an older one, set the
service's image to `…:sha-<commit>` and press **Deploy**; set it back to `:production`
afterwards, or later releases will not go live.
