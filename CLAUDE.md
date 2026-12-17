# Webnion Backend

REST API for the Webnion website: Express 5, TypeScript (ESM), Prisma 7, MySQL 8, Zod.

## Commands

```bash
docker compose up -d     # MySQL on 127.0.0.1:3307
npm run dev              # API on :5000 with reload
npm test                 # Integration tests against the separate webnion_test database
npm run typecheck
npm run build && npm start
npm run db:migrate       # Create and apply a migration in development
npm run db:deploy        # Apply migrations in production
npm run db:seed          # Fills only empty tables, never overwrites edits
```

## Layout

```
src/app/config       Validated environment
src/app/interfaces   Shared types
src/app/lib          Prisma client, mailer
src/app/middleware   auth, validateRequest, rate limits, error handling
src/app/module/<x>   <x>.router/controller/service/interface/validation.ts
src/app/routes       Mounts every module under /api/v1
src/app/templates    Email templates
src/app/utils        catchAsync, sendResponse, content factories, validators
```

## Conventions

- Imports use the `.js` extension (NodeNext ESM). The Prisma client is generated to `src/generated/prisma` and is not committed.
- Translated fields are JSON `{ en, bn }`. Public reads take `?locale=` and return flat strings via `pickText`.
- Content modules (service, project, case-study, testimonial, delivery-story, outcome-card, pricing, faq, team, client) use the factories in
  `utils/content.ts`. A new content type needs its model, a localizer and a Zod schema.
- Throw `AppError` for expected failures. Zod and Prisma errors are mapped in `globalErrorHandler`.
- Input schemas use `z.strictObject`, so unknown fields are rejected rather than written to the database.
- Never put `.default()` in a schema that is also `.partial()`: it overwrites stored values on PATCH. Let the database supply defaults.
- Clear a nullable Json column with `nullableJson`. Prisma rejects a plain null there.
- MySQL: a plain `String` is VARCHAR(191). Give longer text `@db.Text` or `@db.VarChar(n)`, and URLs `@db.VarChar(2048)`. Text comparisons
  ignore case by default, so Prisma's `mode: 'insensitive'` does not exist here. The client connects through `@prisma/adapter-mariadb`.
- Connections (`lib/databaseConfig.ts`, `lib/prisma.ts`): Aiven's free plan allows 46 connections and Vercel freezes a function after it
  answers, so each function holds one connection, the pool drops idle ones after 5 seconds with `attachDatabasePool` keeping the
  function awake that long, and every session tells MySQL to drop it after 30 idle seconds. Do not raise these without a bigger plan:
  with the driver's defaults a burst of requests filled the server and the API could not connect for minutes.
- Site settings (`module/site-setting`) hold one JSON row per key: contact, images, brand, homepage, navigation, options, languages
  and text. `contact.tradeLicense` and `contact.dbid` (Digital Business ID) are the registration numbers in the website's
  footer (empty hides them). `languages` maps the website's page
  names (`home`, `portfolio`…, `page:<slug>` for a custom page) to `en` / `bn` (the language it opens in, with the
  language button), `both` (Auto, with the button) or `en-only` / `bn-only` (one language, button hidden); a page not listed is Auto.
  Anything never saved is left out and the website uses its built-in value. Links in navigation are checked to be `/page`, `#section`
  or `https://`. `navigation.offered` lists the new pages the website has already added to a saved menu. Inquiry emails go to `options.inquiryEmails`, or `INQUIRY_NOTIFY_TO` until set.
- AI (`module/ai`): settings live in `ai_settings` (row `main`), with provider, Pinecone and LangSmith keys encrypted by
  `lib/secrets.ts` (AES-256-GCM, `AI_SECRETS_KEY`, slot name bound in). Keys never leave the API except inside signed
  requests to the Python AI service (`lib/agent.ts`, HMAC with `AGENT_SHARED_SECRET`); the browser sees `hasKey` and the
  last four characters only. Base addresses pass `lib/safeUrl.ts` (public https only). Public chat (`POST /ai/chat`) is
  rate limited per minute, per visitor per day (hashed IP in `ai_visitor_usage`) and per day overall, and streams SSE.
  Chat proposes inquiries; the visitor sends them through `POST /inquiries` with `source: 'chat'`. Usage per day is in
  `ai_usage`. Content changes update the search index in the background (`middleware/aiIndexSync.ts`), and Vercel Cron
  runs `GET /ai/index/cron` nightly with `CRON_SECRET`. Without Pinecone the assistant searches the records by keyword.
- AI Studio's steps are plain functions in `ai.studio.ts` (`makeOutline`, `writeDraft`, `makePicture`, `translatePost`); the
  routes stream their progress, and Auto Posting calls them directly. Each picture is about one person, dealt from a shuffled
  deck of five men and five women kept in the `pictureDeck` settings row (`ai.people.ts`), so they appear equally often in a
  random order. The cover gets a headline set on it by the AI service (`overlay` on `/v1/images`, in the brand colour).
  The default picture style (`pictureStyle`) names no light or colours: the AI service draws a different look for each post.
  Without a chosen category the writer picks one in use or names a new one (`categories` sent to the agent).
  `replanPictures` (`POST /ai/studio/posts/:id/pictures/plan`) gives a post already written a new picture plan in today's art
  direction from its title and sections (`/v1/blog/pictures` on the agent), takes out the old plan's pictures and any whose file
  is gone, and the website then makes each with `/picture`. `postsMissingPictures` (`GET /ai/studio/pictures/missing`) lists
  posts whose cover or pictures are missing from `UPLOAD_DIR`. Auto Posting signs its posts with the website's name.
