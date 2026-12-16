# FCS Site QA – cloud copy

Inspection and test records app for FCS (Farrelly Construction Services), Belmont Desalination Plant – MFRO Building.

## Where the source is

- `public/index.html` is the app **and its source**. Edit it directly. Everything (screens, styles, scripts) is in this one file.
- The block between `/* Cloud stand-in` and the line after `window.claude={use:` inside `public/index.html` is the data layer. `shim.js` is a readable copy of that block; keep the two the same.
- `server.js` is the Node server: shared site password, records in Postgres, files in a private bucket.
- `public/import.html` uploads files from the project folder on a PC. `public/login.html` is the sign-in page.
- `tools/legacy_build_cloud.py` is the old build script from when the app was copied from a claude.ai version. It is no longer used.

## Safety features (16/12/2026)

- Every save keeps the earlier version (table `doc_history`), whichever route made the change. Open a record and press **History** to put an earlier version back.
- Deleted records go to the recycle bin (Project setup → Recycle bin & backups) and can be restored.
- A save is refused if someone else changed the record since it was opened; the app asks which version to keep.
- Saves that can't reach the server are kept on the phone and sent when there is signal.
- All records are backed up once a day to `backups/records-YYYY-MM-DD.json.gz` in the file bucket; the newest 35 are kept. Project setup shows the last backup and has a download link.
- 10 wrong passwords from one address in 15 minutes pauses sign-in from that address for 15 minutes.
- Only PDFs, pictures, Office files, CSV/JSON and the 3D model open in the app; any other upload is served as a download.
- "Delete unused files" checks every record (including the library, 3D model, recycle bin and upload list) and parks files for 30 days before removing them.

## Settings

No records, passwords or keys are stored in this repository. Settings come from environment variables on the host:
`SITE_PASSWORD`, `SESSION_SECRET`, `ADMIN_TOKEN`, `DATABASE_URL`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_KEY`, `S3_SECRET`, `STORAGE_QUOTA_BYTES`.
When deploying, keep `DATABASE_URL` bound to the project's own database (for Belmont, `fcs-qa-db`), never the empty database the host creates for the app.
