// FCS Site QA – cloud server (Ample). One shared site password; data in Postgres, files in a private bucket.
"use strict";
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const { Pool } = require("pg");
const { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand, ListObjectsV2Command } = require("@aws-sdk/client-s3");
const yauzl = require("yauzl");

const PORT = process.env.PORT || 8080;
const PASSWORD = process.env.SITE_PASSWORD || "";
const ADMIN = process.env.ADMIN_TOKEN || "";
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
// Storage defaults come from the environment; a "storage" row in the config table (set by the admin) overrides them,
// so the bucket can be moved without redeploying every secret.
let BUCKET = process.env.S3_BUCKET;
let QUOTA = Number(process.env.STORAGE_QUOTA_BYTES || 900 * 1024 * 1024);
const mkS3 = (key, secret, endpoint, region) => new S3Client({
  endpoint: endpoint || process.env.S3_ENDPOINT, region: region || process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: key || "", secretAccessKey: secret || "" },
});
let s3 = mkS3(process.env.S3_KEY, process.env.S3_SECRET);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: /sslmode=disable/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false }, max: 5 });
// A dropped idle connection must not crash the server; the pool reconnects on the next query.
pool.on("error", e => console.error("db pool error:", e.message));

const APP_HTML = fs.readFileSync(path.join(__dirname, "public", "index.html"));
const LOGIN_HTML = fs.readFileSync(path.join(__dirname, "public", "login.html"), "utf8");
const IMPORT_HTML = fs.readFileSync(path.join(__dirname, "public", "import.html"));
const LOGO = fs.existsSync(path.join(__dirname, "public", "logo.png")) ? fs.readFileSync(path.join(__dirname, "public", "logo.png")) : null;

async function migrate() {
  const mc = await pool.connect();
  try {
    // one process at a time (the host may start two)
    await mc.query("SELECT pg_advisory_lock(424242)");
    await mc.query(`CREATE SEQUENCE IF NOT EXISTS doc_seq;
    CREATE TABLE IF NOT EXISTS docs (col text NOT NULL, id text NOT NULL, data jsonb, deleted boolean NOT NULL DEFAULT false,
      seq bigint NOT NULL DEFAULT nextval('doc_seq'), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (col, id));
    CREATE INDEX IF NOT EXISTS docs_seq ON docs (seq);
    CREATE TABLE IF NOT EXISTS files (aid text PRIMARY KEY, size bigint NOT NULL, type text, created_at timestamptz NOT NULL DEFAULT now());
    ALTER TABLE files ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
    CREATE TABLE IF NOT EXISTS config (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
    -- every earlier version of a record is kept here, whichever route changed it
    CREATE TABLE IF NOT EXISTS doc_history (hid bigserial PRIMARY KEY, col text NOT NULL, id text NOT NULL, data jsonb, deleted boolean,
      seq bigint, saved_at timestamptz, replaced_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS doc_history_key ON doc_history (col, id, hid DESC);
    CREATE OR REPLACE FUNCTION docs_keep_history() RETURNS trigger AS $f$ BEGIN
      IF OLD.data IS NOT NULL AND (TG_OP = 'DELETE' OR OLD.data IS DISTINCT FROM NEW.data OR OLD.deleted IS DISTINCT FROM NEW.deleted) THEN
        INSERT INTO doc_history (col, id, data, deleted, seq, saved_at) VALUES (OLD.col, OLD.id, OLD.data, OLD.deleted, OLD.seq, OLD.updated_at);
      END IF;
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW; END $f$ LANGUAGE plpgsql;
    DROP TRIGGER IF EXISTS docs_history ON docs;
    CREATE TRIGGER docs_history BEFORE UPDATE OR DELETE ON docs FOR EACH ROW EXECUTE FUNCTION docs_keep_history();`);
  } finally { let bad = false; await mc.query("SELECT pg_advisory_unlock(424242)").catch(() => { bad = true; }); mc.release(bad); }
  const r = await pool.query("SELECT value FROM config WHERE key='storage'");
  const c = r.rows[0] && r.rows[0].value;
  if (c && c.bucket && c.key && c.secret) {
    BUCKET = c.bucket; s3 = mkS3(c.key, c.secret, c.endpoint, c.region);
    if (c.quota) QUOTA = Number(c.quota);
    console.log("storage from config:", c.name || c.bucket);
  }
}
// Keep trying until the database answers: never start serving on the environment's fallback bucket,
// because files saved since the bucket move only exist in the bucket named in the config table.
let isReady = false;
const ready = (async () => {
  for (let i = 0; ; i++) {
    try { await migrate(); isReady = true; return; }
    catch (e) { console.error("migrate failed (attempt " + (i + 1) + "), retrying:", e.message); await new Promise(r => setTimeout(r, Math.min(15000, 1000 * (i + 1)))); }
  }
})();

