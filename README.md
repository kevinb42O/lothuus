# LOTHUUS

A Dutch editorial website with a spatially packed, spring-animated vintage archive.

## Run

Use Node.js 24 as specified in `package.json`. The local backend uses built-in SQLite.

```sh
npm install
npm run dev
```

Open [the local site](http://localhost:3000). A production build uses the configured online backend. Running `npm start` with only local SQLite settings returns a storage error.

## Verify

```sh
npm test
npm run typecheck
npm run build
```

Grid layout tests expand every product across 3/4/6/8 columns, checking portrait/landscape ratios, final non-overlap, bounds, identity and filtered selections. Backend tests cover inventory, reservations and payments.

## Structure

- `src/lib/grid-layout.ts`: footprint reservation and compact collection layout.
- `src/components/mosaic.tsx`: responsive measurement, hover intent, touch and keyboard input, and Motion spring animation.
- `src/lib/collection.json`: independent structured catalogue and per-image source information.
- `src/components/lothuus.tsx` and `reservation.tsx` handle filters, product details, saved favourites and checkout.
- `src/components/dialog.tsx`: native accessible dialog and focus restoration.
- `src/app/globals.css`: visual system and responsive/reduced-motion rules.
- `DESIGN.md` and `PRODUCT.md`: durable design decisions and content boundaries.

## Interaction

Desktop: hover intentionally over a photograph to expand it at its natural image aspect ratio, with the title underneath. All other products repack around it simultaneously. Click opens details; touch opens in one tap. Tab and arrow/Home/End navigate products; Escape settles the grid.

The measured archive has 8/6/4/3 columns. A single interruptible spring animates positions, expanded dimensions and collection height. Pointer journeys keep the current photo open while crossing other products. Clear braking inside a destination or the end of pointer input selects it, without a per-product hover timer. Each journey freezes displayed product bounds; selection also checks the live hit target before and after image decoding, so repacking cannot cause a hover cascade. Tiny corrections after landing do not rearm selection. The expanding photo anchors to its current visual location. Thumbnails fill their square cells; the expanded photo shows the complete original without letterboxing. Column packing resumes immediately below its caption. Product detail dialogs also preserve the full selected photograph: desktop portraits sit beside the information, landscapes and phones place it underneath. A photo-only view fits the complete image without clipping. Final layouts do not overlap; transitional tile exchanges can cross. Reduced motion removes animation.

The collection also uses symmetrical outer-column scroll lag, inspired by [Codrops Elastic Grid Scroll, demo 01](https://tympanus.net/Tutorials/ElasticGridScroll/). The implementation uses native scrolling and a small animation-frame controller (`src/components/use-elastic-grid.ts`), without a global scroll replacement or additional libraries. Whole tiles translate by column and settle back to zero; compact devices use smaller offsets and reduced motion disables the effect. Hover intent pauses during scrolling. Tests cover symmetry, bounded displacement, settling and frame-rate-independent decay.

## Supplied LOTHUUS collection

The first delivery on 23 October 2026 contained 195 folders and 808 photographs. The checked-in `src/lib/collection.json` contains 297 source groups and 1,211 photos across six materials. The live catalogue combines eligible source groups with published inventory. Its count changes as products are added or archived.

The source images live in `public/collection/`. A folder reference such as K001 identifies the import. The dashboard assigns the inventory number separately. For imported drafts, original public photos can remain visible and reservable while new text and uploads are private. See [the owner guide](docs/owner-guide.md) for publication and price confirmation.

## Owner dashboard and deployment

The site is intended for **Vercel**, using standard Next.js and Node 24. Import this GitHub repository in Vercel with the default Next.js build (`npm run build`). Cloudflare is used only for private **R2 photo storage**, not application hosting. The previously created Worker has been deleted and its deployment adapter/configuration removed.

`/admin` uses Supabase Auth and server-only Postgres access. The owner can change their password in Settings. Secrets and production data are excluded from Git.

See [production configuration](docs/production.md) and [.env.example](.env.example) for deployment settings. With delivery configured, reservation messages can be sent via Resend. Check the outbox for each message’s state. Leave mail credentials unset in local tests.

Read [the Dutch owner guide](docs/owner-guide.md) for everyday use. [Backend setup](docs/backend-setup.md) documents the isolated SQLite development/test adapter. Local SQLite is never a production fallback. `npm run owner:setup` changes only that local test account; it does not change Supabase Auth.

Do not commit `.env.local`, `.dev.vars`, `.data/`, `.backups/` or real access keys. `npm run backup:verify` checks the existing private online backup without overwriting production. `npm run backup` instead creates a local SQLite backup.

## Image and font credits

- Object photography: LOTHUUS, from `wetransfer_foto-mappen-info_2026-10-23_1101/`. Originals are retained; no open-access licence is assumed.
- House photography: the user-supplied historic and contemporary LOTHUUS photographs inside `website.pages` → `Data/download-34.jpg`. Extracted and conservatively restored/upscaled with the built-in ImageGen tool. Original screenshot preserved in `references/originals/`; shipping photographs and exact edit prompts are in `public/house/`. These restored derivatives may reconstruct fine texture from the low-resolution source.
- Manrope: Mikhail Sharanda and contributors, SIL Open Font License.
- DM Serif Display: Colophon Foundry, SIL Open Font License.

Fonts and photographs are served locally. No screenshot is used as a flattened website background.
