// ======================================
// 1. IMPORTS & APP SETUP
// ======================================

require("dotenv").config();

const express = require("express");
const path = require("path");
const net = require("net");
const mysql = require("mysql2/promise");
const { clerkMiddleware, getAuth } = require("@clerk/express");

const app = express();
const port = process.env.PORT || 8000;

const MANGADEX_API = "https://api.mangadex.org";
const MANGADEX_HEADERS = {
  "User-Agent": "MangaHubApp/1.0 (https://mangahub-1iof.onrender.com)"
};

const MANGA_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 12000;

// ======================================
// 2. BOUNDED TTL CACHE & HELPERS
// ======================================

class BoundedTTLCache {
  constructor(ttlMs, maxEntries = 200) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    // Refresh insertion order for basic LRU behavior
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    const now = Date.now();
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      for (const [k, entry] of this.store) {
        if (now > entry.expiresAt) {
          this.store.delete(k);
        }
      }
      while (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value;
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: now + this.ttlMs });
  }
}

const apiCache = new BoundedTTLCache(5 * 60 * 1000, 200);
const colorCache = new BoundedTTLCache(15 * 60 * 1000, 150);
const rawImageCache = new BoundedTTLCache(5 * 60 * 1000, 50);
const allowedImageOrigins = new BoundedTTLCache(60 * 60 * 1000, 150);

function extractEnglishText(obj, fallback = "") {
  if (!obj) return fallback;
  return obj.en || obj["ja-ro"] || Object.values(obj)[0] || fallback;
}

function isValidMangaId(id) {
  return typeof id === "string" && MANGA_ID_REGEX.test(id);
}

function isPrivateIpOrHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split(".").map(Number);
    const [a, b] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return true;
    }
  } else if (ipVersion === 6) {
    if (
      host === "::" ||
      host === "::1" ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe80:") ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
  }
  return false;
}

function isAllowedImageUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.length > 2048) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase();
  if (isPrivateIpOrHost(host)) return false;

  if (
    host === "uploads.mangadex.org" ||
    host.endsWith(".mangadex.org") ||
    host.endsWith(".mangadex.network") ||
    allowedImageOrigins.get(parsed.origin) === true
  ) {
    return true;
  }

  return false;
}

function isSafeCoverInput(value) {
  if (!value) return true;
  if (typeof value !== "string" || value.length > 2048) return false;
  if (value.startsWith("/api/proxy-image?")) {
    try {
      const parsed = new URL(value, "http://localhost");
      return isAllowedImageUrl(parsed.searchParams.get("url"));
    } catch {
      return false;
    }
  }
  if (value.startsWith("/uploads/")) return true;
  return isAllowedImageUrl(value);
}

function compareChapters(a, b) {
  const numA = Number.parseFloat(a.chapter);
  const numB = Number.parseFloat(b.chapter);
  const validA = Number.isFinite(numA);
  const validB = Number.isFinite(numB);
  if (validA && validB && numA !== numB) return numA - numB;
  if (validA && !validB) return -1;
  if (!validA && validB) return 1;
  return String(a.chapter).localeCompare(String(b.chapter));
}

function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    let entry = hits.get(key);

    if (!entry || now > entry.resetAt) {
      if (hits.size > 2000) {
        for (const [k, v] of hits) {
          if (now > v.resetAt) hits.delete(k);
        }
      }
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;
    if (entry.count > max) {
      return res.status(429).json({ message: "Too many requests. Please slow down." });
    }
    return next();
  };
}

const proxyLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 180 });
const writeLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60 });
const colorizeLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30 });

// ======================================
// 3. TIDB CLOUD MYSQL POOL & TABLES
// ======================================

const dbUrl = process.env.MYSQL_URL || process.env.DATABASE_URL;