// ---- auth ----
const sign = v => crypto.createHmac("sha256", SECRET).update(v).digest("hex");
function makeCookie() { const exp = Date.now() + 30 * 864e5; const v = "ok." + exp; return v + "." + sign(v); }
function authed(req) {
  const c = (req.headers.cookie || "").split(/;\s*/).find(x => x.startsWith("fcsqa="));
  if (!c) return false;
  const v = decodeURIComponent(c.slice(6)); const i = v.lastIndexOf(".");
  if (i < 0) return false;
  const body = v.slice(0, i), mac = v.slice(i + 1), exp = Number(body.split(".")[1]);
  const a = Buffer.from(mac), b = Buffer.from(sign(body));
  return a.length === b.length && crypto.timingSafeEqual(a, b) && exp > Date.now();
}
const isAdmin = req => ADMIN && req.headers["x-admin-token"] === ADMIN;
function safeEq(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }

// ---- helpers ----
function send(res, code, body, type = "application/json", extra = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
  res.writeHead(code, Object.assign({ "Content-Type": type, "Content-Length": buf.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }, extra));
  res.end(buf);
}
function readBody(req, limit) {
  return new Promise((ok, bad) => {
    const parts = []; let n = 0;
    req.on("data", d => { n += d.length; if (n > limit) { bad(Object.assign(new Error("too large"), { code: 413 })); req.destroy(); } else parts.push(d); });
    req.on("end", () => ok(Buffer.concat(parts))); req.on("error", bad);
  });
}
const COLS = new Set(["itrs", "mivs", "ncrs", "defects", "packs", "settings"]);
const okId = s => /^[A-Za-z0-9_\-.~:@+]{1,200}$/.test(s);
// QA folder update bundle: records, test packs, library and the file list, sent from the user's project folder via the Import page
async function applyBundle(buf) {
  const B = JSON.parse(zlib.brotliDecompressSync(Buffer.from(buf.toString("utf8").replace(/\s+/g, ""), "base64")));
  B.manifest.items = B.manifest.items.map(([rel, size, aid]) => ({ rel, size, aid, name: rel.split("\\").pop() }));
  const CUT = new Date(B.cut || "2026-11-17T00:00:00Z");
  const live = new Map((await pool.query("SELECT col,id,data,updated_at FROM docs WHERE NOT deleted AND col IN ('itrs','packs','settings')")).rows.map(r => [r.col + "/" + r.id, r]));
  const recs = [], skip = [];
  for (const id in B.packs_patch || {}) {
    const L = live.get("packs/" + id); if (!L) { skip.push(id + " (pack missing)"); continue; }
    const pt = B.packs_patch[id]; const data = JSON.parse(JSON.stringify(L.data)); const cur = data.docs || [];
    let docs = cur.filter(x => !pt.remove.includes(x.aid)).concat(pt.add.filter(a => !cur.some(x => x.aid === a.aid)));
    const pos = a => { const i = pt.order.indexOf(a); return i < 0 ? 1e9 : i; };
    docs = docs.map((x, i) => [x, i]).sort((a, b) => pos(a[0].aid) - pos(b[0].aid) || a[1] - b[1]).map(x => x[0]);
    data.docs = docs; data.updatedAt = new Date().toISOString(); recs.push({ col: "packs", id, data });
  }
  for (const d of B.itrs || []) {
    const L = live.get("itrs/" + d.id);
    if (L && new Date(L.updated_at) > CUT) { skip.push(d.id + " (changed in the app " + L.updated_at.toISOString().slice(0, 10) + ")"); continue; }
    if (L) { // keep anything added in the app since the export
      const ld = L.data || {}; const have = new Set((d.data.files || []).map(f => f.aid));
      for (const f of ld.files || []) if (!have.has(f.aid)) { const g = Object.assign({}, f); if (g.cat === "Issued ITR") { g.cat = "Superseded ITR"; g.name = String(g.name).replace(/^Issued ITR/, "Earlier ITR"); } d.data.files.push(g); }
      if ((ld.photos || []).length > (d.data.photos || []).length) d.data.photos = ld.photos;
    }
    recs.push(d);
  }
  const st = (live.get("settings/project") || {}).data || {};
  const lib = JSON.parse(JSON.stringify(st.library || []));
  for (const u of B.lib || []) {
    const e = u.entry; if (lib.some(x => x.aid === e.aid)) continue; const re = new RegExp(u.match, "i");
    for (const x of lib) if (x.cat === "Registers" && re.test(x.name || "")) { x.cat = "Superseded registers"; x.note = ((x.note || "") + " · replaced by " + e.name).replace(/^ · /, ""); }
    lib.push(e);
  }
  const ns = Object.assign({}, st, { library: lib }, B.testpacks ? { testpacks: B.testpacks } : {}, B.settings || {});
  // keep any files from the previous upload list that are still waiting
  const prev = (await pool.query("SELECT value FROM config WHERE key='import_manifest'")).rows[0];
  const haveAid = new Set((await pool.query("SELECT aid FROM files")).rows.map(r => r.aid));
  const inNew = new Set(B.manifest.items.map(x => x.aid));
  for (const x of ((prev && prev.value && prev.value.items) || [])) if (!x.bundle && !inNew.has(x.aid) && !haveAid.has(x.aid)) B.manifest.items.push(x);
  const c = await pool.connect();
  const up = "INSERT INTO docs (col,id,data,deleted,seq,updated_at) VALUES ($1,$2,$3,false,nextval('doc_seq'),now()) ON CONFLICT (col,id) DO UPDATE SET data=$3, deleted=false, seq=nextval('doc_seq'), updated_at=now()";
  try {
    await c.query("BEGIN");
    for (const d of recs) await c.query(up, [d.col, d.id, d.data]);
    await c.query(up, ["settings", "project", ns]);
    await c.query("INSERT INTO config (key,value) VALUES ('import_manifest',$1) ON CONFLICT (key) DO UPDATE SET value=$1", [JSON.stringify(B.manifest)]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  const nNew = recs.filter(d => !live.has(d.col + "/" + d.id)).length;
  return { records: recs.length, new: nNew, updated: recs.length - nNew, skipped: skip, files: B.manifest.items.length };
}
async function usedBytes() { const r = await pool.query("SELECT coalesce(sum(size),0)::bigint AS b, count(*)::int AS n FROM files"); return { bytes: Number(r.rows[0].b), files: r.rows[0].n }; }

async function putFile(aid, buf, type) {
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: "files/" + aid, Body: buf, ContentType: type || "application/octet-stream" }));
  await pool.query("INSERT INTO files (aid,size,type) VALUES ($1,$2,$3) ON CONFLICT (aid) DO UPDATE SET size=$2, type=$3, deleted_at=NULL", [aid, buf.length, type]);
}
// File types that may open inside the app. Anything else is stored as a plain download.
const INLINE_TYPES = /^(application\/pdf|image\/(png|jpeg|webp|gif|heic|heif)|application\/vnd\.openxmlformats-officedocument\.[a-z.]+|application\/msword|application\/vnd\.ms-excel|text\/csv|application\/json|model\/gltf-binary)$/;
const safeType = t => INLINE_TYPES.test(String(t).toLowerCase().trim()) ? String(t).toLowerCase().trim() : "application/octet-stream";
async function unpark(text) { const ids = [...new Set(String(text || "").match(/[0-9a-f]{32}/g) || [])]; if (ids.length) await pool.query("UPDATE files SET deleted_at=NULL WHERE aid = ANY($1) AND deleted_at IS NOT NULL", [ids]); refCache = null; }
// Every file id that any record (including ones in the recycle bin) or the upload list points to.
let refCache = null;
async function referencedAids(fresh) {
  if (!fresh && refCache && Date.now() - refCache.at < 30000) return refCache.set;
  const set = new Set(); const re = /[0-9a-f]{32}/g;
  const r = await pool.query("SELECT data::text AS t FROM docs WHERE data IS NOT NULL");
  for (const x of r.rows) for (const a of x.t.match(re) || []) set.add(a);
  // earlier versions still in History keep their files, so restoring one never shows a missing photo
  const h = await pool.query("SELECT DISTINCT m[1] AS a FROM doc_history, regexp_matches(data::text, '([0-9a-f]{32})', 'g') AS m WHERE data IS NOT NULL");
  for (const x of h.rows) set.add(x.a);
  const c = await pool.query("SELECT value::text AS t FROM config WHERE key='import_manifest'");
  for (const x of c.rows) for (const a of x.t.match(re) || []) set.add(a);
  refCache = { at: Date.now(), set };
  return set;
}

