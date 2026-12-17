# Webnion Backend

The REST API behind the **[Webnion](https://webnion.com)** website and its admin panel. Built with Express 5,
TypeScript, Prisma 7 and MySQL 8, and deployed on Vercel.

![Node.js](https://img.shields.io/badge/Node.js-22+-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma)
![MySQL](https://img.shields.io/badge/MySQL-8-4479A1?logo=mysql&logoColor=white)
![Tests](https://img.shields.io/badge/tests-Vitest-6E9F18?logo=vitest&logoColor=white)

## The Webnion Platform

| Repository | Role |
| --- | --- |
| [webnionfrontend](https://github.com/webnion/webnionfrontend) | Public website and admin panel, Next.js on Vercel |
| **webnionbackend** (this one) | REST API, Express + Prisma + MySQL |
| [webnion_rag_agent](https://github.com/webnion/webnion_rag_agent) | AI service: chat assistant, blog writer, search index |

## Features

- **Content API** for services, projects, products, case studies, customer reviews, delivery stories, outcome cards,
  pricing plans, FAQs, team, client logos, technologies, hero backgrounds and the blog. Every text field is stored in
  English and Bangla; public reads return one language with `?locale=en|bn`.
- **Site settings**: brand, contact details, homepage sections, menus and footer, the pricing page, site options and
  overrides for any piece of website text.
- **Inquiries** from the contact form and the chat assistant, with a spam filter: blocked addresses, domains and words, a
  wait between messages from one address, link limits, throwaway inboxes, copied messages and a honeypot. Spam is dropped
  quietly; mistakes a real person can fix get a clear, coded error the website shows in their language.
- **Email notifications** for every inquiry, through an SMTP server set in the admin panel.
- **Uploads** of images and videos up to 300 MB. The file type is read from the file's own bytes, never its name, and
  files go to Cloudinary, Vercel Blob or the local disk.
- **AI features** through the [AI service](https://github.com/webnion/webnion_rag_agent): the site assistant (streamed),
  the admin assistant, AI Studio for blog posts, picture generation, a Pinecone search index and usage reports.
- **Accounts and audit**: admin and editor roles, JWT sign-in, and an activity log of every change and sign-in.

## Getting Started

Requires Node.js 22 or newer and Docker.

```bash
npm install
cp .env.example .env          # then set JWT_SECRET and ADMIN_PASSWORD
docker compose up -d          # MySQL on 127.0.0.1:3307
npm run db:deploy
npm run db:seed               # first admin account and starter content
npm run dev                   # http://localhost:5000
```

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | API with reload on change |
| `npm run build` / `npm start` | Compile and run the production build |
| `npm test` | Integration tests against a separate `webnion_test` database, created automatically |
| `npm run typecheck` | TypeScript check |
| `npm run db:migrate` | Create and apply a migration during development |
| `npm run db:deploy` | Apply migrations to a database |
| `npm run db:seed` | Fill empty tables. Never overwrites edits |
| `npm run media:migrate` | Move referenced local media to Cloudinary (preserves originals) |
| `npm run media:audit` | Read-only report of missing original local files, including both languages |
| `npm run media:restore -- /path/to/backup/uploads` | Preview recovery of missing original media; add `--apply` to copy |
| `npm run media:test` | Run standalone media storage regression tests |
| `npm run media:test-api` | Compile and test media audit/restore routes with database fixtures (generate Prisma client first) |

### Environment

See [.env.example](.env.example) for every variable with a short explanation. The essentials:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | `mysql://` address. Add `DATABASE_CA_CERT` for hosts with their own certificate authority, such as Aiven |
| `JWT_SECRET` | At least 32 random characters: `openssl rand -hex 32` |
| `CORS_ORIGINS` | The website's address, comma separated |
| `AI_SECRETS_KEY` | Encrypts passwords and keys saved in the admin panel. Changing it makes them unreadable |
| `AGENT_URL`, `AGENT_SHARED_SECRET` | The AI service and the secret both sides sign requests with |
| `CRON_SECRET` | Sent by Vercel Cron to the nightly search index check |

`.env` and `.env.*` files are ignored by git. Only `.env.example` is committed.

The SMTP server and Cloudinary can be set in `.env` (`SMTP_*`, `CLOUDINARY_*`), but they are normally set in the admin
panel under **Settings → Email & Storage**, which checks them before saving and stores passwords encrypted. Settings saved
there take priority.

## API

Base path: `/api/v1`. Staff requests send `Authorization: Bearer <token>`. Errors share one shape:
`{ success: false, message, code?, details?, errors? }`.

### Content

`/services`, `/projects`, `/products`, `/case-studies`, `/testimonials`, `/delivery-stories`, `/outcome-cards`,
`/pricing-plans`, `/faqs`, `/team`, `/clients`, `/technologies`, `/hero-backgrounds`

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/<resource>` | Public | Visible items in one language |
| GET | `/<resource>/all` | Staff | Every item in both languages |
| POST | `/<resource>` | Staff | Create |
| PATCH, DELETE | `/<resource>/:id` | Staff | Update, delete |

`/services/:slug`, `/projects/:slug` and `/case-studies/:slug` return one item with its full content. `/products` also
accepts `q`, `type`, `category`, `pricing` and `sort`. `GET /home` returns all homepage content in one response.

### Insights (Blog) and Pages

The website shows the blog as Insights. Posts carry an optional `category` (`{ en, bn }`).
`GET /blog-posts` (published, `?tag=`) and `GET /blog-posts/:slug` are public. Staff use `GET /blog-posts/all`,
`GET /blog-posts/id/:id`, `POST`, `PATCH /:id` and `DELETE /:id`. Drafts and posts with a future date stay hidden.

Custom pages such as Privacy Policy use the content routes on `/pages` (`GET /pages`, `/pages/all`, `POST`, `PATCH`,
`DELETE`) plus `GET /pages/:slug`. Addresses the website already uses are refused.

### Site and Leads

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/site-settings` | Public | Brand, contact, homepage, menus, options and text overrides |
| PATCH | `/site-settings` | Staff | Save any of them |
| GET | `/site-settings/status` | Staff | Whether emails can be sent |
| POST | `/inquiries` | Public, rate limited | Send an inquiry |
| GET | `/inquiries` | Staff | All inquiries |
| PATCH, DELETE | `/inquiries/:id` | Staff | Update the status, delete |
| POST | `/inquiries/:id/block` | Staff | Block the sender and delete their messages |
| GET, PUT | `/inquiries/spam-filter` | Staff | Spam rules and recently stopped messages |
| POST | `/uploads` | Staff | Upload an image or a video |
| GET | `/uploads/health` | Admin | List missing local originals and their references |
| POST | `/uploads/restore?path=/uploads/…` | Admin | Restore one referenced original, without overwriting (multipart file) |

### Accounts and Settings

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/auth/login` | Public, rate limited | Sign in |
| POST | `/auth/logout` | Staff | Sign out, recorded in the activity log |
| GET | `/auth/me` | Staff | The signed-in user |
| GET, POST, PATCH, DELETE | `/users` | Admin | Staff accounts |
| GET | `/activity-logs` | Admin | Changes and sign-ins, filterable |
| GET | `/integrations` | Admin | Email server and media storage, without secrets |
| PUT, DELETE | `/integrations/mail`, `/integrations/media` | Admin | Save after a live check, or remove |
| POST | `/integrations/mail/test`, `/integrations/media/test` | Admin | Send a test email, ping Cloudinary |

### AI

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/ai/public-config` | Public | Whether to show the chat, its greeting and suggestions |
| POST | `/ai/chat` | Public, rate limited, daily caps | Site assistant, streamed as Server-Sent Events |
| GET, POST | `/ai/admin-config`, `/ai/chat/admin` | Staff | Assistant in the admin panel |
| GET, PATCH | `/ai/settings` | Admin | Providers, models, encrypted keys, limits |
| POST | `/ai/settings/test` | Admin | Test a provider, model and key |
| GET | `/ai/usage?days=` | Admin | Requests, tokens, pictures and estimated cost per day |
| POST | `/ai/index/site-text`, `/ai/index/rebuild`, `/ai/index/search` | Admin | Search index |
| GET | `/ai/index/documents` | Admin | Records the assistant answers from |
| GET | `/ai/index/cron` | Vercel Cron | Nightly index check |
| GET, POST | `/ai/studio/*` | Staff | AI Studio: outline, write, pictures, translation |

## Security

- Helmet headers, a CORS allow-list, and rate limits on the API, sign-in, inquiries, chat and admin checks.
- Every input is validated with strict Zod schemas, so unknown fields are refused rather than stored.
- Passwords are hashed with bcrypt. Saved provider keys, the SMTP password and the Cloudinary secret are encrypted with
  AES-256-GCM, and only their last four characters are ever sent to the browser.
- Addresses typed in the admin panel (AI base URLs, the SMTP server) must be public servers, so they cannot reach internal
  systems.
- Requests to the AI service are signed with HMAC and refused if old, repeated or changed.

## Project Structure

```
src/
  app/
    config/        Validated environment
    lib/           Prisma client, mailer, Cloudinary, encryption, address checks
    middleware/    Auth, validation, rate limits, error handling, activity trail
    module/<x>/    Router, controller, service, validation and types per feature
    routes/        Mounts every module under /api/v1
    templates/     Email templates
    utils/         Shared helpers and the content factory
prisma/            Schema, migrations and seed
api/index.js       Vercel entry point
tests/             Vitest integration tests
```

## Deployment

### Hostinger VPS (one server for everything)

[deploy/hostinger](deploy/hostinger/README.md) sets up the website, the API, the AI service and MySQL on one Ubuntu
server behind Nginx with HTTPS, in one command, and updates it with another:

```bash
bash deploy/hostinger/setup-server.sh --domain example.com --api-domain api.example.com --email you@example.com
sudo bash deploy/hostinger/deploy.sh --pull
```

On a long-running server the API keeps a pool of 10 database connections (`DATABASE_CONNECTION_LIMIT`), stores uploads
in `UPLOAD_DIR`, and reaches the AI service at `http://127.0.0.1:8000`.

### Vercel

The API runs as one function, `api/index.js`, which loads the compiled `dist/app.js`. Routing, the region, the function
time limit and the nightly cron are in `vercel.json`.

```bash
vercel deploy --prod
```

- Set `DATABASE_URL` (add `?ssl-mode=REQUIRED` for TLS) and, for a host with its own certificate authority such as Aiven,
  `DATABASE_CA_CERT`. The connection is always verified.
- Each running copy holds at most `DATABASE_CONNECTION_LIMIT` connections (default 1), closes idle ones after 5 seconds,
  and MySQL drops any connection idle for 30 seconds. This keeps well inside small hosted plans while Vercel freezes idle
  functions.
- Also set `JWT_SECRET`, `CORS_ORIGINS`, `TRUST_PROXY_HOPS=1`, `AI_SECRETS_KEY` and, for AI, `AGENT_URL`,
  `AGENT_SHARED_SECRET` and `CRON_SECRET`. Do not set `NODE_ENV`; Vercel sets it at runtime.
- Run migrations from your machine: `DATABASE_URL=<mysql address> npm run db:deploy`, then `npm run db:seed` once.
- Without Cloudinary, uploads go to Vercel Blob (`BLOB_READ_WRITE_TOKEN`). Vercel limits a request body to 4.5 MB.
- `.vercelignore` keeps `.env` and `uploads/` out of the upload. The Vercel CLI does not read `.gitignore`, so keep it up
  to date.

### Uploads and Backups on a Server

Uploaded files live in the uploads folder when neither Cloudinary nor Vercel Blob is used. Keep it outside the app folder
with an absolute persistent `UPLOAD_DIR`. On production Node hosts a relative setting defaults to
`~/.webnion/uploads`, outside the release; surviving files from the old application folder are copied without overwriting.
An absolute `UPLOAD_DIR` that still points inside the application folder (for example `<app>/public/uploads` on Hostinger's
hPanel, which replaces that folder on every deploy) is treated the same way. The API logs `Uploads are saved in …` at
startup, and **Media Health** shows the folder in red when the next deploy would delete it. All of this needs
`NODE_ENV=production` on the server: without it the API keeps uploads in the application folder as on a developer's
machine, and Media Health says so in red.
Confirm that the hosting account keeps this directory across deployment. Allow large bodies in Nginx (`client_max_body_size 300m;`), and back it up together with
the database, which only stores paths to the files:

```bash
rsync -avz user@your-server:/var/www/webnion/uploads/ ./backup/uploads/
ssh user@your-server 'mysqldump --single-transaction webnion' > ./backup/webnion.sql
```

### Diagnose and Recover Missing Photos

In the admin panel, open **Email & Storage → Media Health → Check media**. The report lists missing local
originals with the records that reference them. It includes images and videos, both language versions,
brand and homepage settings, and AI articles and their picture plans. It does not check whether a remote
Cloudinary or Blob link has been deleted; those must be checked in the storage provider.

Use **Restore original** to upload the matching original file once, keeping every existing reference unchanged.
If there is a server backup containing the old uploads directory, recover the files together at the terminal:

```bash
npm run media:audit
npm run media:restore -- /absolute/path/to/backup/uploads
npm run media:restore -- /absolute/path/to/backup/uploads --apply
npm run media:audit
```

Do not seed the database or replace project images with unrelated pictures to fix this. If the original is
missing from every backup, upload the correct image to its record again. An AI-generated image can also
be remade manually if desired (this uses your AI account). The website cannot recreate an original
photograph from its filename. On Vercel, re-upload to Cloudinary or Blob because its filesystem is temporary.

### Moving Uploads to Cloudinary

```bash
npm run media:migrate -- --dry-run   # list what would move
npm run media:migrate                # move the files and update the database
```

Cloudinary credentials can be set in Email & Storage or environment settings. Existing local files are kept
as a backup. Missing files or failed uploads are reported and their saved links are kept. A concurrently edited
record is never overwritten; run the audit and migration again after resolving the issue.

## Contributing

- `npm run typecheck` and `npm test` pass before every push.
- Use `AppError` for expected failures and strict Zod schemas for input. Never put `.default()` in a schema that is also
  used with `.partial()`.
- Commit messages have a short summary line and a body explaining what changed and why.

## License

Proprietary. © Webnion. All rights reserved.
