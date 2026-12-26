var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/sync.js
var LIMIT = 100;
var MAX_JSON = 32768;
var MAX_PHOTO = 2097152;
var kinds = /* @__PURE__ */ new Set(["exam", "student", "result"]);
var reply = /* @__PURE__ */ __name((body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }), "reply");
var fail = /* @__PURE__ */ __name((error, status = 400) => reply({ ok: false, error }, status), "fail");
var validId = /* @__PURE__ */ __name((id) => typeof id === "string" && /^[a-zA-Z0-9:_-]{1,100}$/.test(id), "validId");
var validKind = /* @__PURE__ */ __name((kind) => kinds.has(kind), "validKind");
function reader(row) {
  return {
    kind: row.kind,
    id: row.record_id,
    revision: row.revision,
    modifiedAt: row.updated_at,
    deletedAt: row.deleted_at || null,
    payload: JSON.parse(row.payload_json),
    ...row.kind === "result" && Object.prototype.hasOwnProperty.call(row, "photo_sha256") ? { photoSha256: row.photo_sha256 || null } : {}
  };
}
__name(reader, "reader");
async function account(env, who) {
  const id = who?.id;
  if (typeof id !== "string" || !/^wp:[1-9]\d*$/.test(id)) return null;
  return (await env.DB.prepare("SELECT id FROM accounts WHERE id=? AND status='active'").bind(id).first())?.id || null;
}
__name(account, "account");
async function readJson(req) {
  const raw = await req.text();
  if (raw.length > MAX_JSON) throw Object.assign(Error("B\u1EA3n ghi qu\xE1 l\u1EDBn"), { status: 413 });
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(Error("JSON kh\xF4ng h\u1EE3p l\u1EC7"), { status: 400 });
  }
}
__name(readJson, "readJson");
var normalizeClass = /* @__PURE__ */ __name((name) => name.trim().replace(/\s+/gu, " ").normalize("NFC").toLowerCase(), "normalizeClass");
async function classId(name) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalizeClass(name)));
  return "class-" + Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
