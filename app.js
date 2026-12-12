// ======================================
// 1. IMPORTS & APP SETUP
// ======================================

require("dotenv").config();

const express = require("express");
const path = require("path");
const { clerkMiddleware, getAuth } = require("@clerk/express");

const app = express();
const port = process.env.PORT || 8000;

const MANGADEX_API = "https://api.mangadex.org";
const MANGADEX_HEADERS = {
  "User-Agent": "MangaHubApp/1.0 (https://mangahub-1iof.onrender.com)"
};

// In-memory stores & API cache (prevents rate-limiting & survives without external MySQL)
const watchlists = {};
const mangaViews = {};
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
// 2. MIDDLEWARE (Static files BEFORE Clerk)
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
// 3. IMAGE PROXY (Bypasses MangaDex Hotlink Block)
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
    res.set("Cache-Control", "public, max-age=86400"); // Cache images in browser for 24h
    res.send(buffer);
  } catch (err) {
    console.error("Image proxy error:", err);
    res.status(500).send("Image proxy failed");
  }
});


// ======================================
// 4. VIEW COUNTER ROUTES
// ======================================

app.post("/increment-view", (req, res) => {
  const { mangaId } = req.body;
  if (!mangaId) return res.status(400).json({ success: false });

  mangaViews[mangaId] = (mangaViews[mangaId] || 0) + 1;
  res.json({ success: true, views: mangaViews[mangaId] });
});

app.get("/views/:id", (req, res) => {
  const mangaId = req.params.id;
  res.json({ views: mangaViews[mangaId] || 0 });
});


// ======================================
// 5. MANGADEX CATALOG, DETAILS & CHAPTER ROUTES
// ======================================

// Search or list popular manga (for Home carousels & Search bar)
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


// Get single manga details + English chapters (matches manga-detail.js)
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