const pool = dbUrl
  ? mysql.createPool({
      uri: dbUrl,
      ssl: { rejectUnauthorized: true },
      waitForConnections: true,
      connectionLimit: 10
    })
  : mysql.createPool({
      host: process.env.MYSQLHOST || process.env.DB_HOST,
      port: Number(process.env.MYSQLPORT || process.env.DB_PORT || 4000),
      user: process.env.MYSQLUSER || process.env.DB_USER,
      password: process.env.MYSQLPASSWORD || process.env.DB_PASSWORD,
      database: process.env.MYSQLDATABASE || process.env.DB_NAME || "defaultdb",
      ssl: { rejectUnauthorized: true },
      waitForConnections: true,
      connectionLimit: 10
    });

async function initDatabase() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS manga_views (
        manga_id VARCHAR(128) PRIMARY KEY,
        views INT NOT NULL DEFAULT 0
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS watchlist (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id VARCHAR(128) NOT NULL,
        slug VARCHAR(128) NOT NULL,
        title VARCHAR(255) NOT NULL,
        cover_image TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY unique_user_manga (user_id, slug)
      )
    `);

    const [cols] = await pool.query("SHOW COLUMNS FROM watchlist LIKE 'created_at'");
    if (cols.length === 0) {
      await pool.query(
        "ALTER TABLE watchlist ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
      );
    }

    console.log("TiDB Cloud tables verified (manga_views, watchlist)");
  } catch (err) {
    console.error("TiDB Cloud initialization error:", err.code, err.message);
  }
}

initDatabase();

// ======================================
// 4. SECURITY HEADERS & MIDDLEWARE
// ======================================

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: true, limit: "64kb" }));
app.use(express.json({ limit: "64kb" }));
app.use(
  clerkMiddleware({
    publishableKey: process.env.CLERK_PUBLISHABLE_KEY,
    secretKey: process.env.CLERK_SECRET_KEY
  })
);

// ======================================
// 5. IMAGE PROXY (Allowlisted MangaDex Hosts)
// ======================================

async function fetchValidatedImageBuffer(imageUrl) {
  if (!isAllowedImageUrl(imageUrl)) {
    const err = new Error("Image URL not allowed");
    err.statusCode = 400;
    throw err;
  }

  const response = await fetch(imageUrl, {
    headers: MANGADEX_HEADERS,
    redirect: "error",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
  });

  if (!response.ok) {
    const err = new Error(`Failed to fetch image (${response.status})`);
    err.statusCode = response.status >= 400 && response.status < 600 ? response.status : 502;
    throw err;
  }

  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!contentType.startsWith("image/") || contentType === "image/svg+xml") {
    const err = new Error("Unsupported upstream content type");
    err.statusCode = 415;
    throw err;
  }

  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength > MAX_IMAGE_BYTES) {
    const err = new Error("Image exceeds maximum allowed size");
    err.statusCode = 413;
    throw err;
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error("Image exceeds maximum allowed size");
    err.statusCode = 413;
    throw err;
  }

  return { buffer, contentType };
}

app.get("/api/proxy-image", proxyLimiter, async (req, res) => {
  const imageUrl = req.query.url;

  if (!isAllowedImageUrl(imageUrl)) {
    return res.status(400).send("Invalid or disallowed image URL");
  }

  try {
    const { buffer, contentType } = await fetchValidatedImageBuffer(imageUrl);
    res.set("Content-Type", contentType);
    res.set("Cache-Control", "public, max-age=86400");
    res.send(buffer);
  } catch (err) {
    const status = err.statusCode || 502;
    if (status >= 500) {
      console.error("Image proxy error:", err.message);
    }
    res.status(status).send(status === 400 ? "Invalid image URL" : "Image proxy failed");
  }
});

// ======================================
// 6. PERSISTENT VIEW COUNTER ROUTES (TiDB)
// ======================================

async function incrementMangaView(mangaId) {
  await pool.query(
    `INSERT INTO manga_views (manga_id, views)
     VALUES (?, 1)
     ON DUPLICATE KEY UPDATE views = views + 1`,
    [mangaId]
  );
  const [rows] = await pool.query(
    "SELECT views FROM manga_views WHERE manga_id = ?",
    [mangaId]
  );
  return rows[0]?.views || 1;
}

app.post("/views/:id/increment", writeLimiter, async (req, res) => {
  const mangaId = req.params.id;
  if (!isValidMangaId(mangaId)) {
    return res.status(400).json({ success: false, message: "Invalid manga ID" });
  }

  try {
    const views = await incrementMangaView(mangaId);
    res.json({ success: true, views });
  } catch (err) {
    console.error("POST /views/increment error:", err.code, err.message);
    res.status(500).json({ success: false, message: "Failed to update views" });
  }
});

app.post("/increment-view", writeLimiter, async (req, res) => {
  const { mangaId } = req.body || {};
  if (!isValidMangaId(mangaId)) {
    return res.status(400).json({ success: false, message: "Invalid manga ID" });
  }

  try {
    const views = await incrementMangaView(mangaId);
    res.json({ success: true, views });
  } catch (err) {
    console.error("POST /increment-view error:", err.code, err.message);
    res.status(500).json({ success: false });
  }
});

app.get("/views/:id", async (req, res) => {
  const mangaId = req.params.id;
  if (!isValidMangaId(mangaId)) {
    return res.status(400).json({ views: 0 });
  }

  try {
    const [rows] = await pool.query(
      "SELECT views FROM manga_views WHERE manga_id = ?",
      [mangaId]
    );
    res.json({ views: rows.length > 0 ? rows[0].views : 0 });
  } catch (err) {
    console.error("GET /views error:", err.code, err.message);
    res.json({ views: 0 });
  }
});

// ======================================
// 7. MANGADEX CATALOG, DETAILS & CHAPTER ROUTES
// ======================================

app.get("/api/manga", async (req, res) => {
  const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
  const parsedLimit = Number.parseInt(req.query.limit, 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 24) : 12;
  const cacheKey = `list:${search}:${limit}`;

  const cached = apiCache.get(cacheKey);
  if (cached) return res.json(cached);

  try {
    const url = new URL(`${MANGADEX_API}/manga`);
    url.searchParams.set("limit", String(limit));
    url.searchParams.append("includes[]", "cover_art");
    url.searchParams.append("contentRating[]", "safe");
    url.searchParams.append("contentRating[]", "suggestive");

    if (search) {
      url.searchParams.set("title", search);
      url.searchParams.set("order[relevance]", "desc");
      url.searchParams.set("order[followedCount]", "desc");
    } else {
      url.searchParams.set("order[followedCount]", "desc");
    }

    const response = await fetch(url, {
      headers: MANGADEX_HEADERS,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    });
    if (!response.ok) {
      return res.status(502).json({ message: "Upstream MangaDex catalog unavailable" });
    }

    const json = await response.json();
    const list = (json.data || []).map(item => {
      const coverRel = (item.relationships || []).find(r => r.type === "cover_art");
      const fileName = coverRel?.attributes?.fileName;
      const rawCover = fileName
        ? `https://uploads.mangadex.org/covers/${item.id}/${fileName}.512.jpg`
        : "";

      return {
        id: item.id,
        slug: item.id,
        title: extractEnglishText(item.attributes?.title, "Untitled"),
        description: extractEnglishText(item.attributes?.description, "No description available."),
        cover_image: rawCover ? `/api/proxy-image?url=${encodeURIComponent(rawCover)}` : ""
      };
    });

    apiCache.set(cacheKey, list);
    res.json(list);
  } catch (err) {
    console.error("MangaDex list error:", err.message);
    res.status(502).json({ message: "Failed to load manga list" });
  }
});