__name(classId, "classId");
async function hasClassRecords(env) {
  try {
    const table = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sync_classes'").first();
    return table?.name === "sync_classes";
  } catch {
    return false;
  }
}
__name(hasClassRecords, "hasClassRecords");
async function changeSummary(env, owner, classes) {
  const count = /* @__PURE__ */ __name(async (table) => await env.DB.prepare("SELECT CAST(COUNT(*) AS TEXT) AS n,CAST(COALESCE(SUM(revision),0) AS TEXT) AS rev FROM " + table + " WHERE account_id=?").bind(owner).first(), "count");
  const r = await count("sync_records"), c = classes ? await count("sync_classes") : { n: "0", rev: "0" };
  const changeStamp = [r?.n, r?.rev, c?.n, c?.rev].map(String).join(":");
  let photoStamp = null, photoVersions = false;
  try {
    if (env.BUCKET) {
      const photos = await env.DB.prepare("SELECT result_id,sha256 FROM sync_photos WHERE account_id=? ORDER BY result_id LIMIT 10001").bind(owner).all();
      photoVersions = true;
      const rows = photos.results || [];
      if (rows.length <= 1e4) {
        const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(rows.map((p) => [p.result_id, p.sha256]))));
        photoStamp = Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, "0")).join("");
      }
    }
  } catch {
  }
  return { changeStamp, photoStamp, photoVersions };
}
__name(changeSummary, "changeSummary");
async function records(req, env, owner, classes = false) {
  const table = classes ? "sync_classes" : "sync_records";
  if (req.method === "GET") {
    const url = new URL(req.url), limit = Math.min(LIMIT, Math.max(1, Number(url.searchParams.get("limit") || LIMIT)));
    const offset = Number(url.searchParams.get("offset") || 0);
    if (!Number.isInteger(offset) || offset < 0 || offset > 5e5 || !Number.isInteger(limit)) return fail("Ph\xE2n trang kh\xF4ng h\u1EE3p l\u1EC7");
    const includePhotos = !classes && url.searchParams.get("photos") === "1" && Boolean(env.BUCKET);
    const extra = includePhotos ? ",(SELECT p.sha256 FROM sync_photos p WHERE p.account_id=sync_records.account_id AND p.result_id=sync_records.record_id AND sync_records.kind='result') AS photo_sha256" : "";
    const result = await env.DB.prepare("SELECT kind,record_id,revision,payload_json,updated_at,deleted_at" + extra + " FROM " + table + " WHERE account_id=? ORDER BY kind,record_id LIMIT ? OFFSET ?").bind(owner, limit, offset).all();
    const rows = (result.results || []).map(reader);
    return reply({ ok: true, records: rows, nextOffset: rows.length === limit ? offset + rows.length : null });
  }
  if (req.method !== "POST") return fail("Ph\u01B0\u01A1ng th\u1EE9c kh\xF4ng h\u1EE3p l\u1EC7", 405);
  const body = await readJson(req);
  const { kind, id, payload, baseRevision, deleted = false } = body || {};
  if (!(classes ? kind === "class" : validKind(kind)) || !validId(id) || !Number.isSafeInteger(baseRevision) || baseRevision < 0 || !payload || typeof payload !== "object" || Array.isArray(payload) || typeof deleted !== "boolean") return fail("B\u1EA3n ghi kh\xF4ng h\u1EE3p l\u1EC7");
  if (classes) {
    if (!deleted) {
      if (Object.keys(payload).some((k) => !["id", "name"].includes(k)) || payload.id !== id || typeof payload.name !== "string" || !payload.name.trim() || payload.name.length > 100 || /[\u0000-\u001f\u007f]/u.test(payload.name) || id !== await classId(payload.name)) return fail("T\xEAn l\u1EDBp ho\u1EB7c m\xE3 l\u1EDBp kh\xF4ng h\u1EE3p l\u1EC7");
    } else if (Object.keys(payload).length || !/^class-[a-f0-9]{64}$/.test(id)) return fail("Ch\u1EC9 nh\u1EADn tombstone l\u1EDBp h\u1EE3p l\u1EC7");
  }
  const data = JSON.stringify(payload);
  if (data.length > MAX_JSON - 400) return fail("B\u1EA3n ghi qu\xE1 l\u1EDBn", 413);
  const updated = await env.DB.prepare(
    "INSERT INTO " + table + "(account_id,kind,record_id,revision,payload_json,deleted_at) SELECT ?,?,?,?,?,? WHERE (?=0 OR EXISTS (SELECT 1 FROM " + table + " WHERE account_id=? AND kind=? AND record_id=?)) ON CONFLICT(account_id,kind,record_id) DO UPDATE SET revision=excluded.revision,payload_json=excluded.payload_json,deleted_at=excluded.deleted_at,updated_at=CURRENT_TIMESTAMP WHERE " + table + ".revision=?"
  ).bind(owner, kind, id, baseRevision + 1, data, deleted ? (/* @__PURE__ */ new Date()).toISOString() : null, baseRevision, owner, kind, id, baseRevision).run();
  if (!updated.meta?.changes) {
    const prior = await env.DB.prepare("SELECT kind,record_id,revision,payload_json,updated_at,deleted_at FROM " + table + " WHERE account_id=? AND kind=? AND record_id=?").bind(owner, kind, id).first();
    if (prior && Boolean(prior.deleted_at) === deleted) {
      if (prior.payload_json === data) return reply({ ok: true, duplicate: true, kind, id, revision: prior.revision });
      if (classes && !deleted) {
        const existing = JSON.parse(prior.payload_json);
        if (existing.id === id && normalizeClass(existing.name) === normalizeClass(payload.name)) return reply({ ok: true, duplicate: true, kind, id, revision: prior.revision });
      }
    }
    return reply({ ok: false, error: "Xung \u0111\u1ED9t d\u1EEF li\u1EC7u; kh\xF4ng ghi \u0111\xE8", current: prior ? reader(prior) : null }, 409);
  }
  return reply({ ok: true, kind, id, revision: baseRevision + 1 });
}
__name(records, "records");
async function photo(req, env, owner) {
  if (!env.BUCKET) return fail("Kho \u1EA3nh ch\u01B0a s\u1EB5n s\xE0ng", 503);
  const url = new URL(req.url), id = url.searchParams.get("resultId");
  if (!validId(id)) return fail("M\xE3 b\xE0i ch\u1EA5m kh\xF4ng h\u1EE3p l\u1EC7");
  const result = await env.DB.prepare("SELECT record_id FROM sync_records WHERE account_id=? AND kind='result' AND record_id=? AND deleted_at IS NULL").bind(owner, id).first();
  if (!result) return fail("H\xE3y \u0111\u1ED3ng b\u1ED9 b\xE0i ch\u1EA5m tr\u01B0\u1EDBc khi l\u01B0u \u1EA3nh", 409);
  if (req.method === "GET") {
    const meta = await env.DB.prepare("SELECT object_key,sha256,byte_size,metadata_json FROM sync_photos WHERE account_id=? AND result_id=?").bind(owner, id).first();
    if (!meta) return fail("Ch\u01B0a c\xF3 \u1EA3nh phi\u1EBFu", 404);
    const obj = await env.BUCKET.get(meta.object_key);
    if (!obj) return fail("\u1EA2nh phi\u1EBFu ch\u01B0a c\xF3 trong kho", 404);
    return new Response(obj.body, { headers: {
      "content-type": "image/jpeg",
      "cache-control": "private, no-store",
      "x-content-sha256": meta.sha256,
      "x-champro-photo-meta": btoa(String.fromCharCode(...new TextEncoder().encode(meta.metadata_json || "{}")))
    } });
  }
  if (req.method !== "POST") return fail("Ph\u01B0\u01A1ng th\u1EE9c kh\xF4ng h\u1EE3p l\u1EC7", 405);
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "image/jpeg") return fail("Ch\u1EC9 ch\u1EA5p nh\u1EADn JPEG");
  const length = Number(req.headers.get("content-length") || 0);
  if (length > MAX_PHOTO) return fail("\u1EA2nh v\u01B0\u1EE3t qu\xE1 2 MiB", 413);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length < 4 || bytes.length > MAX_PHOTO || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
    return fail("T\u1EC7p \u1EA3nh JPEG kh\xF4ng h\u1EE3p l\u1EC7", 400);
  const rawMeta = req.headers.get("x-photo-metadata") || "";
  if (rawMeta.length > 4096 || !/^[A-Za-z0-9+/=]*$/.test(rawMeta)) return fail("Th\xF4ng tin \u1EA3nh kh\xF4ng h\u1EE3p l\u1EC7");
  let parsedMeta, metaJson;
  try {
    metaJson = new TextDecoder().decode(Uint8Array.from(atob(rawMeta), (c) => c.charCodeAt(0)));
    parsedMeta = JSON.parse(metaJson);
  } catch {
    return fail("Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c th\xF4ng tin \u1EA3nh", 400);
  }
  if (!parsedMeta || !Array.isArray(parsedMeta.markers) || parsedMeta.markers.length !== 4 || parsedMeta.markers.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every((v) => typeof v === "number" && Number.isFinite(v))) || !["three", "120", "moet", "hiensoft"].includes(parsedMeta.form) || !Number.isInteger(parsedMeta.digits) || ![3, 4].includes(parsedMeta.digits) || typeof parsedMeta.examId !== "string" || parsedMeta.examId.length > 100 || !Number.isInteger(parsedMeta.angle || 0) || ![0, 90, 180, 270].includes(parsedMeta.angle || 0) || metaJson.length > 2e3) return fail("T\u1ECDa \u0111\u1ED9 \u1EA3nh kh\xF4ng h\u1EE3p l\u1EC7");
  metaJson = JSON.stringify({
    markers: parsedMeta.markers,
    form: parsedMeta.form,
    digits: parsedMeta.digits,
    examId: parsedMeta.examId,
    examCode: String(parsedMeta.examCode || "").slice(0, 4),
    angle: parsedMeta.angle || 0,
    createdAt: String(parsedMeta.createdAt || "").slice(0, 40)
  });
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const base = req.headers.get("x-photo-base-sha256") || "";
  if (base && !/^[a-f0-9]{64}$/.test(base)) return fail("Phi\xEAn b\u1EA3n \u1EA3nh kh\xF4ng h\u1EE3p l\u1EC7", 400);
  const key = "champro-sync/" + owner + "/photos/" + id + "/" + hash + ".jpg";
  const old = await env.DB.prepare("SELECT sha256 FROM sync_photos WHERE account_id=? AND result_id=?").bind(owner, id).first();
  if (old?.sha256 === hash) return reply({ ok: true, duplicate: true, resultId: id, sha256: hash, byteSize: bytes.length });
  if ((old?.sha256 || "") !== base) return reply({ ok: false, error: "Xung \u0111\u1ED9t \u1EA3nh phi\u1EBFu", currentSha256: old?.sha256 || null }, 409);
  await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: "image/jpeg" } });
  const updated = await env.DB.prepare(
    "INSERT INTO sync_photos(account_id,result_id,object_key,sha256,metadata_json,byte_size) SELECT ?,?,?,?,?,? WHERE (?='' OR EXISTS(SELECT 1 FROM sync_photos WHERE account_id=? AND result_id=?)) ON CONFLICT(account_id,result_id) DO UPDATE SET object_key=excluded.object_key,sha256=excluded.sha256,metadata_json=excluded.metadata_json,byte_size=excluded.byte_size,updated_at=CURRENT_TIMESTAMP WHERE sync_photos.sha256=?"
  ).bind(owner, id, key, hash, metaJson, bytes.length, base, owner, id, base).run();
  if (!updated.meta?.changes) {
    const current = await env.DB.prepare("SELECT sha256 FROM sync_photos WHERE account_id=? AND result_id=?").bind(owner, id).first();
    return reply({ ok: false, error: "Xung \u0111\u1ED9t \u1EA3nh phi\u1EBFu", currentSha256: current?.sha256 || null }, 409);
  }
  return reply({ ok: true, resultId: id, sha256: hash, byteSize: bytes.length });
}
__name(photo, "photo");
async function handleSync(req, env, who, path) {
  if (env.CHAMPRO_SYNC_ENABLED !== "1") return fail("\u0110\u1ED3ng b\u1ED9 \u0111ang \u0111\u01B0\u1EE3c ki\u1EC3m th\u1EED; ch\u01B0a k\xEDch ho\u1EA1t", 503);
  if (env.CHAMPRO_SYNC_QA_ONLY === "1") {
    const permitted = new Set(String(env.CHAMPRO_SYNC_QA_WP_IDS || "").split(",").map((x) => x.trim()).filter((x) => /^[1-9]\d*$/.test(x)));
    if (!permitted.has(String(who?.wpId || "")))
      return fail("T\xE0i kho\u1EA3n ch\u01B0a \u0111\u01B0\u1EE3c m\u1EDF \u0111\u1ED3ng b\u1ED9 th\u1EED nghi\u1EC7m", 403);
  }
  const owner = await account(env, who);
  if (!owner) return fail("T\xE0i kho\u1EA3n ch\u01B0a \u0111\u01B0\u1EE3c ph\xE9p \u0111\u1ED3ng b\u1ED9", 403);
  if (path === "/api/sync/status" && req.method === "GET") {
    const classRecords = await hasClassRecords(env);
    const summary = new URL(req.url).searchParams.get("summary") === "1" ? await changeSummary(env, owner, classRecords) : {};
    return reply({ ok: true, enabled: true, owner, classRecords, ...summary });
  }
  if (path === "/api/sync/records") return records(req, env, owner);
  if (path === "/api/sync/classes") {
    if (!await hasClassRecords(env)) return fail("\u0110\u1ED3ng b\u1ED9 l\u1EDBp ch\u01B0a \u0111\u01B0\u1EE3c m\u1EDF", 503);
    return records(req, env, owner, true);
  }
  if (path === "/api/sync/photo") return photo(req, env, owner);
  return fail("Kh\xF4ng t\xECm th\u1EA5y API", 404);
}
__name(handleSync, "handleSync");

