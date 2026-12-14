# tamarian-sync

Once a day, makes Tamarian's Webflow site match Open Loom: Ryan's web-approved designs go into the
**Rug Images** collection (with every photo as WebP) and web-approved dealers go into **Dealers**.
It runs as a Railway cron service that starts, syncs, and exits. Build spec:
[Tamarian sync build spec](https://claude.ai/artifact/7vtHwkMg545ymfD23fQyGG).

## How a run works

1. Read both Open Loom feeds and every design's image list, plus both Webflow collections. Any error stops the run before anything is written.
2. Match feed records to Webflow items by Open Loom ID (stored in a hidden `open-loom-id` field), so renames keep the same item and URL.
3. Photos: conditional GET with the stored ETag. Unchanged files answer 304 and are reused. New or replaced files are resized with Sharp (detail 2000px long edge; the main photo also an 800px card) and uploaded to Webflow's asset library.
4. Diff each record against a hash from the last run (or against Webflow itself if the state file is missing).
5. Create, update, restore, or switch off (unpublish + archive). Never deletes. Switch-offs are held back if the feed is empty or more than `MAX_REMOVAL_PCT` (20%) of live items would go.
6. Publish only the items this run changed. The whole site is never published.
7. Ping Healthchecks and email a report when something needs a person.

Rules worth knowing:

- An empty value in the feed never clears a field in Webflow.
- Fields the sync doesn't own (slug after create, Material, Collection, Look Book, Rug Image 2, SEO) are never written.
- A new design missing a title, description or photos is created as a draft and listed in the report.
- Photo order: untagged (default) first, then angle, detail, back, ripple, other tags, room, roomshot; ties by file name. See `src/images/order.ts`.
- Gallery image (Rug Image Main): the first room shot if there is one, otherwise the first photo, as the site's own help text asks.
- Dealers: the feed's bare domain fills both the `url` link and its `friendly-url` display text. Phone numbers Webflow's Phone field would reject are left out.

## Run it

```sh
npm install
cp .env.example .env        # fill it in
set -a; . ./.env; set +a
npm start -- --dry-run      # read everything, print the plan, write nothing
npm start -- --apply        # write (or set SYNC_MODE=apply)
```

| Flag | What it does |
| --- | --- |
| `--dry-run` / `--apply` | Override `SYNC_MODE` |
| `--only=designs` or `--only=dealers` | Run one collection |
| `--id=<designId or dealerWebApprovedId>` | Sync one record; never switches anything off |
| `--reprocess-images` | Redo every photo regardless of ETag |
| `--allow-removals` | Let switch-offs past the % guard, after a person has checked them |
| `--write-mapping-draft` | Write suggested name matches for legacy items to `reports/` (see `mapping/README.md`) |

Exit code is 0 on success, 1 if the run or any item failed, 2 for bad configuration.

## Tests

```sh
npm test         # unit tests + an end-to-end run against fake Open Loom and Webflow servers
npm run typecheck
```

The end-to-end test covers: first run, a second run that writes nothing, dry run, an edit plus a replaced
photo, rename, empty values, the removal guard and override, a record coming back, a lost state file,
and a bad feed.

## Railway setup

1. New project (in Tamarian's Railway account), deploy from this GitHub repo. `railway.json` sets the start command,
   the cron schedule (`0 9 * * *`, 09:00 UTC = 4 AM Eastern) and no restarts.
2. Add a volume to the service, mounted at `/data`. Set `STATE_DB_PATH=/data/sync.db`. Turn on volume backups.
3. Add the variables from `.env.example`. Keep `SYNC_MODE=dry-run` until the first production dry run has been reviewed.
4. Create a free check at healthchecks.io with a daily period and a few hours' grace; put its ping URL in `HEALTHCHECK_URL`.
5. Manual runs: `railway run npm start -- --dry-run` against the right environment.

Two environments: `staging` (api-dev + the "Tamarian 2026 Dev" clone of the real site) and `production` (api.tamarian.com + the live site).

Dev site IDs: site `6b206ff2923f3504e29a6999`, Rug Images `6b206ff2923f3504e29a69e7`, Dealers `6b206ff2923f3504e29a6a00`.

## Notes

- Open Loom auth is a header literally named `Bearer` (`Bearer: <token>`); `Authorization: Bearer` is rejected.
- Image list endpoint: `GET /api/v1/designimages/by-design/{designName}/images` (`FileModel[]`).
  `largeImageUrl` is the original; when it's missing the medium image is used and the report lists it for Ben and Geoff.
- ETags repeat across files uploaded together, so a photo's identity is always URL + ETag.
- To change sizes or quality, edit `src/images/resize.ts` and raise `IMAGE_SETTINGS_VERSION`; the next run redoes every photo.
- Webflow field slugs the sync writes are in `src/webflow/fields.ts`; each run checks they exist before reading anything else.