- Auto Posting (`ai.autopost.ts`, `/ai/autopost`, the team): topics in `blog_topics` (ticked = `selected`, status waiting,
  running, done or failed) and the schedule in the `autoPost` settings row (on/off, hours apart, length, pictures, next run).
  A tick every minute (`AutoPost.startTimer`, started in `server.ts`, not on Vercel or in tests) takes the first ticked
  waiting topic when a post is due, claims it with a conditional update, and runs outline, article, pictures, Bangla and
  publish; the next post is due an interval after this one started. A failed picture is left out; any other failure keeps the
  draft and marks the topic failed, except the daily limit, which puts it back in the queue. A topic still running after 45
  minutes (a restart) is failed. Post now (`POST /ai/autopost/run`, `postNow`) writes the next ticked topic at once, with the
  schedule on or off; with it on, the next post moves to an interval after this one. Hosts without a long-running process call `GET /ai/autopost/cron` with `CRON_SECRET`, which
  waits for the post.
- Blog (`module/blog-post`): drafts are hidden; publishing sets `publishedAt`, and a future date schedules the post.
  Bangla fields are optional and fall back to English. AI Studio saves drafts with `aiGenerated` and the picture plan in
  `aiMeta`; pictures and the Bangla version are separate requests to stay inside Vercel's five minutes.
- Inquiries (`module/inquiry`): `inquiry.spam.ts` screens every message before it is stored. Spam (blocked address or domain,
  blocked word, a link in the name, the same text from another sender within a day, the honeypot) gets the normal 201 and is
  only noted in the `spamLog` row; a throwaway inbox, too many links or a second message from one address inside the
  cooldown is refused with an `AppError` `code` (`DISPOSABLE_EMAIL`, `TOO_MANY_LINKS`, `INQUIRY_COOLDOWN`) so the site can
  word it in both languages. The rules live in the `spamFilter` row, which `GET /site-settings` never returns; admins use
  `/inquiries/spam-filter`, and `POST /inquiries/:id/block` blocks a sender and deletes their messages.
- Email & Storage (`module/integration`, `/integrations`, admins only): the SMTP server and Cloudinary are set in the admin
  panel and kept in the `mailServer` and `mediaStorage` rows, which `GET /site-settings` never returns. Passwords use
  `lib/secrets.ts` like the AI keys. Each is saved only after the server accepts it (`verify()` / `api.ping()`), and the
  SMTP host must be public (`checkPublicHost`). `IntegrationService.mailServer()` and `mediaStorage()` fall back to the
  `SMTP_*` and `CLOUDINARY_*` keys while a row is missing; `lib/mailer.ts` and `module/upload` always go through them.
  Secrets the API needs before it can read the database (DATABASE_URL, JWT_SECRET, AI_SECRETS_KEY, AGENT_SHARED_SECRET,
  CRON_SECRET) stay in the environment.
- Pages (`module/page`, `/pages`): custom pages such as Privacy Policy, shown by the website at `/<locale>/<slug>`. Slugs the
  website uses itself (`RESERVED_PAGE_SLUGS`, such as `insights` or `contact`) are refused. `inFooter` puts a page in the
  footer's bottom line, `inHeader` in the header menu. `language` is `en` or `bn` for a page written in one language
  (shown in it whatever locale is asked for) or `both` (both needed; the website shows its language button). Which texts each
  needs is `languageProblem`, checked on create and, against the stored page, on update. Pages are in the AI index as type `page`.
- Blog posts have an optional `category` `{ en, bn }` for the Insights page; AI Studio's write step takes `category` and reuses
  the Bangla name of a category already in use. The website calls the blog Insights, so AI index links are `/insights/<slug>`.
- Uploaded files go to `UPLOAD_DIR` and are served at `/uploads`. The file type comes from its first bytes, never the name.
  In production (not Vercel) a relative `UPLOAD_DIR`, or an absolute one inside the application folder, becomes
  `~/.webnion/uploads` (`uploadDirectories` in `lib/mediaFiles.ts`): hosts such as Hostinger's hPanel replace the application
  folder on every deploy, which deleted every upload twice. The old folder is still served and copied over at startup.
  `GET /uploads/health` (Media Health) returns the folder as `storage`, with `insideApp` and `production`: a server
  started without `NODE_ENV=production` keeps uploads inside the application folder, and Media Health shows that in red.

## Media storage

Uploads go through `module/upload`. With Cloudinary set under Email & Storage, or all three `CLOUDINARY_*` keys, they are stored on Cloudinary (`lib/cloudinary.ts`, credentials passed per upload), otherwise in Vercel Blob or `UPLOAD_DIR`. Setting only some keys stops the API at startup. `upload_large` returns a stream whose `error` event crashes the process if unhandled, so keep the listener.

## Deployment

Hosted on Vercel through `api/index.js` and `vercel.json`, with the database on Aiven MySQL 8.4 (Singapore), verified with `DATABASE_CA_CERT`. See the README. On Vercel the disk is read-only, so
`module/upload` receives files in the temporary folder and sends them to Vercel Blob without Cloudinary. Keep `.vercelignore` up to
date: the CLI does not read `.gitignore`, and an uploaded `.env` would be loaded in production.

## Git

Commit with the configured `Ebratul` identity. **Never add `Co-Authored-By` trailers or "Generated with" footers**: the
owner does not want Claude listed as a contributor. Write a summary line and a body explaining what and why.