async function fetchMangaFeedChapters(mangaId) {
  const limit = 100;
  const maxPages = 5;
  const allChapters = [];

  for (let page = 0; page < maxPages; page++) {
    const offset = page * limit;
    const feedUrl =
      `${MANGADEX_API}/manga/${encodeURIComponent(mangaId)}/feed` +
      `?translatedLanguage[]=en&order[chapter]=asc&limit=${limit}&offset=${offset}`;

    const feedRes = await fetch(feedUrl, {
      headers: MANGADEX_HEADERS,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    });

    if (!feedRes.ok) {
      if (page === 0) {
        const err = new Error(`Failed to fetch chapter feed (${feedRes.status})`);
        err.statusCode = 502;
        throw err;
      }
      break;
    }

    const feedJson = await feedRes.json();
    const batch = Array.isArray(feedJson.data) ? feedJson.data : [];
    allChapters.push(...batch);

    const total = typeof feedJson.total === "number" ? feedJson.total : batch.length;
    if (batch.length < limit || offset + batch.length >= total) {
      break;
    }
  }

  return allChapters;
}

async function fetchMangaDetail(mangaId) {
  const cacheKey = `detail:${mangaId}`;
  const cached = apiCache.get(cacheKey);
  if (cached) return cached;

  const [mangaRes, feedChapters] = await Promise.all([
    fetch(`${MANGADEX_API}/manga/${encodeURIComponent(mangaId)}?includes[]=cover_art`, {
      headers: MANGADEX_HEADERS,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    }),
    fetchMangaFeedChapters(mangaId)
  ]);

  if (!mangaRes.ok) {
    const err = new Error("Manga not found");
    err.statusCode = mangaRes.status === 404 ? 404 : 502;
    throw err;
  }

  const mangaJson = await mangaRes.json();
  const item = mangaJson.data;
  if (!item) {
    const err = new Error("Manga not found");
    err.statusCode = 404;
    throw err;
  }

  const coverRel = (item.relationships || []).find(r => r.type === "cover_art");
  const fileName = coverRel?.attributes?.fileName;
  const rawCover = fileName
    ? `https://uploads.mangadex.org/covers/${item.id}/${fileName}.512.jpg`
    : "";

  const tags = (item.attributes?.tags || [])
    .filter(tag => ["genre", "theme", "format"].includes(tag.attributes?.group))
    .map(tag => ({
      name: extractEnglishText(tag.attributes?.name, ""),
      group: tag.attributes?.group
    }))
    .filter(t => t.name);

  const manga = {
    id: item.id,
    slug: item.id,
    title: extractEnglishText(item.attributes?.title, "Untitled"),
    description: extractEnglishText(item.attributes?.description, "No description available."),
    cover_image: rawCover ? `/api/proxy-image?url=${encodeURIComponent(rawCover)}` : "",
    status: item.attributes?.status || "unknown",
    year: item.attributes?.year || null,
    tags
  };

  const chapterMap = new Map();

  for (const ch of feedChapters) {
    const chNum = ch.attributes?.chapter || "0";
    const isExternal = Boolean(ch.attributes?.externalUrl) || ch.attributes?.pages === 0;
    const existing = chapterMap.get(chNum);

    if (!existing || (existing.isExternal && !isExternal)) {
      chapterMap.set(chNum, {
        id: ch.id,
        chapter: chNum,
        chapter_number: chNum,
        title: ch.attributes?.title || `Chapter ${chNum}`,
        isExternal,
        externalUrl: ch.attributes?.externalUrl || null
      });
    }
  }

  const chapters = Array.from(chapterMap.values()).sort(compareChapters);
  const payload = { manga, chapters };

  apiCache.set(cacheKey, payload);
  return payload;
}