// src/index.js
var encode = new TextEncoder();
var decode = new TextDecoder();
var reply2 = /* @__PURE__ */ __name((o, status = 200) => new Response(JSON.stringify(o), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
}), "reply");
function fromB64(s) {
  if (!/^[A-Za-z0-9_-]+$/.test(String(s || ""))) throw Error("Kh\xF4ng h\u1EE3p l\u1EC7");
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
}
__name(fromB64, "fromB64");
async function auth(req, env) {
  const match = /^Bearer ([A-Za-z0-9._-]{50,8192})$/.exec(req.headers.get("Authorization") || "");
  if (!match) throw Object.assign(Error("C\u1EA7n x\xE1c th\u1EF1c t\xE0i kho\u1EA3n"), { status: 401 });
  const t = match[1].split(".");
  if (t.length !== 3) throw Object.assign(Error("Phi\xEAn \u0111\u1ED3ng b\u1ED9 kh\xF4ng h\u1EE3p l\u1EC7"), { status: 401 });
  let head, claims;
  try {
    head = JSON.parse(decode.decode(fromB64(t[0])));
    claims = JSON.parse(decode.decode(fromB64(t[1])));
  } catch {
    throw Object.assign(Error("Phi\xEAn \u0111\u1ED3ng b\u1ED9 b\u1ECB l\u1ED7i"), { status: 401 });
  }
  const now = Math.floor(Date.now() / 1e3);
  if (head.alg !== "HS256" || head.typ !== "JWT" || claims.iss !== "https://mrhien.com" || claims.aud !== "champro-sync" || claims.scope !== "sync" || !/^[1-9]\d*$/.test(String(claims.sub || "")) || !/^(web|cp-[0-9a-f-]{36})$/i.test(String(claims.deviceId || "")) || !Number.isInteger(claims.iat) || claims.iat > now + 60 || !Number.isInteger(claims.exp) || claims.exp <= now || claims.exp > now + 660 || !env.CHAMPRO_SYNC_HMAC_SECRET || env.CHAMPRO_SYNC_HMAC_SECRET.length < 32)
    throw Object.assign(Error("Phi\xEAn \u0111\u1ED3ng b\u1ED9 h\u1EBFt h\u1EA1n ho\u1EB7c sai quy\u1EC1n"), { status: 401 });
  const key = await crypto.subtle.importKey(
    "raw",
    encode.encode(env.CHAMPRO_SYNC_HMAC_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const good = await crypto.subtle.verify("HMAC", key, fromB64(t[2]), encode.encode(t[0] + "." + t[1]));
  if (!good) throw Object.assign(Error("Ch\u1EEF k\xFD \u0111\u1ED3ng b\u1ED9 kh\xF4ng h\u1EE3p l\u1EC7"), { status: 401 });
  return { id: "wp:" + claims.sub, wpId: Number(claims.sub), deviceId: claims.deviceId };
}
__name(auth, "auth");
var index_default = {
  async fetch(req, env) {
    const path = new URL(req.url).pathname, origin = req.headers.get("Origin") || "";
    const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (origin && !allowed.includes(origin)) return reply2({ ok: false, error: "Ngu\u1ED3n truy c\u1EADp b\u1ECB ch\u1EB7n" }, 403);
    const cors = {
      "Access-Control-Allow-Origin": origin || "https://champro.mrhien.com",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Authorization,Content-Type,X-Photo-Metadata,X-Photo-Base-Sha256",
      "Access-Control-Expose-Headers": "X-Champro-Photo-Meta,X-Photo-Metadata,X-Content-Sha256",
      "Vary": "Origin",
      "Cache-Control": "no-store"
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let res;
    try {
      if (path === "/health" && req.method === "GET") res = reply2({ ok: true, service: "champro-sync" });
      else if (env.CHAMPRO_SYNC_ENABLED !== "1") res = reply2({ ok: false, error: "\u0110\u1ED3ng b\u1ED9 ch\u01B0a k\xEDch ho\u1EA1t" }, 503);
      else if (!env.DB || !env.BUCKET || !env.CHAMPRO_SYNC_HMAC_SECRET)
        res = reply2({ ok: false, error: "Thi\u1EBFu c\u1EA5u h\xECnh D1/R2 ho\u1EB7c kh\xF3a \u0111\u1ED3ng b\u1ED9" }, 503);
      else if (!path.startsWith("/api/sync/")) res = reply2({ ok: false, error: "Kh\xF4ng t\xECm th\u1EA5y API" }, 404);
      else res = await handleSync(req, env, await auth(req, env), path);
    } catch (e) {
      res = reply2({ ok: false, error: e.status ? e.message : "L\u1ED7i m\xE1y ch\u1EE7" }, e.status || 500);
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  }
};
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
