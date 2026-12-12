// ======================================
// 1. PARAMS, STATE & DOM ELEMENTS
// ======================================

const params = new URLSearchParams(window.location.search);
const mangaId = params.get("id");
let activeChapter = params.get("chapter");

let chapterList = [];
let originalPages = [];          // [{ image_path }]
let colorizedPages = new Map();  // pageIdx -> coloredUrl (session-only per chapter)
let isColorizedView = false;
let isColorizing = false;

let readingMode = localStorage.getItem("mh_reader_mode") || "strip"; // "strip" | "single"
let readingDir = localStorage.getItem("mh_reader_dir") || "ltr";     // "ltr" | "rtl"
const fitModes = ["width", "height", "original"];
let fitIndex = Math.max(0, fitModes.indexOf(localStorage.getItem("mh_reader_fit") || "width"));
let currentPageIdx = 0;
let preloadedNextChapter = null;

// DOM Elements
const hud = document.getElementById("reader-hud");
const titleEl = document.getElementById("reader-title");
const pagesEl = document.getElementById("reader-pages");
const chapterSelect = document.getElementById("chapter-select");
const prevBtn = document.getElementById("prev-chapter-btn");
const nextBtn = document.getElementById("next-chapter-btn");
const nextFooterBtn = document.getElementById("next-footer-btn");
const backDetailsBtn = document.getElementById("back-details-btn");
const scrollTopBtn = document.getElementById("scroll-top-btn");
const footerTopBtn = document.getElementById("footer-top-btn");

const modeBtn = document.getElementById("mode-toggle-btn");
const dirBtn = document.getElementById("direction-toggle-btn");
const fitBtn = document.getElementById("fit-toggle-btn");
const brightnessSlider = document.getElementById("brightness-slider");
const colorizeBtn = document.getElementById("ai-colorize-btn");

const tapZones = document.getElementById("tap-zones");
const tapLeft = document.getElementById("tap-left");
const tapCenter = document.getElementById("tap-center");
const tapRight = document.getElementById("tap-right");

const toastEl = document.getElementById("ai-status-toast");
const pagePill = document.getElementById("page-counter-pill");
const progressFill = document.getElementById("reading-progress-fill");

// ======================================
// 2. DISPLAY PREFERENCES & RENDERING
// ======================================

function showToast(msg, duration = 3500) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.style.display = "block";
  clearTimeout(toastEl._timer);
  if (duration > 0) {
    toastEl._timer = setTimeout(() => {
      toastEl.style.display = "none";
    }, duration);
  }
}

function applyDisplayPreferences() {
  if (!pagesEl) return;

  pagesEl.classList.remove("mode-strip", "mode-single", "fit-width", "fit-height", "fit-original");
  pagesEl.classList.add(`mode-${readingMode}`, `fit-${fitModes[fitIndex]}`);

  if (modeBtn) modeBtn.textContent = `Mode: ${readingMode === "strip" ? "Long Strip" : "Single Page"}`;
  if (dirBtn) dirBtn.textContent = `Dir: ${readingDir.toUpperCase()}`;
  if (fitBtn) fitBtn.textContent = `Fit: ${fitModes[fitIndex][0].toUpperCase() + fitModes[fitIndex].slice(1)}`;
  if (tapZones) tapZones.classList.toggle("active", readingMode === "single");

  renderPages();
}

function renderPages() {
  if (!pagesEl || !originalPages.length) return;

  if (readingMode === "single") {
    currentPageIdx = Math.max(0, Math.min(originalPages.length - 1, currentPageIdx));
    const src = (isColorizedView && colorizedPages.get(currentPageIdx)) || originalPages[currentPageIdx].image_path;

    pagesEl.innerHTML = `
      <img
        src="${src}"
        data-page-idx="${currentPageIdx}"
        class="reader-image"
        alt="Page ${currentPageIdx + 1}"
      >
    `;
    updateProgressUI(currentPageIdx + 1, originalPages.length);
  } else {
    pagesEl.innerHTML = originalPages
      .map((page, idx) => {
        const src = (isColorizedView && colorizedPages.get(idx)) || page.image_path;
        return `
          <img
            src="${src}"
            data-page-idx="${idx}"
            class="reader-image"
            alt="Page ${idx + 1}"
            loading="${idx < 3 ? "eager" : "lazy"}"
          >
        `;
      })
      .join("");
    updateProgressUI(currentPageIdx + 1, originalPages.length);
  }
}