app.get("/api/manga/:id", async (req, res) => {
  const mangaId = req.params.id;
  if (!isValidMangaId(mangaId)) {
    return res.status(400).json({ message: "Invalid manga ID" });
  }

  try {
    const payload = await fetchMangaDetail(mangaId);
    res.json(payload);
  } catch (err) {
    const status = err.statusCode || 502;
    if (status >= 500) console.error("MangaDex detail error:", err.message);
    res.status(status).json({ message: status === 404 ? "Manga not found" : "Failed to load manga details" });
  }
});

app.get("/api/manga/:id/chapter/:chapterNumber", async (req, res) => {
  const { id: mangaId, chapterNumber } = req.params;
  if (!isValidMangaId(mangaId)) {
    return res.status(400).json({ message: "Invalid manga ID" });
  }

  const cacheKey = `pages:${mangaId}:${chapterNumber}`;
  const cached = apiCache.get(cacheKey);
  if (cached) return res.json(cached);

  try {
    const detail = await fetchMangaDetail(mangaId);
    const targetChapter = (detail.chapters || []).find(
      ch => String(ch.chapter_number) === String(chapterNumber)
    );

    if (!targetChapter) {
      return res.status(404).json({ message: "Chapter not found" });
    }

    const atHomeRes = await fetch(
      `${MANGADEX_API}/at-home/server/${encodeURIComponent(targetChapter.id)}`,
      {
        headers: MANGADEX_HEADERS,
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
      }
    );

    if (!atHomeRes.ok) {
      return res.status(502).json({ message: "Failed to reach MangaDex image server" });
    }

    const atHomeJson = await atHomeRes.json();
    const baseUrl = atHomeJson.baseUrl;
    const hash = atHomeJson.chapter?.hash;
    const dataSaverFiles = Array.isArray(atHomeJson.chapter?.dataSaver)
      ? atHomeJson.chapter.dataSaver
      : [];
    const fullDataFiles = Array.isArray(atHomeJson.chapter?.data)
      ? atHomeJson.chapter.data
      : [];
    const useDataSaver = dataSaverFiles.length > 0;
    const files = useDataSaver ? dataSaverFiles : fullDataFiles;
    const qualityFolder = useDataSaver ? "data-saver" : "data";

    if (!baseUrl || !hash) {
      return res.status(502).json({ message: "Invalid MangaDex server response" });
    }

    try {
      const parsedBase = new URL(baseUrl);
      if (parsedBase.protocol === "https:" && !isPrivateIpOrHost(parsedBase.hostname)) {
        allowedImageOrigins.set(parsedBase.origin, true);
      }
    } catch {
      return res.status(502).json({ message: "Invalid MangaDex image server URL" });
    }

    const pages = files.map((file, idx) => {
      const rawPageUrl = `${baseUrl}/${qualityFolder}/${hash}/${file}`;
      return {
        page_number: idx + 1,
        image_path: `/api/proxy-image?url=${encodeURIComponent(rawPageUrl)}`
      };
    });

    const payload = {
      title: detail.manga.title,
      chapter: chapterNumber,
      pages
    };

    apiCache.set(cacheKey, payload);
    res.json(payload);
  } catch (err) {
    const status = err.statusCode || 502;
    if (status >= 500) console.error("MangaDex chapter pages error:", err.message);
    res.status(status).json({ message: status === 404 ? "Chapter not found" : "Failed to load chapter pages" });
  }
});

