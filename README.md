# Portfolio

## Private archive

`/admin` manages the archive behind the portfolio. It supports seven record types,
Markdown preview, full-text search, tags, typed links and version history.

The first view is for finding records. Cards sit on a horizontal wheel, grouped
and colour-coded by type. Scroll, drag, use the arrow keys or the slider to
spin it, and use the type tabs to jump to a section. Search matches partial
words; filter by type, status and any number of tags. Press Enter in the search
box, or select the centred card, to open a record. Small screens and reduced
motion settings show a grouped card list instead. At most 1000 matching
records load at once.

**New record** and each card open the editor at `/admin/new` or
`/admin/records/<id>`. Search in **Link to record** to add a relationship.
Restoring an older version loads it into the editor; Save creates another
revision. Archiving keeps the record searchable. The public site uses
`/api/public` to read pinned revisions from PostgreSQL and approved images from
a private R2 bucket. The archive does not back up records. Keep independent
copies of important data.

### Publishing

Posts and projects have a **Publication details** section in the editor: the
public slug, publish date, image visibility, and for projects the section,
live demo URL, GitHub repository URL and display order; for posts the author,
categories, public tags, featured flag and SEO text. These settings are saved
and versioned with the record, and reach the public site only when you
publish.

Save a post or project with a summary, then select **Publish** and review what
will go live before confirming. Posts require Markdown content and appear
at `/blog/<slug>`. Choose public tags explicitly; archive relationships stay
private. Projects appear in Works in progress or the project showcase with
an HTTPS demo or GitHub repository. Project body text is private.

**Save** creates a working revision without replacing the live version.
**Republish** pins the reviewed revision and its saved settings without making
another copy of the content. The slug cannot change after first publishing.
The publication date is kept unless you change it; a future date hides the
item until then.
**Unpublish** returns the record to draft and withdraws public access, including
images not shared with another live record. Saving a non-public status also
withdraws the publication. The reserved slug, type and settings stay associated
with the record for future publication. Other record types and archived items
cannot be published.

For posts, use **Upload cover** or place the cursor in Markdown and choose
**Insert inline image**. Projects have **Upload project image**. Add alt text
and replace the inline description in brackets. Upload still JPEG, PNG or WebP files up to 5 MiB and 40 megapixels.
The API strips metadata, limits the longest edge to 2560 pixels and stores WebP
in private R2. Save the post, review the images, then publish. The public API
serves only images referenced by live publications. Removing an image and
republishing withdraws access unless another live publication uses it.
Uploads persist even if you discard the edit; revisions reference assets, not copies.

**Permanent deletion:** Set Status to `archived` and save (this withdraws a live
publication). Remove incoming links from other records first. Choose **Delete
permanently…**, type the saved title exactly, acknowledge that deletion cannot be
undone, then choose **Delete all revisions**. This removes the record, history,
tag associations, outgoing links and publication settings, freeing the slug.
Media and shared tags remain. Imported records retain only their Sanity source
identifiers and a deletion marker to prevent reimport; Sanity itself is unchanged.

### Local setup

Use Node 22 and a development PostgreSQL database. From the repository root:

```sh
npm ci
npm --prefix api ci
# For a new local database only:
createdb portfolio_archive
psql -v ON_ERROR_STOP=1 -d portfolio_archive -f api/migrations/001_archive.sql
psql -v ON_ERROR_STOP=1 -d portfolio_archive -f api/migrations/002_publications.sql
```

Set `DATABASE_URL` in the root `.env.local` (ignored by Git), or export it
in the shell. Use a development database; edits persist in that database.

```dotenv
DATABASE_URL=postgresql://localhost:5432/portfolio_archive
```

Run `npm run dev`, open `/admin` on the printed Vite URL (normally
`http://localhost:5173/admin`), and click **Sign in locally**. Vite serves
the portfolio and archive API together. Vite reloads changes in `api/src`
automatically. Restart after editing `api/dev.cjs` or changing database
settings. No Functions Core Tools or SWA CLI required.

Local sign-in emulates the owner for anyone on this computer. Only use it
on a trusted machine, never with production credentials or through a tunnel.
The deployed site still uses Azure's GitHub sign-in.

`npm --prefix api test` runs authorization checks. To also exercise transactions
and HTTP reads/writes, set `TEST_DATABASE_URL` to a separate disposable database
with both migrations applied. The tests insert records. Run `npm run build` for
the frontend.

### Provision Prisma Postgres and private Cloudflare R2

