// ======================================
// 1. IMPORTS & APP SETUP
// ======================================

require("dotenv").config();

const express = require("express");
const path = require("path");
const mysql = require("mysql2/promise");
const { clerkMiddleware, getAuth } = require("@clerk/express");

const app = express();
const port = process.env.PORT || 8000;

const MANGADEX_API = "https://api.mangadex.org";
const MANGADEX_HEADERS = {
  "User-Agent": "MangaHubApp/1.0 (https://mangahub-1iof.onrender.com)"
};

// ======================================
// 2. TIDB CLOUD MYSQL POOL & TABLES
// ======================================

const dbUrl = process.env.MYSQL_URL || process.env.DATABASE_URL;

const pool = dbUrl
  ? mysql.createPool({
      uri: dbUrl,
      ssl: { rejectUnauthorized: true },
      waitForConnections: true,
      connectionLimit: 10
    })
  :mysql.createPool({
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
    console.log("TiDB Cloud tables verified (manga_views, watchlist)");
  } catch (err) {
    console.error("TiDB Cloud initialization error:", err.code, err.message);
  }
}

initDatabase();

// API response cache (prevents MangaDex rate-limiting)
const apiCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

function getCached(key) {
  const entry = apiCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    apiCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key, data) {
  apiCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

function extractEnglishText(obj, fallback = "") {
  if (!obj) return fallback;
  return obj.en || obj["ja-ro"] || Object.values(obj)[0] || fallback;
}


// ======================================
// 3. MIDDLEWARE (Static files BEFORE Clerk)
// ======================================

app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(
  clerkMiddleware({
    publishableKey: process.env.CLERK_PUBLISHABLE_KEY,
    secretKey: process.env.CLERK_SECRET_KEY
  })
);


// ======================================
// 4. IMAGE PROXY (Bypasses MangaDex Hotlink Block)
// ======================================

app.get("/api/proxy-image", async (req, res) => {
  const imageUrl = req.query.url;

  if (!imageUrl || !imageUrl.startsWith("https://")) {
    return res.status(400).send("Invalid image URL");
  }

  try {
    const response = await fetch(imageUrl, { headers: MANGADEX_HEADERS });
    if (!response.ok) {
      return res.status(response.status).send("Failed to fetch image");
    }

    const contentType = response.headers.get("content-type") || "image/jpeg";
    const buffer = Buffer.from(await response.arrayBuffer());

    res.set("Content-Type", contentType);
    res.set("Cache-Control", "public, max-age=86400");
    res.send(buffer);
  } catch (err) {
    console.error("Image proxy error:", err);
    res.status(500).send("Image proxy failed");
  }
});


// ======================================
// 5. PERSISTENT VIEW COUNTER ROUTES (TiDB)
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

app.post("/views/:id/increment", async (req, res) => {
  try {
    const views = await incrementMangaView(req.params.id);
    res.json({ success: true, views });
  } catch (err) {
    console.error("POST /views/increment error:", err.code, err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post("/increment-view", async (req, res) => {
  const { mangaId } = req.body;
  if (!mangaId) return res.status(400).json({ success: false });

  try {
    const views = await incrementMangaView(mangaId);
    res.json({ success: true, views });
  } catch (err) {
    console.error("POST /increment-view error:", err.code, err.message);
    res.status(500).json({ success: false });
  }
});

app.get("/views/:id", async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT views FROM manga_views WHERE manga_id = ?",
      [req.params.id]
    );
    res.json({ views: rows.length > 0 ? rows[0].views : 0 });
  } catch (err) {
    console.error("GET /views error:", err.code, err.message);
    res.json({ views: 0 });
  }
});


// ======================================
// 6. MANGADEX CATALOG, DETAILS & CHAPTER ROUTES
// ======================================

app.get("/api/manga", async (req, res) => {
  const search = (req.query.q || "").trim();
  const limit = Math.min(parseInt(req.query.limit, 10) || 12, 24);
  const cacheKey = `list:${search}:${limit}`;

  const cached = getCached(cacheKey);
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

    const response = await fetch(url, { headers: MANGADEX_HEADERS });
    const json = await response.json();

    const list = (json.data || []).map(item => {
      const coverRel = item.relationships.find(r => r.type === "cover_art");
      const fileName = coverRel?.attributes?.fileName;
      const rawCover = fileName
        ? `https://uploads.mangadex.org/covers/${item.id}/${fileName}.512.jpg`
        : "";

      return {
        id: item.id,
        slug: item.id,
        title: extractEnglishText(item.attributes.title, "Untitled"),
        description: extractEnglishText(item.attributes.description, "No description available."),
        cover_image: rawCover ? `/api/proxy-image?url=${encodeURIComponent(rawCover)}` : "/images/cover3.jpg"
      };
    });

    setCache(cacheKey, list);
    res.json(list);
  } catch (err) {
    console.error("MangaDex list error:", err);
    res.status(500).json({ message: "Failed to load manga list" });
  }
});

app.get("/api/manga/:id", async (req, res) => {
  const mangaId = req.params.id;
  const cacheKey = `detail:${mangaId}`;

  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  try {
    const [mangaRes, feedRes] = await Promise.all([
      fetch(`${MANGADEX_API}/manga/${mangaId}?includes[]=cover_art`, { headers: MANGADEX_HEADERS }),
      fetch(
        `${MANGADEX_API}/manga/${mangaId}/feed?translatedLanguage[]=en&order[chapter]=asc&limit=100`,
        { headers: MANGADEX_HEADERS }
      )
    ]);

    if (!mangaRes.ok) {
      return res.status(404).json({ message: "Manga not found" });
    }

    const mangaJson = await mangaRes.json();
    const feedJson = await feedRes.json();

    const item = mangaJson.data;
    const coverRel = item.relationships.find(r => r.type === "cover_art");
    const fileName = coverRel?.attributes?.fileName;
    const rawCover = fileName
      ? `https://uploads.mangadex.org/covers/${item.id}/${fileName}.512.jpg`
      : "";

    const tags = (item.attributes.tags || [])
      .filter(tag => ["genre", "theme", "format"].includes(tag.attributes?.group))
      .map(tag => ({
        name: extractEnglishText(tag.attributes.name, ""),
        group: tag.attributes.group
      }))
      .filter(t => t.name);

    const manga = {
      id: item.id,
      slug: item.id,
      title: extractEnglishText(item.attributes.title, "Untitled"),
      description: extractEnglishText(item.attributes.description, "No description available."),
      cover_image: rawCover ? `/api/proxy-image?url=${encodeURIComponent(rawCover)}` : "",
      status: item.attributes.status || "unknown",
      year: item.attributes.year || null,
      tags
    };

    const chapterMap = new Map();

    for (const ch of feedJson.data || []) {
      const chNum = ch.attributes.chapter || "0";
      const isExternal = Boolean(ch.attributes.externalUrl) || ch.attributes.pages === 0;
      const existing = chapterMap.get(chNum);

      if (!existing || (existing.isExternal && !isExternal)) {
        chapterMap.set(chNum, {
          id: ch.id,
          chapter: chNum,
          chapter_number: chNum,
          title: ch.attributes.title || `Chapter ${chNum}`,
          isExternal,
          externalUrl: ch.attributes.externalUrl || null
        });
      }
    }

    const chapters = Array.from(chapterMap.values());
    const payload = { manga, chapters };

    setCache(cacheKey, payload);
    res.json(payload);
  } catch (err) {
    console.error("MangaDex detail error:", err);
    res.status(500).json({ message: "Failed to load manga details" });
  }
});

app.get("/api/manga/:id/chapter/:chapterNumber", async (req, res) => {
  const { id: mangaId, chapterNumber } = req.params;
  const cacheKey = `pages:${mangaId}:${chapterNumber}`;

  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  try {
    let detail = getCached(`detail:${mangaId}`);
    if (!detail) {
      const detailRes = await fetch(`http://localhost:${port}/api/manga/${mangaId}`);
      detail = await detailRes.json();
    }

    const targetChapter = (detail.chapters || []).find(
      ch => String(ch.chapter_number) === String(chapterNumber)
    );

    if (!targetChapter) {
      return res.status(404).json({ message: "Chapter not found" });
    }

    const atHomeRes = await fetch(`${MANGADEX_API}/at-home/server/${targetChapter.id}`, {
      headers: MANGADEX_HEADERS
    });
    const atHomeJson = await atHomeRes.json();

    const baseUrl = atHomeJson.baseUrl;
    const hash = atHomeJson.chapter?.hash;
    const files = atHomeJson.chapter?.dataSaver || atHomeJson.chapter?.data || [];

    const pages = files.map((file, idx) => {
      const rawPageUrl = `${baseUrl}/data-saver/${hash}/${file}`;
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

    setCache(cacheKey, payload);
    res.json(payload);
  } catch (err) {
    console.error("MangaDex chapter pages error:", err);
    res.status(500).json({ message: "Failed to load chapter pages" });
  }
});

// ======================================
// 7. AI MANGA PAGE COLORIZATION (GRADIO)
// ======================================

let sharp = null;
try {
  sharp = require("sharp");
} catch {
  sharp = null;
}

const colorCache = new Map();
const rawImageCache = new Map();
const COLOR_CACHE_TTL = 15 * 60 * 1000;
const RAW_CACHE_TTL = 5 * 60 * 1000;

let workingSpaceId = null;
let cachedGradioClient = null;
let cachedEndpointInfo = null;
let connectPromise = null;
let gradioQueue = Promise.resolve();

const CANDIDATE_SPACES = [
  process.env.HF_COLORIZER_SPACE,
  "sharky172/manga-light-colorizer"
].filter(Boolean);

// Serialize Gradio Space calls so public Spaces with concurrency_limit=1 don't reject bursts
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

  const spaceId = [...new Set(CANDIDATE_SPACES)][0];
  if (!spaceId) return;

  connectToSpace(spaceId)
    .then(() => console.log("Pre-warmed Gradio Space:", spaceId))
    .catch(err => console.warn("Warmup failed:", spaceId, err?.message || err));
});

async function fetchRawMangaImageBlob(imageUrl) {
  const cachedRaw = rawImageCache.get(imageUrl);
  if (cachedRaw && Date.now() - cachedRaw.ts < RAW_CACHE_TTL) {
    return new Blob([cachedRaw.buffer], { type: cachedRaw.contentType });
  }

  let directUrl = imageUrl;
  if (imageUrl.startsWith("/api/proxy-image?url=")) {
    directUrl = decodeURIComponent(imageUrl.split("url=")[1]);
  } else if (!imageUrl.startsWith("http")) {
    directUrl = `http://localhost:${port}${imageUrl}`;
  }

  const imgRes = await fetch(directUrl, {
    headers: MANGADEX_HEADERS,
    signal: AbortSignal.timeout(12000)
  });
  if (!imgRes.ok) {
    throw new Error(`Image fetch failed (${imgRes.status})`);
  }

  let buffer = Buffer.from(await imgRes.arrayBuffer());
  let contentType = imgRes.headers.get("content-type") || "image/jpeg";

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

  rawImageCache.set(imageUrl, { buffer, contentType, ts: Date.now() });
  return new Blob([buffer], { type: contentType });
}

app.post("/api/colorize-page", async (req, res) => {
  try {
    const { imageUrl } = req.body;
    if (!imageUrl) {
      return res.status(400).json({ error: "imageUrl is required" });
    }

    const cached = colorCache.get(imageUrl);
    if (cached && Date.now() - cached.ts < COLOR_CACHE_TTL) {
      return res.json({ coloredUrl: cached.url });
    }

    const imageBlob = await fetchRawMangaImageBlob(imageUrl);
    const { handle_file } = await import("@gradio/client");

    const spaceId = workingSpaceId || [...new Set(CANDIDATE_SPACES)][0];
    if (!spaceId) {
      throw new Error("No colorizer Space configured");
    }

    let result;
    try {
      result = await enqueueGradioJob(() =>
        runColorizerOnSpace(spaceId, imageBlob, handle_file)
      );
    } catch (spaceErr) {
      // Reset stale client once and retry once
      workingSpaceId = null;
      cachedGradioClient = null;
      cachedEndpointInfo = null;
      result = await enqueueGradioJob(() =>
        runColorizerOnSpace(spaceId, imageBlob, handle_file)
      );
    }

    const output = Array.isArray(result?.data) ? result.data[0] : result?.data;
    const coloredUrl = typeof output === "string" ? output : output?.url;

    if (!coloredUrl) {
      throw new Error("Gradio Space returned no output image URL");
    }

    colorCache.set(imageUrl, { url: coloredUrl, ts: Date.now() });
    res.json({ coloredUrl });
  } catch (err) {
    console.error("Colorization failed:", err?.message || err);
    res.status(502).json({ error: err?.message || "Colorization service busy or unavailable" });
  }
});

// ======================================
// 8. PERSISTENT WATCHLIST ROUTES (TiDB + CLERK)
// ======================================

app.post("/save-manga", async (req, res) => {
  const auth = getAuth(req);

  if (!auth.isAuthenticated || !auth.userId) {
    return res.status(401).json({
      message: "Please login first (session not verified)"
    });
  }

  const userId = auth.userId;
  const slug = req.body.slug || req.body.id;
  const title = req.body.title || "Untitled";
  const coverImage = req.body.cover_image || req.body.coverImage || "";

  if (!slug) {
    return res.status(400).json({ message: "Invalid manga identifier" });
  }

  try {
    const [existing] = await pool.query(
      "SELECT id FROM watchlist WHERE user_id = ? AND slug = ? LIMIT 1",
      [userId, slug]
    );

    if (existing.length > 0) {
      return res.json({ message: "Manga already in your list" });
    }

    await pool.query(
      `INSERT INTO watchlist (user_id, slug, title, cover_image)
       VALUES (?, ?, ?, ?)`,
      [userId, slug, title, coverImage]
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
      "SELECT slug, title, cover_image FROM watchlist WHERE user_id = ? ORDER BY added_at DESC",
      [auth.userId]
    );
    res.json(rows);
  } catch (err) {
    console.error("GET /watchlist-data error:", err.code, err.message);
    res.status(500).json([]);
  }
});

app.delete("/remove-manga/:slug", async (req, res) => {
  const auth = getAuth(req);

  if (!auth.isAuthenticated || !auth.userId) {
    return res.status(401).json({ message: "Please login first" });
  }

  try {
    await pool.query(
      "DELETE FROM watchlist WHERE user_id = ? AND slug = ?",
      [auth.userId, req.params.slug]
    );
    res.json({ message: "Removed from your list" });
  } catch (err) {
    console.error("DELETE /remove-manga error:", err.code, err.message);
    res.status(500).json({ message: "Failed to remove manga" });
  }
});
// ======================================
// 9. PAGE & AUTH HELPER ROUTES
// ======================================

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "home.html"));
});

app.get("/error", (req, res) => {
  res.send("Login Failed. Please try again.");
});


// ======================================
// 10. START SERVER
// ======================================

app.listen(port, () => {
  console.log(`App running at http://localhost:${port}`);
});