function updateProgressUI(pageNum, total) {
  if (pagePill) {
    pagePill.textContent = `Page ${pageNum} / ${total}`;
  }

  const pct = total > 0 ? Math.round((pageNum / total) * 100) : 0;
  if (progressFill) {
    progressFill.style.width = `${pct}%`;
  }

  if (mangaId && activeChapter && total > 0) {
    localStorage.setItem(
      `mh_progress_${mangaId}`,
      JSON.stringify({
        chapter: String(activeChapter),
        page: pageNum,
        updatedAt: Date.now()
      })
    );
  }

  // Silently preload next chapter once user crosses 75%
  if (pct >= 75) {
    preloadNextChapter();
  }
}

function stepPage(delta) {
  if (readingMode !== "single" || !originalPages.length) return;

  const nextIdx = currentPageIdx + delta;
  if (nextIdx >= 0 && nextIdx < originalPages.length) {
    currentPageIdx = nextIdx;
    renderPages();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

// ======================================
// 3. SESSION-ONLY AI CHAPTER COLORIZATION
// ======================================

function resetChapterColorSession() {
  isColorizedView = false;
  isColorizing = false;
  colorizedPages.clear();

  if (colorizeBtn) {
    colorizeBtn.classList.remove("colorized-on");
    colorizeBtn.disabled = false;
    colorizeBtn.textContent = "✨ Colorize Chapter";
  }
  if (toastEl) {
    toastEl.style.display = "none";
  }
}

async function colorizeSinglePage(idx) {
  if (colorizedPages.has(idx)) return colorizedPages.get(idx);

  const imageUrl = originalPages[idx]?.image_path;
  if (!imageUrl) return null;

  const res = await fetch("/api/colorize-page", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageUrl })
  });

  if (!res.ok) throw new Error("Colorizer unavailable");

  const data = await res.json();
  if (data.coloredUrl) {
    colorizedPages.set(idx, data.coloredUrl);
    const imgEl = pagesEl?.querySelector(`img[data-page-idx="${idx}"]`);
    if (imgEl && isColorizedView) {
      imgEl.src = data.coloredUrl;
    }
    return data.coloredUrl;
  }
  return null;
}

async function toggleChapterColorization() {
  if (!originalPages.length) return;

  // Allow toggling between AI Color and Original B&W anytime (even while remaining pages finish)
  if (colorizedPages.size > 0) {
    isColorizedView = !isColorizedView;
    colorizeBtn.classList.toggle("colorized-on", isColorizedView);
    if (!isColorizing) {
      colorizeBtn.textContent = isColorizedView
        ? "🎨 Viewing: AI Color (Switch B&W)"
        : "✨ Show AI Color";
    }
    renderPages();
    return;
  }

  if (isColorizing) return;

  isColorizing = true;
  isColorizedView = true;
  colorizeBtn.classList.add("colorized-on");
  colorizeBtn.textContent = `⏳ Colorizing (0/${originalPages.length})...`;
  showToast("Waking AI colorizer — first pages appear shortly...", 0);

  try {
    const batchSize = 2;
    for (let i = 0; i < originalPages.length; i += batchSize) {
      if (!isColorizing) return; // Aborted if user changed chapters

      const batch = [];
      for (let j = i; j < Math.min(i + batchSize, originalPages.length); j++) {
        batch.push(colorizeSinglePage(j));
      }
      await Promise.allSettled(batch);

      // If even the first batch failed completely, stop early instead of waiting through 20 pages
      if (i === 0 && colorizedPages.size === 0) {
        throw new Error("Colorizer service unavailable");
      }

      const done = Math.min(i + batchSize, originalPages.length);
      if (isColorizedView) {
        colorizeBtn.textContent = `⏳ Colorizing (${done}/${originalPages.length})...`;
      }

      if (done <= 2 && colorizedPages.size > 0) {
        showToast("First pages colored! Remaining pages coloring as you read...", 4000);
      }
    }

    colorizeBtn.textContent = isColorizedView
      ? "🎨 Viewing: AI Color (Switch B&W)"
      : "✨ Show AI Color";
    showToast("Chapter colored for this session!", 3000);
  } catch (err) {
    console.error("AI colorization error:", err);
    isColorizedView = false;
    colorizeBtn.classList.remove("colorized-on");
    colorizeBtn.textContent = "✨ Colorize Chapter";
    showToast("AI colorizer is busy right now — showing original B&W.", 4000);
  } finally {
    isColorizing = false;
  }
}