// ---- wrong-password lockout: 10 misses in 15 minutes from one address locks it out for 15 minutes ----
const FAILS = new Map();
// The host's proxy names the header that carries the visitor's address; the last entry is the one the proxy added.
const clientIp = req => { const h = process.env.ADDRESS_HEADER; const v = h ? String(req.headers[h.toLowerCase()] || "") : ""; const last = v.split(",").map(x => x.trim()).filter(Boolean).pop(); return last || req.socket.remoteAddress || "?"; };
function lockedFor(ip) { const f = FAILS.get(ip); if (!f) return 0; const now = Date.now(); if (f.until > now) return f.until - now; if (now - f.first > 15 * 60e3) FAILS.delete(ip); return 0; }
function noteFail(ip) { const now = Date.now(); let f = FAILS.get(ip); if (!f || now - f.first > 15 * 60e3) f = { n: 0, first: now, until: 0 }; f.n++; if (f.n >= 10) { f.until = now + 15 * 60e3; f.n = 0; f.first = now; } FAILS.set(ip, f); if (FAILS.size > 5000) FAILS.clear(); }

// ---- daily backup of every record to the file store, kept 35 days; old file copies and history tidied ----
const sydDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());
let backupBusy = false;
async function backupNow(force) {
  if (backupBusy) return { busy: true };
  backupBusy = true;
  try {
    const day = sydDate(); const last = (await pool.query("SELECT value FROM config WHERE key='last_backup'")).rows[0];
    if (!force && last && last.value && last.value.date === day) return { skipped: day };
    const docs = (await pool.query("SELECT col,id,data,deleted,seq,updated_at FROM docs ORDER BY col,id")).rows;
    const cfg = (await pool.query("SELECT key,value FROM config WHERE key NOT IN ('storage') AND key NOT LIKE 'backup_%'")).rows;
    const files = (await pool.query("SELECT aid,size,type,created_at,deleted_at FROM files ORDER BY aid")).rows;
    const body = zlib.gzipSync(Buffer.from(JSON.stringify({ made: new Date().toISOString(), day, docs, config: cfg, files })));
    const key = "backups/records-" + day + ".json.gz";
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: "application/gzip" }));
    const info = { date: day, key, bytes: body.length, records: docs.filter(d => !d.deleted).length, at: new Date().toISOString() };
    await pool.query("INSERT INTO config (key,value) VALUES ('last_backup',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [JSON.stringify(info)]);
    // keep the newest 35 daily backups
    const l = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: "backups/records-" }));
    const keys = (l.Contents || []).map(o => o.Key).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - 35))) await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: k })).catch(() => {});
    await pool.query("UPDATE docs SET data=NULL WHERE deleted AND data IS NOT NULL AND updated_at < now() - interval '90 days'");
    // files parked by "delete" for more than 30 days are removed for good, unless a record uses them again
    const old = (await pool.query("SELECT aid FROM files WHERE deleted_at < now() - interval '30 days'")).rows.map(x => x.aid);
    if (old.length) { const ref = await referencedAids(true);
      for (const a of old) { if (ref.has(a)) { await pool.query("UPDATE files SET deleted_at=NULL WHERE aid=$1", [a]); continue; }
        await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: "files/" + a })).catch(() => {}); await pool.query("DELETE FROM files WHERE aid=$1 AND deleted_at IS NOT NULL", [a]); } }
    // history: keep everything from the last 180 days, and at least the 30 newest versions of each record
    await pool.query("DELETE FROM doc_history h WHERE h.replaced_at < now() - interval '180 days' AND h.hid NOT IN (SELECT hid FROM (SELECT hid, row_number() OVER (PARTITION BY col,id ORDER BY hid DESC) rn FROM doc_history) x WHERE x.rn <= 30)");
    console.log("backup saved", key, body.length);
    return info;
  } finally { backupBusy = false; }
}
setInterval(() => { if (isReady) backupNow().catch(e => console.error("backup failed:", e.message)); }, 60 * 60e3).unref();
const typeOf = n => /\.pdf$/i.test(n) ? "application/pdf" : /\.png$/i.test(n) ? "image/png" : /\.jpe?g$/i.test(n) ? "image/jpeg" : /\.webp$/i.test(n) ? "image/webp" : /\.csv$/i.test(n) ? "text/csv" : /\.xlsx$/i.test(n) ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : /\.docx$/i.test(n) ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : /\.xls$/i.test(n) ? "application/vnd.ms-excel" : /\.doc$/i.test(n) ? "application/msword" : "application/octet-stream";