// ======================================
// 8. AI MANGA PAGE COLORIZATION (GRADIO)
// ======================================

let sharp = null;
try {
  sharp = require("sharp");
} catch {
  sharp = null;
}

let workingSpaceId = null;
let cachedGradioClient = null;
let cachedEndpointInfo = null;
let connectPromise = null;
let gradioQueue = Promise.resolve();

const CANDIDATE_SPACES = [
  ...new Set([process.env.HF_COLORIZER_SPACE, "sharky172/manga-light-colorizer"].filter(Boolean))
];

function enqueueGradioJob(fn) {
  const next = gradioQueue.then(() => fn());
  gradioQueue = next.catch(() => {});
  return next;
}

async function connectToSpace(spaceId) {
  if (cachedGradioClient && workingSpaceId === spaceId) {
    return { client: cachedGradioClient, apiInfo: cachedEndpointInfo };
  }
  if (connectPromise) {
    return connectPromise;
  }

  connectPromise = (async () => {
    try {
      const { Client } = await import("@gradio/client");
      const client = await Client.connect(spaceId, {
        token: process.env.HF_TOKEN || undefined
      });
      const apiInfo = await client.view_api();
      workingSpaceId = spaceId;
      cachedGradioClient = client;
      cachedEndpointInfo = apiInfo;
      return { client, apiInfo };
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

async function runColorizerOnSpace(spaceId, imageBlob, handle_file) {
  const { client, apiInfo } = await connectToSpace(spaceId);
  const namedEndpoints = apiInfo?.named_endpoints || {};
  const namedKeys = Object.keys(namedEndpoints);

  if (namedKeys.length > 0) {
    const endpointName = namedKeys[0];
    const params = namedEndpoints[endpointName]?.parameters || [];
    const namedPayload = {};
    let hasNames = false;

    params.forEach((param, idx) => {
      const key = param.parameter_name || param.label;
      if (key) {
        hasNames = true;
        namedPayload[key] =
          idx === 0
            ? handle_file(imageBlob)
            : (param.parameter_default ?? param.default ?? null);
      }
    });

    if (hasNames) {
      return await client.predict(endpointName, namedPayload);
    }
    const positional = params.map((param, idx) =>
      idx === 0 ? handle_file(imageBlob) : (param.parameter_default ?? param.default ?? null)
    );
    return await client.predict(
      endpointName,
      positional.length > 0 ? positional : [handle_file(imageBlob)]
    );
  }

  return await client.predict(0, [handle_file(imageBlob)]);
}

app.get("/api/colorizer-warmup", async (req, res) => {
  res.json({ warming: true });
  if (cachedGradioClient || connectPromise) return;

  const spaceId = CANDIDATE_SPACES[0];
  if (!spaceId) return;

  connectToSpace(spaceId)
    .then(() => console.log("Pre-warmed Gradio Space:", spaceId))
    .catch(err => console.warn("Warmup failed:", spaceId, err?.message || err));
});

async function fetchRawMangaImageBlob(imageUrl) {
  const cachedRaw = rawImageCache.get(imageUrl);
  if (cachedRaw) {
    return new Blob([cachedRaw.buffer], { type: cachedRaw.contentType });
  }

  let directUrl = imageUrl;
  if (typeof imageUrl === "string" && imageUrl.startsWith("/api/proxy-image")) {
    let parsedProxy;
    try {
      parsedProxy = new URL(imageUrl, "http://localhost");
    } catch {
      const err = new Error("Invalid proxy image URL");
      err.statusCode = 400;
      throw err;
    }
    directUrl = parsedProxy.searchParams.get("url") || "";
  }

  let { buffer, contentType } = await fetchValidatedImageBuffer(directUrl);

  if (sharp) {
    try {
      buffer = await sharp(buffer)
        .resize({ width: 768, withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      contentType = "image/jpeg";
    } catch (resizeErr) {
      console.warn("Sharp resize skipped, using original buffer:", resizeErr.message);
    }
  }

  rawImageCache.set(imageUrl, { buffer, contentType });
  return new Blob([buffer], { type: contentType });
}

app.post("/api/colorize-page", colorizeLimiter, async (req, res) => {
  try {
    const { imageUrl } = req.body || {};
    if (!imageUrl || typeof imageUrl !== "string") {
      return res.status(400).json({ error: "imageUrl is required" });
    }

    const cached = colorCache.get(imageUrl);
    if (cached) {
      return res.json({ coloredUrl: cached });
    }

    const imageBlob = await fetchRawMangaImageBlob(imageUrl);
    const { handle_file } = await import("@gradio/client");

    const spacesToTry = workingSpaceId
      ? [workingSpaceId, ...CANDIDATE_SPACES.filter(s => s !== workingSpaceId)]
      : [...CANDIDATE_SPACES];

    if (spacesToTry.length === 0) {
      throw new Error("No colorizer Space configured");
    }

    let result = null;
    let lastErr = null;

    for (const spaceId of spacesToTry) {
      try {
        result = await enqueueGradioJob(() =>
          runColorizerOnSpace(spaceId, imageBlob, handle_file)
        );
        break;
      } catch (spaceErr) {
        lastErr = spaceErr;
        workingSpaceId = null;
        cachedGradioClient = null;
        cachedEndpointInfo = null;
      }
    }

    if (!result) {
      throw lastErr || new Error("Colorizer Spaces unavailable");
    }

    const output = Array.isArray(result?.data) ? result.data[0] : result?.data;
    const coloredUrl = typeof output === "string" ? output : output?.url;

    if (!coloredUrl || typeof coloredUrl !== "string" || !coloredUrl.startsWith("https://")) {
      throw new Error("Gradio Space returned invalid output image URL");
    }

    colorCache.set(imageUrl, coloredUrl);
    res.json({ coloredUrl });
  } catch (err) {
    const status = err.statusCode === 400 ? 400 : 502;
    console.error("Colorization failed:", err?.message || err);
    res.status(status).json({ error: err?.message || "Colorization service busy or unavailable" });
  }
});

// ======================================
// 9. PERSISTENT WATCHLIST ROUTES (TiDB + CLERK)
// ======================================

app.post("/save-manga", writeLimiter, async (req, res) => {
  const auth = getAuth(req);

  if (!auth.isAuthenticated || !auth.userId) {
    return res.status(401).json({
      message: "Please login first (session not verified)"
    });
  }

  const userId = auth.userId;
  const rawSlug = req.body?.slug || req.body?.id;
  const rawTitle = req.body?.title;
  const rawCover = req.body?.cover_image || req.body?.coverImage || "";

  if (!isValidMangaId(rawSlug)) {
    return res.status(400).json({ message: "Invalid manga identifier" });
  }

  const title =
    typeof rawTitle === "string" && rawTitle.trim()
      ? rawTitle.trim().slice(0, 255)
      : "Untitled";
  const coverImage = isSafeCoverInput(rawCover) ? rawCover : "";

  try {
    const [existing] = await pool.query(
      "SELECT id FROM watchlist WHERE user_id = ? AND slug = ? LIMIT 1",
      [userId, rawSlug]
    );

    if (existing.length > 0) {
      return res.json({ message: "Manga already in your list" });
    }

    await pool.query(
      `INSERT INTO watchlist (user_id, slug, title, cover_image)
       VALUES (?, ?, ?, ?)`,
      [userId, rawSlug, title, coverImage]
    );

    res.json({ message: "Manga added to your list" });
  } catch (err) {
    console.error("POST /save-manga error:", err.code, err.message);
    res.status(500).json({ message: "Failed to save manga" });
  }
});

app.get("/watchlist-data", async (req, res) => {
  const auth = getAuth(req);

  if (!auth.isAuthenticated || !auth.userId) {
    return res.status(401).json([]);
  }

  try {
    const [rows] = await pool.query(
      "SELECT slug, title, cover_image FROM watchlist WHERE user_id = ? ORDER BY created_at DESC, id DESC",
      [auth.userId]
    );
    res.json(rows);
  } catch (err) {
    console.error("GET /watchlist-data error:", err.code, err.message);
    res.status(500).json([]);
  }
});

app.delete("/remove-manga/:slug", writeLimiter, async (req, res) => {
  const auth = getAuth(req);

  if (!auth.isAuthenticated || !auth.userId) {
    return res.status(401).json({ message: "Please login first" });
  }

  const slug = req.params.slug;
  if (!isValidMangaId(slug)) {
    return res.status(400).json({ message: "Invalid manga identifier" });
  }

  try {
    await pool.query(
      "DELETE FROM watchlist WHERE user_id = ? AND slug = ?",
      [auth.userId, slug]
    );
    res.json({ message: "Removed from your list" });
  } catch (err) {
    console.error("DELETE /remove-manga error:", err.code, err.message);
    res.status(500).json({ message: "Failed to remove manga" });
  }
});

// ======================================
// 10. PAGE, AUTH HELPER & ERROR ROUTES
// ======================================

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "home.html"));
});

app.get("/sso-callback", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "sso-callback.html"));
});

app.get("/error", (req, res) => {
  res.send("Login Failed. Please try again.");
});

app.use((err, req, res, next) => {
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON payload" });
  }
  console.error("Unhandled server error:", err?.message || err);
  if (res.headersSent) return next(err);
  return res.status(err?.status || 500).json({ message: "Internal server error" });
});

// ======================================
// 11. START SERVER
// ======================================

app.listen(port, () => {
  console.log(`App running at http://localhost:${port}`);
});