// ======================================
// 4. CHAPTER LOADING, NAVIGATION & PRELOAD
// ======================================

function getAdjacentChapters() {
  const idx = chapterList.findIndex(c => String(c.chapter) === String(activeChapter));
  return {
    prev: idx > 0 ? chapterList[idx - 1] : null,
    next: idx >= 0 && idx < chapterList.length - 1 ? chapterList[idx + 1] : null
  };
}

function updateChapterButtons() {
  const { prev, next } = getAdjacentChapters();
  if (prevBtn) prevBtn.disabled = !prev;
  if (nextBtn) nextBtn.disabled = !next;
  if (nextFooterBtn) nextFooterBtn.disabled = !next;

  if (chapterSelect && chapterSelect.value !== String(activeChapter)) {
    chapterSelect.value = String(activeChapter);
  }
}

async function preloadNextChapter() {
  const { next } = getAdjacentChapters();
  if (!next || preloadedNextChapter === String(next.chapter)) return;

  preloadedNextChapter = String(next.chapter);
  try {
    const res = await fetch(`/api/manga/${encodeURIComponent(mangaId)}/chapter/${encodeURIComponent(next.chapter)}`);
    const data = await res.json();
    (data.pages || []).slice(0, 4).forEach(p => {
      const img = new Image();
      img.src = p.image_path;
    });
  } catch (_) {}
}