// Unpack a zip already in the bucket (key) into files/<aid>; entry names are "<aid>.<ext>". Deletes the zip afterwards.
async function unpack(key) {
  const tmp = path.join(os.tmpdir(), "u" + Date.now() + ".zip");
  const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  await new Promise((ok, bad) => { const w = fs.createWriteStream(tmp); obj.Body.pipe(w); w.on("finish", ok); w.on("error", bad); obj.Body.on("error", bad); });
  let n = 0, bytes = 0, skipped = [];
  await new Promise((ok, bad) => {
    yauzl.open(tmp, { lazyEntries: true }, (err, zip) => {
      if (err) return bad(err);
      zip.readEntry();
      zip.on("entry", e => {
        const m = path.basename(e.fileName).match(/^([0-9a-f]{32})(\.[a-z0-9]+)?$/i);
        if (!m || /\/$/.test(e.fileName)) { if (!/\/$/.test(e.fileName)) skipped.push(e.fileName); zip.readEntry(); return; }
        zip.openReadStream(e, (er, rs) => {
          if (er) return bad(er);
          const parts = []; rs.on("data", d => parts.push(d));
          rs.on("end", async () => { try { const b = Buffer.concat(parts); await putFile(m[1].toLowerCase(), b, typeOf(e.fileName)); n++; bytes += b.length; zip.readEntry(); } catch (x) { bad(x); } });
          rs.on("error", bad);
        });
      });
      zip.on("end", ok); zip.on("error", bad);
    });
  });
  fs.unlinkSync(tmp);
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
  return { files: n, bytes, skipped };
}