// Extract genres, themes, and format badges from MangaDex tags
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
      status: item.attributes.status || "unknown", // e.g., "ongoing", "completed"
      year: item.attributes.year || null,
      tags
    };

    // Deduplicate chapters by chapter number, preferring readable MangaDex-hosted chapters over external links
    const chapterMap = new Map();

    for (const ch of feedJson.data || []) {
      const chNum = ch.attributes.chapter || "0";
      const isExternal = Boolean(ch.attributes.externalUrl) || ch.attributes.pages === 0;
      const existing = chapterMap.get(chNum);

      // Keep if unseen, or replace an external link with a readable MangaDex chapter
      if (!existing || (existing.isExternal && !isExternal)) {
        chapterMap.set(chNum, {
          id: ch.id,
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

// Get chapter pages (matches reader.js: /api/manga/:id/chapter/:chapterNumber)
app.get("/api/manga/:id/chapter/:chapterNumber", async (req, res) => {
  const { id: mangaId, chapterNumber } = req.params;
  const cacheKey = `pages:${mangaId}:${chapterNumber}`;

  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  try {
    // Reuse cached manga detail if available to find the MangaDex chapter UUID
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
// PERSISTENT MANGA VIEW COUNTS (TiDB)
// ======================================
app.get("/views/:id", async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT views FROM manga_views WHERE manga_id = ?",
      [req.params.id]
    );
    res.json({ views: rows.length > 0 ? rows[0].views : 0 });
  } catch (err) {
    console.error("Failed to fetch views:", err.message);
    res.json({ views: 0 });
  }
});

app.post("/views/:id/increment", async (req, res) => {
  try {
    const mangaId = req.params.id;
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
    res.json({ views: rows[0]?.views || 1 });
  } catch (err) {
    console.error("Failed to increment views:", err.message);
    res.status(500).json({ error: "Could not update views" });
  }
});

// ======================================
// AI MANGA PAGE COLORIZATION (GRADIO)
// ======================================
const colorCache = new Map();
const COLOR_CACHE_TTL = 15 * 60 * 1000;
let cachedGradioClient = null;
let cachedEndpointInfo = null;

async function getGradioClient() {
  const spaceId = process.env.HF_COLORIZER_SPACE || "sharky172/manga-light-colorizer";
  if (!cachedGradioClient) {
    const { Client } = await import("@gradio/client");
    cachedGradioClient = await Client.connect(spaceId, {
      token: process.env.HF_TOKEN || undefined
    });
    cachedEndpointInfo = await cachedGradioClient.view_api();
  }
  return { client: cachedGradioClient, apiInfo: cachedEndpointInfo };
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

    const fullUrl = imageUrl.startsWith("http")
      ? imageUrl
      : `${req.protocol}://${req.get("host")}${imageUrl}`;

    const imgRes = await fetch(fullUrl);
    if (!imgRes.ok) {
      throw new Error(`Failed to fetch source manga page (${imgRes.status})`);
    }
    const imageBlob = await imgRes.blob();

    const { handle_file } = await import("@gradio/client");
    const { client, apiInfo } = await getGradioClient();

    const endpoints = apiInfo?.named_endpoints || {};
    const endpointName = Object.keys(endpoints)[0] || "/predict";
    const params = endpoints[endpointName]?.parameters || [];

    const payload = params.map((param, idx) => {
      if (idx === 0) return handle_file(imageBlob);
      return param.default !== undefined ? param.default : null;
    });

    const result = await client.predict(
      endpointName,
      payload.length > 0 ? payload : [handle_file(imageBlob)]
    );

    const output = Array.isArray(result.data) ? result.data[0] : result.data;
    const coloredUrl = typeof output === "string" ? output : output?.url;

    if (!coloredUrl) {
      throw new Error("Gradio Space returned no output image URL");
    }

    colorCache.set(imageUrl, { url: coloredUrl, ts: Date.now() });
    res.json({ coloredUrl });
  } catch (err) {
    cachedGradioClient = null;
    cachedEndpointInfo = null;
    console.error("Colorization failed:", err.message);
    res.status(502).json({ error: "Colorization service busy or unavailable" });
  }
});


// ======================================
// 6. WATCHLIST ROUTES (PROTECTED)
// ======================================

app.post("/save-manga", (req, res) => {
  const auth = getAuth(req);

  if (!auth.isAuthenticated || !auth.userId) {
    console.error("Auth failed on /save-manga:", {
      hasAuthHeader: Boolean(req.headers.authorization),
      hasSecretKey: Boolean(process.env.CLERK_SECRET_KEY),
      hasPubKey: Boolean(process.env.CLERK_PUBLISHABLE_KEY),
      reason: auth.reason || "unauthenticated"
    });
    return res.status(401).json({
      message: "Please login first (session not verified)"
    });
  }

  const userId = auth.userId;

  if (!watchlists[userId]) {
    watchlists[userId] = [];
  }

  const alreadyExists = watchlists[userId].some(
    manga => manga.slug === req.body.slug || manga.title === req.body.title
  );

  if (alreadyExists) {
    return res.json({ message: "Manga already in your list" });
  }

  watchlists[userId].push(req.body);
  res.json({ message: "Manga added to your list" });
});

app.get("/watchlist-data", (req, res) => {
  const auth = getAuth(req);

  if (!auth.isAuthenticated || !auth.userId) {
    return res.status(401).json([]);
  }

  res.json(watchlists[auth.userId] || []);
});

app.delete("/remove-manga/:slug", (req, res) => {
  const auth = getAuth(req);

  if (!auth.isAuthenticated || !auth.userId) {
    return res.status(401).json({ message: "Please login first" });
  }

  const slug = req.params.slug;
  if (watchlists[auth.userId]) {
    watchlists[auth.userId] = watchlists[auth.userId].filter(m => m.slug !== slug);
  }

  res.json({ message: "Removed from your list" });
});

// ======================================
// 7. PAGE & AUTH HELPER ROUTES
// ======================================
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "home.html"));
});

app.get("/error", (req, res) => {
  res.send("Login Failed. Please try again.");
});
// ======================================
// 8. START SERVER
// ======================================

app.listen(port, () => {
  console.log(`App running at http://localhost:${port}`);
});