async function loadChapter(chapterNumber, pushUrl = true) {
  activeChapter = String(chapterNumber);
  currentPageIdx = 0;

  // Always reset AI coloring back to default B&W when changing chapters
  resetChapterColorSession();

  if (pushUrl) {
    const newUrl = `/reader.html?id=${encodeURIComponent(mangaId)}&chapter=${encodeURIComponent(activeChapter)}`;
    window.history.pushState({ chapter: activeChapter }, "", newUrl);
  }

  updateChapterButtons();
  if (titleEl) titleEl.textContent = `Loading Chapter ${activeChapter}...`;
  if (pagesEl) pagesEl.innerHTML = `<p class="reader-empty">Loading pages...</p>`;
  window.scrollTo({ top: 0, behavior: "smooth" });

  try {
    const res = await fetch(`/api/manga/${encodeURIComponent(mangaId)}/chapter/${encodeURIComponent(activeChapter)}`);
    if (!res.ok) throw new Error("Chapter not found");

    const data = await res.json();
    document.title = `${data.title || "Manga"} - Ch. ${data.chapter}`;
    if (titleEl) titleEl.textContent = `${data.title || "Manga"} — Chapter ${data.chapter}`;

    originalPages = Array.isArray(data.pages) ? data.pages : [];

    if (originalPages.length === 0) {
      if (pagesEl) {
        pagesEl.innerHTML = `<p class="reader-empty">No pages found for this chapter (may be externally licensed).</p>`;
      }
      updateProgressUI(0, 0);
      return;
    }

    // Resume saved page if reopening the same chapter
    try {
      const saved = JSON.parse(localStorage.getItem(`mh_progress_${mangaId}`) || "null");
      if (saved && String(saved.chapter) === activeChapter && saved.page > 1) {
        currentPageIdx = Math.min(originalPages.length - 1, saved.page - 1);
      }
    } catch (_) {}

    renderPages();

    if (readingMode === "strip" && currentPageIdx > 0 && pagesEl) {
      requestAnimationFrame(() => {
        const targetImg = pagesEl.querySelector(`img[data-page-idx="${currentPageIdx}"]`);
        if (targetImg) targetImg.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    // Increment persistent TiDB view count
    fetch(`/views/${encodeURIComponent(mangaId)}/increment`, { method: "POST" }).catch(() => {});
  } catch (err) {
    console.error(err);
    if (titleEl) titleEl.textContent = "Chapter Not Found";
    if (pagesEl) {
      pagesEl.innerHTML = `<p class="reader-empty">Could not load this chapter. Try going back to the manga details page.</p>`;
    }
  }
}

async function initReader() {
  if (!mangaId) {
    if (titleEl) titleEl.textContent = "Manga Not Specified";
    return;
  }

  try {
    const res = await fetch(`/api/manga/${encodeURIComponent(mangaId)}`);
    const mangaData = await res.json();
    const rawChapters = Array.isArray(mangaData.chapters) ? mangaData.chapters : [];

    // Deduplicate & sort chapters ascending (supports decimal chapters like 10.5)
    const seen = new Set();
    chapterList = rawChapters
      .filter(ch => {
        const key = String(ch.chapter);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => parseFloat(a.chapter) - parseFloat(b.chapter));

    if (chapterSelect) {
      chapterSelect.innerHTML = chapterList
        .map(ch => `<option value="${ch.chapter}">Chapter ${ch.chapter}${ch.title ? ` — ${ch.title}` : ""}</option>`)
        .join("");
    }

    if (!activeChapter && chapterList.length > 0) {
      activeChapter = String(chapterList[0].chapter);
    }
  } catch (err) {
    console.error("Failed to load chapter list:", err);
  }

  applyDisplayPreferences();
  if (activeChapter) {
    await loadChapter(activeChapter, false);
  }
}

// ======================================
// 5. EVENT LISTENERS & AUTO-HIDING HUD
// ======================================

if (backDetailsBtn) {
  backDetailsBtn.addEventListener("click", () => {
    window.location.href = mangaId ? `/manga.html?id=${encodeURIComponent(mangaId)}` : "/";
  });
}

if (scrollTopBtn) {
  scrollTopBtn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
}

if (footerTopBtn) {
  footerTopBtn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
}

if (prevBtn) {
  prevBtn.addEventListener("click", () => {
    const { prev } = getAdjacentChapters();
    if (prev) loadChapter(prev.chapter);
  });
}

if (nextBtn) {
  nextBtn.addEventListener("click", () => {
    const { next } = getAdjacentChapters();
    if (next) loadChapter(next.chapter);
  });
}

if (nextFooterBtn) {
  nextFooterBtn.addEventListener("click", () => {
    const { next } = getAdjacentChapters();
    if (next) loadChapter(next.chapter);
  });
}

if (chapterSelect) {
  chapterSelect.addEventListener("change", e => {
    loadChapter(e.target.value);
  });
}

if (modeBtn) {
  modeBtn.addEventListener("click", () => {
    readingMode = readingMode === "strip" ? "single" : "strip";
    localStorage.setItem("mh_reader_mode", readingMode);
    applyDisplayPreferences();
  });
}

if (dirBtn) {
  dirBtn.addEventListener("click", () => {
    readingDir = readingDir === "ltr" ? "rtl" : "ltr";
    localStorage.setItem("mh_reader_dir", readingDir);
    dirBtn.textContent = `Dir: ${readingDir.toUpperCase()}`;
  });
}

if (fitBtn) {
  fitBtn.addEventListener("click", () => {
    fitIndex = (fitIndex + 1) % fitModes.length;
    localStorage.setItem("mh_reader_fit", fitModes[fitIndex]);
    applyDisplayPreferences();
  });
}

if (brightnessSlider && pagesEl) {
  brightnessSlider.addEventListener("input", e => {
    pagesEl.style.filter = `brightness(${e.target.value}%)`;
  });
}

if (colorizeBtn) {
  colorizeBtn.addEventListener("click", toggleChapterColorization);
}

// Single-page tap zones
if (tapLeft) {
  tapLeft.addEventListener("click", () => stepPage(readingDir === "ltr" ? -1 : 1));
}
if (tapRight) {
  tapRight.addEventListener("click", () => stepPage(readingDir === "ltr" ? 1 : -1));
}
if (tapCenter && hud) {
  tapCenter.addEventListener("click", () => hud.classList.toggle("hud-hidden"));
}

// Keyboard shortcuts: Left/Right flip pages in Single-Page mode or switch chapters in Long Strip mode
document.addEventListener("keydown", e => {
  if (e.target.tagName === "SELECT" || e.target.tagName === "INPUT") return;

  if (readingMode === "single") {
    if (e.key === "ArrowRight") stepPage(readingDir === "ltr" ? 1 : -1);
    if (e.key === "ArrowLeft") stepPage(readingDir === "ltr" ? -1 : 1);
  } else {
    const { prev, next } = getAdjacentChapters();
    if (e.key === "ArrowLeft" && prev) loadChapter(prev.chapter);
    if (e.key === "ArrowRight" && next) loadChapter(next.chapter);
  }
});

// Scroll tracking: auto-hide HUD & update visible page progress
let lastScrollY = window.scrollY;
window.addEventListener(
  "scroll",
  () => {
    const currentY = window.scrollY;
    if (hud) {
      if (currentY > lastScrollY + 18 && currentY > 140) {
        hud.classList.add("hud-hidden");
      } else if (currentY < lastScrollY - 12 || currentY <= 80) {
        hud.classList.remove("hud-hidden");
      }
    }
    lastScrollY = currentY;

    if (readingMode === "strip" && originalPages.length > 0 && pagesEl) {
      const imgs = pagesEl.querySelectorAll(".reader-image");
      const midScreen = window.innerHeight * 0.45;
      imgs.forEach((img, idx) => {
        const rect = img.getBoundingClientRect();
        if (rect.top <= midScreen && rect.bottom >= midScreen) {
          currentPageIdx = idx;
          updateProgressUI(idx + 1, originalPages.length);
        }
      });
    }
  },
  { passive: true }
);

window.addEventListener("popstate", e => {
  if (e.state?.chapter) {
    loadChapter(e.state.chapter, false);
  }
});

// Initialize reader
initReader();
// ======================================
// AI MANGA PAGE COLORIZATION (GRADIO)
// ======================================
const colorCache = new Map();
const COLOR_CACHE_TTL = 15 * 60 * 1000; // 15 minutes
let cachedGradioClient = null;
let cachedEndpointInfo = null;

async function getGradioClient() {
  const spaceId = process.env.HF_COLORIZER_SPACE || "qweasdd/manga-colorization-v2";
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

    // Serve immediately from 15-minute memory cache if already colored
    const cached = colorCache.get(imageUrl);
    if (cached && Date.now() - cached.ts < COLOR_CACHE_TTL) {
      return res.json({ coloredUrl: cached.url });
    }

    // Resolve relative proxy URLs (e.g., /api/image-proxy?url=...) to full URLs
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

    // Pick the first named endpoint (usually "/predict" or "/colorize") and fill defaults for extra sliders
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
    // Reset client connection on failure in case the Space woke up or restarted
    cachedGradioClient = null;
    cachedEndpointInfo = null;
    console.error("Colorization failed:", err.message);
    res.status(502).json({ error: "Colorization service busy or unavailable" });
  }
});