// ---- routes ----
async function handle(req, res) {
  if (!isReady) {
    const ok = await Promise.race([ready.then(() => true), new Promise(r => setTimeout(() => r(false), 20000))]);
    if (!ok) { res.writeHead(503, { "Content-Type": "text/plain", "Retry-After": "10" }); return res.end("Starting up - try again in a moment."); }
  }
  const u = new URL(req.url, "http://x"); const p = u.pathname;

  if (p === "/healthz") return send(res, 200, { ok: true });
  if (p === "/logo.png" && LOGO) return send(res, 200, LOGO, "image/png", { "Cache-Control": "public, max-age=86400" });

  // admin (token) — used once to import data from the claude.ai app
  if (p.startsWith("/admin/")) {
    if (!isAdmin(req)) return send(res, 403, { error: "forbidden" });
    if (p === "/admin/import" && req.method === "POST") {
      const docs = JSON.parse((await readBody(req, 50 * 1024 * 1024)).toString("utf8"));
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        for (const d of docs) {
          if (!COLS.has(d.col) || !okId(d.id)) continue;
          await c.query("INSERT INTO docs (col,id,data,deleted,seq,updated_at) VALUES ($1,$2,$3,false,nextval('doc_seq'),now()) ON CONFLICT (col,id) DO UPDATE SET data=$3, deleted=false, seq=nextval('doc_seq'), updated_at=now()", [d.col, d.id, d.data]);
        }
        await c.query("COMMIT");
      } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
      return send(res, 200, { imported: docs.length });
    }
    if (p === "/admin/unpack" && req.method === "POST") {
      const { key } = JSON.parse((await readBody(req, 4096)).toString("utf8"));
      if (!/^incoming\/[A-Za-z0-9_.-]+\.zip$/.test(key || "")) return send(res, 400, { error: "bad key" });
      return send(res, 200, await unpack(key));
    }
    if (p === "/admin/stats") {
      const r = await pool.query("SELECT col, count(*)::int AS n FROM docs WHERE NOT deleted GROUP BY col ORDER BY col");
      return send(res, 200, { docs: r.rows, files: await usedBytes(), storage: { bucket: String(BUCKET || "").replace(/^amp-acc-[0-9a-f]+-/, ""), quota: QUOTA } });
    }
    if (p === "/admin/backup" && req.method === "POST") return send(res, 200, await backupNow(u.searchParams.get("force") === "1"));
    if (p === "/admin/files") { const r = await pool.query("SELECT aid,size FROM files ORDER BY aid"); return send(res, 200, r.rows); }
    let bm = p.match(/^\/admin\/blob\/([0-9a-f]{32})$/);
    if (bm) {
      const r = await pool.query("SELECT size,type FROM files WHERE aid=$1", [bm[1]]);
      if (!r.rows.length) return send(res, 404, { error: "not in cloud" });
      const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: "files/" + bm[1] }));
      res.writeHead(200, { "Content-Type": r.rows[0].type || "application/octet-stream", "Content-Length": r.rows[0].size });
      obj.Body.pipe(res); return;
    }
    // read/write records for scheduled syncs (admin token only)
    let am = p.match(/^\/admin\/docs\/([a-z]+)$/);
    if (am && req.method === "GET") {
      if (!COLS.has(am[1])) return send(res, 400, { error: "bad collection" });
      const r = await pool.query("SELECT id,data,updated_at FROM docs WHERE col=$1 AND NOT deleted ORDER BY id", [am[1]]);
      return send(res, 200, r.rows.map(x => ({ id: x.id, data: x.data, updatedAt: x.updated_at })));
    }
    am = p.match(/^\/admin\/doc\/([a-z]+)\/([^/]+)$/);
    if (am) {
      const col = am[1], id = decodeURIComponent(am[2]);
      if (!COLS.has(col) || !okId(id)) return send(res, 400, { error: "bad path" });
      if (req.method === "GET") { const r = await pool.query("SELECT data,updated_at FROM docs WHERE col=$1 AND id=$2 AND NOT deleted", [col, id]); return r.rows.length ? send(res, 200, { id, data: r.rows[0].data, updatedAt: r.rows[0].updated_at }) : send(res, 404, { error: "not found" }); }
      if (req.method === "PUT") {
        const data = JSON.parse((await readBody(req, 4 * 1024 * 1024)).toString("utf8"));
        await pool.query("INSERT INTO docs (col,id,data,deleted,seq,updated_at) VALUES ($1,$2,$3,false,nextval('doc_seq'),now()) ON CONFLICT (col,id) DO UPDATE SET data=$3, deleted=false, seq=nextval('doc_seq'), updated_at=now()", [col, id, data]);
        return send(res, 200, { ok: true });
      }
    }
    return send(res, 404, { error: "not found" });
  }

  // login
  if (p === "/login") {
    if (req.method === "POST") {
      const f = new URLSearchParams((await readBody(req, 4096)).toString("utf8"));
      await new Promise(r => setTimeout(r, 400));
      const ip = clientIp(req); const wait = lockedFor(ip);
      if (wait) return send(res, 429, LOGIN_HTML.replace("<!--ERR-->", '<p class="err" role="alert">Too many wrong passwords. Sign-in is paused for ' + Math.ceil(wait / 60e3) + ' minutes. Try again after that.</p>'), "text/html; charset=utf-8", { "Retry-After": String(Math.ceil(wait / 1000)) });
      if (PASSWORD && safeEq(f.get("password") || "", PASSWORD)) {
        FAILS.delete(ip);
        return send(res, 303, "", "text/plain", { Location: "/", "Set-Cookie": `fcsqa=${encodeURIComponent(makeCookie())}; Path=/; Max-Age=${30 * 86400}; HttpOnly; Secure; SameSite=Lax` });
      }
      noteFail(ip);
      return send(res, 401, LOGIN_HTML.replace("<!--ERR-->", '<p class="err" role="alert">That password isn’t right. Check it and try again.</p>'), "text/html; charset=utf-8");
    }
    return send(res, 200, LOGIN_HTML, "text/html; charset=utf-8");
  }
  if (p === "/logout") return send(res, 303, "", "text/plain", { Location: "/login", "Set-Cookie": "fcsqa=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" });

  if (!authed(req)) {
    if (p.startsWith("/api/") || p.startsWith("/_blob/")) return send(res, 401, { error: "login" });
    return send(res, 303, "", "text/plain", { Location: "/login" });
  }

  if (p === "/" || p === "/index.html") return send(res, 200, APP_HTML, "text/html; charset=utf-8");
  if (p === "/import") return send(res, 200, IMPORT_HTML, "text/html; charset=utf-8");

  // one-off import of records and files exported from the claude.ai app
  // files the QA folder sync wants uploaded from the user's computer (set by the admin as config 'import_manifest')
  if (p === "/api/import/manifest") {
    const r = await pool.query("SELECT value FROM config WHERE key='import_manifest'");
    const m = (r.rows[0] && r.rows[0].value) || { items: [] };
    const have = new Set((await pool.query("SELECT aid FROM files")).rows.map(x => x.aid));
    const items = (m.items || []).map(x => Object.assign({}, x, { have: have.has(x.aid) }));
    return send(res, 200, { root: m.root || "", made: m.made || "", mode: m.mode || "", hint: m.hint || "", items, usage: await usedBytes(), quota: QUOTA });
  }
  if (p === "/api/import/have") { const r = await pool.query("SELECT aid FROM files"); const d = await pool.query("SELECT col, count(*)::int AS n FROM docs WHERE NOT deleted GROUP BY col"); return send(res, 200, { files: r.rows.map(x => x.aid), docs: d.rows, usage: await usedBytes(), quota: QUOTA }); }
  if (p === "/api/import/docs" && req.method === "POST") {
    const docs = JSON.parse((await readBody(req, 50 * 1024 * 1024)).toString("utf8"));
    if (!Array.isArray(docs)) return send(res, 400, { error: "expected a list" });
    const c = await pool.connect(); let n = 0;
    try {
      await c.query("BEGIN");
      for (const d of docs) {
        if (!d || !COLS.has(d.col) || !okId(String(d.id)) || typeof d.data !== "object") continue;
        await c.query("INSERT INTO docs (col,id,data,deleted,seq,updated_at) VALUES ($1,$2,$3,false,nextval('doc_seq'),now()) ON CONFLICT (col,id) DO UPDATE SET data=$3, deleted=false, seq=nextval('doc_seq'), updated_at=now()", [d.col, String(d.id), d.data]); n++;
      }
      await c.query("COMMIT");
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
    return send(res, 200, { imported: n });
  }
  let im = p.match(/^\/api\/import\/file\/([0-9a-f]{32})$/);
  if (im && req.method === "PUT") {
    const type = typeOf(String(u.searchParams.get("name") || "")) || "application/octet-stream";
    const buf = await readBody(req, 80 * 1024 * 1024);
    const mr = await pool.query("SELECT value FROM config WHERE key='import_manifest'");
    const mv = mr.rows[0] && mr.rows[0].value;
    if (mv && mv.bundle && mv.bundle === im[1]) return send(res, 200, { ok: true, size: buf.length, applied: await applyBundle(buf) });
    const used = await usedBytes();
    const had = await pool.query("SELECT size FROM files WHERE aid=$1", [im[1]]);
    if (used.bytes - (had.rows[0] ? Number(had.rows[0].size) : 0) + buf.length > QUOTA) return send(res, 507, { error: "storage_full", message: "Cloud storage is full." });
    await putFile(im[1], buf, type);
    return send(res, 200, { ok: true, size: buf.length });
  }

  // data
  if (p === "/api/all") {
    const r = await pool.query("SELECT col,id,data,seq FROM docs WHERE NOT deleted");
    const s = await pool.query("SELECT coalesce(max(seq),0)::bigint AS s FROM docs");
    const f = await pool.query("SELECT aid FROM files");
    return send(res, 200, { seq: Number(s.rows[0].s), docs: r.rows.map(x => ({ col: x.col, id: x.id, data: x.data, seq: Number(x.seq) })), files: f.rows.map(x => x.aid) });
  }
  if (p === "/api/changes") {
    const since = Number(u.searchParams.get("since") || 0);
    const r = await pool.query("SELECT col,id,data,deleted,seq FROM docs WHERE seq > $1 ORDER BY seq", [since]);
    const s = r.rows.length ? Number(r.rows[r.rows.length - 1].seq) : since;
    return send(res, 200, { seq: s, changes: r.rows.map(x => ({ col: x.col, id: x.id, data: x.deleted ? null : x.data, deleted: x.deleted, seq: Number(x.seq) })) });
  }
  let m = p.match(/^\/api\/doc\/([a-z]+)\/([^/]+)$/);
  if (m) {
    const col = m[1], id = decodeURIComponent(m[2]);
    if (!COLS.has(col) || !okId(id)) return send(res, 400, { error: "bad path" });
    if (req.method === "PUT") {
      const data = JSON.parse((await readBody(req, 4 * 1024 * 1024)).toString("utf8"));
      // x-base-seq: the version the phone last saw. If the record has changed since, refuse and send back the newer copy
      // so nobody's work is overwritten without them knowing (the overwritten version would still be in history).
      const bh = req.headers["x-base-seq"]; const base = bh !== undefined && bh !== "" && /^\d+$/.test(String(bh)) ? Number(bh) : null;
      const sql = "INSERT INTO docs (col,id,data,deleted,seq,updated_at) VALUES ($1,$2,$3,false,nextval('doc_seq'),now()) ON CONFLICT (col,id) DO UPDATE SET data=$3, deleted=false, seq=nextval('doc_seq'), updated_at=now()" +
        (base !== null ? " WHERE docs.seq = $4" : "") + " RETURNING seq";
      const r = await pool.query(sql, base !== null ? [col, id, data, base] : [col, id, data]);
      if (!r.rows.length) {
        const cur = (await pool.query("SELECT data,deleted,seq,updated_at FROM docs WHERE col=$1 AND id=$2", [col, id])).rows[0];
        return send(res, 409, { error: "conflict", message: "Someone else changed this record since you opened it.", seq: cur ? Number(cur.seq) : 0, deleted: cur ? cur.deleted : false, data: cur && !cur.deleted ? cur.data : null, updatedAt: cur ? cur.updated_at : null });
      }
      return send(res, 200, { ok: true, seq: Number(r.rows[0].seq) });
    }
    if (req.method === "DELETE") {
      // keep the contents so the record can be restored from the recycle bin
      const r = await pool.query("UPDATE docs SET deleted=true, seq=nextval('doc_seq'), updated_at=now() WHERE col=$1 AND id=$2 AND NOT deleted RETURNING seq", [col, id]);
      return send(res, 200, { ok: true, seq: r.rows.length ? Number(r.rows[0].seq) : null });
    }
  }

  // recycle bin: deleted records that can be put back
  if (p === "/api/bin" && req.method === "GET") {
    const r = await pool.query("SELECT col,id,updated_at,data IS NOT NULL AS can, data->>'no' AS no, coalesce(data->>'title',data->>'name',data->>'desc',data->>'tag') AS title FROM docs WHERE deleted ORDER BY updated_at DESC LIMIT 500");
    return send(res, 200, { items: r.rows.map(x => ({ col: x.col, id: x.id, no: x.no || "", title: String(x.title || "").slice(0, 160), deletedAt: x.updated_at, canRestore: x.can })) });
  }
  if (p === "/api/bin/restore" && req.method === "POST") {
    const b = JSON.parse((await readBody(req, 4096)).toString("utf8") || "{}");
    if (!COLS.has(b.col) || !okId(String(b.id || ""))) return send(res, 400, { error: "bad path" });
    const r = await pool.query("UPDATE docs SET deleted=false, seq=nextval('doc_seq'), updated_at=now() WHERE col=$1 AND id=$2 AND deleted AND data IS NOT NULL RETURNING seq, data::text AS t", [b.col, String(b.id)]);
    if (r.rows.length) await unpark(r.rows[0].t);
    if (!r.rows.length) return send(res, 404, { error: "not_found", message: "That record can't be restored. It may already be back, or it was deleted before the recycle bin existed." });
    return send(res, 200, { ok: true, seq: Number(r.rows[0].seq) });
  }
  // earlier versions of one record
  m = p.match(/^\/api\/history\/([a-z]+)\/([^/]+)$/);
  if (m && m[1] !== "v" && req.method === "GET") {
    const col = m[1], id = decodeURIComponent(m[2]);
    if (!COLS.has(col) || !okId(id)) return send(res, 400, { error: "bad path" });
    const r = await pool.query("SELECT hid,saved_at,replaced_at,deleted,data->>'status' AS status,length(data::text) AS size FROM doc_history WHERE col=$1 AND id=$2 ORDER BY hid DESC LIMIT 400", [col, id]);
    return send(res, 200, { items: r.rows.map(x => ({ hid: Number(x.hid), savedAt: x.saved_at, replacedAt: x.replaced_at, deleted: x.deleted, status: x.status || "", size: Number(x.size) })) });
  }
  m = p.match(/^\/api\/history\/v\/(\d+)$/);
  if (m && req.method === "GET") {
    const r = await pool.query("SELECT col,id,data,saved_at FROM doc_history WHERE hid=$1", [Number(m[1])]);
    return r.rows.length ? send(res, 200, { col: r.rows[0].col, id: r.rows[0].id, data: r.rows[0].data, savedAt: r.rows[0].saved_at }) : send(res, 404, { error: "not_found" });
  }
  if (p === "/api/history/restore" && req.method === "POST") {
    const b = JSON.parse((await readBody(req, 4096)).toString("utf8") || "{}");
    const h = (await pool.query("SELECT col,id,data FROM doc_history WHERE hid=$1", [Number(b.hid) || 0])).rows[0];
    if (!h || !h.data) return send(res, 404, { error: "not_found", message: "That version wasn't found." });
    // the version being replaced goes into history too, so a restore can itself be undone
    const r = await pool.query("INSERT INTO docs (col,id,data,deleted,seq,updated_at) VALUES ($1,$2,$3,false,nextval('doc_seq'),now()) ON CONFLICT (col,id) DO UPDATE SET data=$3, deleted=false, seq=nextval('doc_seq'), updated_at=now() RETURNING seq", [h.col, h.id, h.data]);
    await unpark(JSON.stringify(h.data));
    return send(res, 200, { ok: true, col: h.col, id: h.id, seq: Number(r.rows[0].seq) });
  }
  // backups
  if (p === "/api/backup/status") {
    const r = await pool.query("SELECT value FROM config WHERE key='last_backup'");
    return send(res, 200, (r.rows[0] && r.rows[0].value) || {});
  }
  if (p === "/api/backup/latest") {
    const r = await pool.query("SELECT value FROM config WHERE key='last_backup'"); const v = r.rows[0] && r.rows[0].value;
    if (!v || !v.key) return send(res, 404, { error: "not_found", message: "No backup yet." });
    const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: v.key }));
    res.writeHead(200, { "Content-Type": "application/gzip", "Content-Disposition": 'attachment; filename="' + path.basename(v.key) + '"', "Cache-Control": "no-store" });
    obj.Body.pipe(res); return;
  }

  // files
  if (p === "/api/assets" && req.method === "POST") {
    const type = safeType(String(u.searchParams.get("type") || ""));
    const buf = await readBody(req, 20 * 1024 * 1024);
    const used = await usedBytes();
    if (used.bytes + buf.length > QUOTA) return send(res, 507, { error: "storage_full", message: "Cloud storage is full." });
    const aid = crypto.randomBytes(16).toString("hex");
    await putFile(aid, buf, type);
    return send(res, 200, { id: aid, contentType: type, size: buf.length });
  }
  if (p === "/api/assets" && req.method === "GET") {
    // stored files that no record points to (any record type, the recycle bin and the upload list count as in use)
    const used = await usedBytes(); const ref = await referencedAids();
    const r = await pool.query("SELECT aid,size,created_at FROM files WHERE deleted_at IS NULL ORDER BY created_at");
    const assets = r.rows.filter(x => !ref.has(x.aid)).map(x => ({ id: x.aid, size: Number(x.size), sizeBytes: Number(x.size), createdAt: x.created_at }));
    return send(res, 200, { usage: { files: used.files, bytes: used.bytes, maxBytes: QUOTA, max_files: 5000, max_bytes: QUOTA }, assets });
  }
  m = p.match(/^\/api\/assets\/([0-9a-f]{32})$/);
  if (m && req.method === "DELETE") {
    // never remove a file another record still uses; otherwise park it for 30 days before it is really deleted
    if ((await referencedAids()).has(m[1])) return send(res, 200, { ok: true, kept: "in_use" });
    await pool.query("UPDATE files SET deleted_at=now() WHERE aid=$1 AND deleted_at IS NULL", [m[1]]);
    return send(res, 200, { ok: true });
  }
  m = p.match(/^\/_blob\/([0-9a-f]{32})$/);
  if (m) {
    const r = await pool.query("SELECT size,type,deleted_at FROM files WHERE aid=$1", [m[1]]);
    if (!r.rows.length) return send(res, 404, { error: "not in cloud" });
    if (r.rows[0].deleted_at) pool.query("UPDATE files SET deleted_at=NULL WHERE aid=$1", [m[1]]).catch(() => {}); // in use again
    const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: "files/" + m[1] }));
    const t = r.rows[0].type || "application/octet-stream"; const inline = INLINE_TYPES.test(t);
    // only PDFs, pictures, Office files and the 3D model open in the app; anything else downloads and can't run as a page
    const h = { "Content-Type": inline ? t : "application/octet-stream", "Content-Length": r.rows[0].size, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" };
    if (!inline) { h["Content-Disposition"] = "attachment"; h["Content-Security-Policy"] = "sandbox; default-src 'none'"; }
    res.writeHead(200, h);
    obj.Body.pipe(res); return;
  }
  return send(res, 404, { error: "not found" });
}

http.createServer((req, res) => {
  handle(req, res).catch(e => { console.error(req.method, req.url, e); if (!res.headersSent) send(res, e.code === 413 ? 413 : 500, { error: e.code === 413 ? "too large" : "server error" }); else res.end(); });
}).listen(PORT, async () => {
  await ready; console.log("FCS Site QA cloud listening on", PORT);
  // first backup of the day soon after start (the app sleeps when idle, so this runs on the first visit each day)
  setTimeout(() => backupNow().catch(e => console.error("backup failed:", e.message)), 20000).unref();
});