These resources live outside Azure. Use a Free Prisma workspace and
[create a workspace service token](https://www.prisma.io/docs/rest-api/getting-started).
[Activate R2](https://developers.cloudflare.com/r2/get-started/) in Cloudflare
and create a Cloudflare API token with **Workers R2 Storage Write** scoped to
that account. R2 Standard includes free usage but can bill for overages.

Set `PRISMA_SERVICE_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`
in your environment or an ignored `.env.local` file. Never use `VITE_` names,
the tracked `.env` file, or frontend settings for provisioning tokens.

```sh
node --env-file-if-exists=.env.local scripts/provision-archive.mjs
node --env-file-if-exists=.env.local scripts/provision-archive.mjs --apply
```

The first command checks both accounts without making changes. The second
creates the `portfolio-archive` project and default database in `us-east-1`
and the private `portfolio-archive-media` bucket if absent. Optionally set
`PRISMA_REGION` before first creation. Rerun after partial failures; existing
resources are not deleted or reconfigured. No Azure settings are changed.

Use Prisma Console's Connect dialog to create PostgreSQL credentials. Apply
each file in `api/migrations/` once in numeric order with `psql -v ON_ERROR_STOP=1 -f`
using direct connection settings. Use a dedicated **pooled** `postgresql://`
URL for the API, not a `prisma+postgres://` URL. Create separate S3 object
credentials scoped to this bucket. Do not give the
app either provisioning token.

### Sanity cutover

The site no longer reads Sanity. Keep `studio-portfolio` and the source
dataset intact for rollback. The importer reads publicly readable documents,
not private drafts or release versions. It retains the full source records in
`sanity_imports` keyed by project, dataset and document ID. Categories become
post metadata and searchable tags. Hidden projects remain private. Previously
visible projects, upcoming entries and eligible posts get a publication pinned
to revision 1. Future dates are not scheduled for automatic publication.

For an initial import, configure `VITE_SANITY_PROJECT_ID` and optionally
`VITE_SANITY_DATASET` (blog and upcoming only, default `production`). Keep
`DIRECT_DATABASE_URL`, `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`
and `R2_SECRET_ACCESS_KEY` in `.env.local`. Use write access to the private
bucket for import. Run from the root with the migrations applied:

```sh
npm --prefix api run build
node --env-file=.env --env-file=.env.local api/import-sanity.cjs
# Review the titles, visibility, slugs and images before committing:
node --env-file=.env --env-file=.env.local api/import-sanity.cjs --apply <reviewed-fingerprint>
```

The dry run rolls back SQL and does not write R2. The converter handles the
current plain paragraphs and JPEG; unsupported rich text or media stops the
import for review. Apply checks the fingerprint and verifies the R2 copy
before committing. R2 writes are not transactional: a failed run may leave an
unreferenced private object. Unchanged records are skipped; changed or removed
source revisions require manual reconciliation. Never use this as a live sync.

Before deploying `main`, set `DATABASE_URL` and the four `R2_` settings above
on the Static Web App. Check `/api/public/projects`,
the workstation image, a published article and its category page. If a
cutover fails, redeploy the prior Sanity-backed revision; do not drop archive
tables or delete source documents.

### Azure Static Web Apps

Use the integrated managed API only: the function trusts the platform-provided
client principal and must not be exposed as a standalone HTTP service.
The owner-only editor lives at `/admin`, but its API uses `/api/archive/*`
because Azure Functions reserves route templates beginning with `admin`.
The `/admin` page itself is public and holds no data: it reads `/.auth/me`,
sends signed-out visitors to GitHub sign-in and shows an access-denied page to
accounts without the `owner` role. `/api/archive/*` stays owner-only and
answers 401 or 403 without redirecting, so do not add a 401 `responseOverrides`
redirect or role-restrict `/admin` in `staticwebapp.config.json`.
Invite the owner's GitHub account with the `owner` role. After accepting, sign
in via `/.auth/login/github` and copy `clientPrincipal.userId` from `/.auth/me`
for `ARCHIVE_OWNER_ID` (not the GitHub username). Set `ARCHIVE_ORIGIN` to the
exact HTTPS site origin without a trailing slash and `DATABASE_URL` to a pooled
PostgreSQL URL in **server-side** application settings.

1. In Prisma Console, select the database, then **Connection strings > Create
   connection string**. Enable connection pooling and use this new URL for
   `DATABASE_URL`. Keep the direct migration URL out of Azure. [Prisma Postgres
   credentials](https://www.prisma.io/docs/postgres/database/connecting-to-your-database#access-and-permissions)
   are independently revocable but all have full database access. Keep unrelated
   data in a different database.
2. In Cloudflare **R2 > Manage API Tokens**, create a dedicated **Object Read &
   Write** token for the archive bucket only. Keep public access off. Use the
   S3 access key ID and secret (not the management API token) as `R2_ACCESS_KEY_ID`
   and `R2_SECRET_ACCESS_KEY`. Set `R2_ACCOUNT_ID` and `R2_BUCKET_NAME` too.
3. In Azure Portal, open the Static Web App's **Environment variables** and
   select **Production**. Save the five settings above plus `ARCHIVE_OWNER_ID`
   and `ARCHIVE_ORIGIN`. Do not add them to the deployment workflow. If staging
   values locally, use the ignored `.env.production.local` file.

Keep production settings out of preview environments. Never use `VITE_` for
these settings. Missing owner configuration denies access.

## React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
