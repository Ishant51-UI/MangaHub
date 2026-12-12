// ======================================
// 1. PARAMS, STATE & DOM ELEMENTS
// ======================================

const PLACEHOLDER_IMG =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

function safeStorageGet(key, fallback = null) {
  try {
    const val = localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

function safeStorageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeImageUrl(url) {
  if (typeof url !== "string" || !url) return PLACEHOLDER_IMG;
  if (url.startsWith("/api/proxy-image?") || url.startsWith("/uploads/") || url.startsWith("https://")) {
    return url;
  }
  return PLACEHOLDER_IMG;
}

const params = new URLSearchParams(window.location.search);
const mangaId = params.get("id");
let activeChapter = params.get("chapter");

let chapterList = [];
let originalPages = [];          // [{ image_path }]
let colorizedPages = new Map();  // pageIdx -> coloredUrl (session-only per chapter)
let isColorizedView = false;
let isColorizing = false;

let readingMode = safeStorageGet("mh_reader_mode", "strip"); // "strip" | "single"
if (readingMode !== "strip" && readingMode !== "single") readingMode = "strip";
let readingDir = safeStorageGet("mh_reader_dir", "ltr");     // "ltr" | "rtl"
if (readingDir !== "ltr" && readingDir !== "rtl") readingDir = "ltr";

const fitModes = ["width", "height", "original"];
let fitIndex = Math.max(0, fitModes.indexOf(safeStorageGet("mh_reader_fit", "width")));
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

// Restore saved brightness preference
const savedBrightness = Number(safeStorageGet("mh_reader_brightness", "100"));
if (brightnessSlider && pagesEl && Number.isFinite(savedBrightness) && savedBrightness >= 50 && savedBrightness <= 100) {
  brightnessSlider.value = String(savedBrightness);
  pagesEl.style.filter = `brightness(${savedBrightness}%)`;
}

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
    const rawSrc = (isColorizedView && colorizedPages.get(currentPageIdx)) || originalPages[currentPageIdx].image_path;
    const src = safeImageUrl(rawSrc);

    pagesEl.innerHTML = `
      <img
        src="${escapeHtml(src)}"
        data-page-idx="${currentPageIdx}"
        class="reader-image"
        alt="Page ${currentPageIdx + 1}"
      >
    `;
    updateProgressUI(currentPageIdx + 1, originalPages.length);
  } else {
    pagesEl.innerHTML = originalPages
      .map((page, idx) => {
        const rawSrc = (isColorizedView && colorizedPages.get(idx)) || page.image_path;
        const src = safeImageUrl(rawSrc);
        return `
          <img
            src="${escapeHtml(src)}"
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
    safeStorageSet(
      `mh_progress_${mangaId}`,
      JSON.stringify({
        chapter: String(activeChapter),
        page: pageNum,
        updatedAt: Date.now()
      })
    );
  }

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
  const safeUrl = safeImageUrl(data.coloredUrl);
  if (data.coloredUrl && safeUrl !== PLACEHOLDER_IMG) {
    colorizedPages.set(idx, safeUrl);
    const imgEl = pagesEl?.querySelector(`img[data-page-idx="${idx}"]`);
    if (imgEl && isColorizedView) {
      imgEl.src = safeUrl;
    }
    return safeUrl;
  }
  return null;
}

async function toggleChapterColorization() {
  if (!originalPages.length || !colorizeBtn) return;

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
  showToast("Colorizing visible pages first...", 0);

  const pending = new Set(originalPages.map((_, idx) => idx));
  const inFlight = new Set();
  const maxConcurrency = 2;
  let completedCount = 0;
  let failedCount = 0;

  function pickNextPageIndex() {
    if (pending.size === 0) return null;

    const anchor = typeof currentPageIdx === "number" ? currentPageIdx : 0;
    let bestIdx = null;
    let bestScore = Infinity;

    for (const idx of pending) {
      if (inFlight.has(idx)) continue;
      const distance = idx >= anchor ? idx - anchor : (anchor - idx) + 1000;
      if (distance < bestScore) {
        bestScore = distance;
        bestIdx = idx;
      }
    }
    return bestIdx;
  }

  async function worker() {
    while (isColorizing && pending.size > 0) {
      const idx = pickNextPageIndex();
      if (idx === null) break;

      pending.delete(idx);
      inFlight.add(idx);

      try {
        await colorizeSinglePage(idx);
        completedCount++;

        if (completedCount === 1) {
          showToast("First page colored! Coloring upcoming pages as you read...", 3500);
        }
      } catch {
        failedCount++;
      } finally {
        inFlight.delete(idx);
        const totalProcessed = completedCount + failedCount;
        if (isColorizing && isColorizedView) {
          colorizeBtn.textContent = `⏳ Colorizing (${totalProcessed}/${originalPages.length})...`;
        }
      }

      if (completedCount === 0 && failedCount >= Math.min(3, originalPages.length)) {
        throw new Error("Colorizer service unavailable");
      }
    }
  }

  try {
    const workers = Array.from(
      { length: Math.min(maxConcurrency, originalPages.length) },
      () => worker()
    );
    await Promise.all(workers);

    if (colorizedPages.size === 0) {
      throw new Error("Colorizer service unavailable");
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
    const res = await fetch(
      `/api/manga/${encodeURIComponent(mangaId)}/chapter/${encodeURIComponent(next.chapter)}`
    );
    if (!res.ok) return;
    const data = await res.json();
    (data.pages || []).slice(0, 4).forEach(p => {
      const img = new Image();
      img.src = safeImageUrl(p.image_path);
    });
  } catch (_) {}
}

async function loadChapter(chapterNumber, pushUrl = true) {
  activeChapter = String(chapterNumber);
  currentPageIdx = 0;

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
    const res = await fetch(
      `/api/manga/${encodeURIComponent(mangaId)}/chapter/${encodeURIComponent(activeChapter)}`
    );
    if (!res.ok) throw new Error("Chapter not found");

    const data = await res.json();
    document.title = `${data.title || "Manga"} - Ch. ${data.chapter}`;
    if (titleEl) titleEl.textContent = `${data.title || "Manga"} — Chapter ${data.chapter}`;

    originalPages = Array.isArray(data.pages) ? data.pages : [];
    fetch("/api/colorizer-warmup").catch(() => {});

    if (originalPages.length === 0) {
      if (pagesEl) {
        pagesEl.innerHTML = `<p class="reader-empty">No pages found for this chapter (may be externally licensed).</p>`;
      }
      updateProgressUI(0, 0);
      return;
    }

    try {
      const saved = JSON.parse(safeStorageGet(`mh_progress_${mangaId}`, "null") || "null");
      if (saved && String(saved.chapter) === activeChapter && saved.page > 1) {
        currentPageIdx = Math.min(originalPages.length - 1, saved.page - 1);
      }
    } catch (_) {}

    renderPages();

    if (readingMode === "strip" && currentPageIdx > 0 && pagesEl) {
      const targetImg = pagesEl.querySelector(`img[data-page-idx="${currentPageIdx}"]`);
      if (targetImg) {
        const scrollToTarget = () => targetImg.scrollIntoView({ behavior: "smooth", block: "start" });
        if (targetImg.complete) {
          requestAnimationFrame(scrollToTarget);
        } else {
          targetImg.addEventListener("load", scrollToTarget, { once: true });
        }
      }
    }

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
    if (pagesEl) pagesEl.innerHTML = `<p class="reader-empty">No manga selected. Return to the home page to pick a title.</p>`;
    return;
  }

  try {
    const res = await fetch(`/api/manga/${encodeURIComponent(mangaId)}`);
    if (!res.ok) throw new Error(`Failed to fetch chapters (${res.status})`);
    const mangaData = await res.json();
    const rawChapters = Array.isArray(mangaData.chapters) ? mangaData.chapters : [];

    const seen = new Set();
    chapterList = rawChapters
      .filter(ch => {
        const key = String(ch.chapter);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => {
        const numA = Number.parseFloat(a.chapter);
        const numB = Number.parseFloat(b.chapter);
        if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) return numA - numB;
        if (Number.isFinite(numA) && !Number.isFinite(numB)) return -1;
        if (!Number.isFinite(numA) && Number.isFinite(numB)) return 1;
        return String(a.chapter).localeCompare(String(b.chapter));
      });

    if (chapterSelect) {
      chapterSelect.textContent = "";
      chapterList.forEach(ch => {
        const opt = document.createElement("option");
        opt.value = String(ch.chapter);
        opt.textContent = `Chapter ${ch.chapter}${ch.title ? ` — ${ch.title}` : ""}`;
        chapterSelect.appendChild(opt);
      });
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
    safeStorageSet("mh_reader_mode", readingMode);
    applyDisplayPreferences();
  });
}

if (dirBtn) {
  dirBtn.addEventListener("click", () => {
    readingDir = readingDir === "ltr" ? "rtl" : "ltr";
    safeStorageSet("mh_reader_dir", readingDir);
    dirBtn.textContent = `Dir: ${readingDir.toUpperCase()}`;
  });
}

if (fitBtn) {
  fitBtn.addEventListener("click", () => {
    fitIndex = (fitIndex + 1) % fitModes.length;
    safeStorageSet("mh_reader_fit", fitModes[fitIndex]);
    applyDisplayPreferences();
  });
}

if (brightnessSlider && pagesEl) {
  brightnessSlider.addEventListener("input", e => {
    pagesEl.style.filter = `brightness(${e.target.value}%)`;
    safeStorageSet("mh_reader_brightness", String(e.target.value));
  });
}

if (colorizeBtn) {
  colorizeBtn.addEventListener("click", toggleChapterColorization);
}

if (tapLeft) {
  tapLeft.addEventListener("click", () => stepPage(readingDir === "ltr" ? -1 : 1));
}
if (tapRight) {
  tapRight.addEventListener("click", () => stepPage(readingDir === "ltr" ? 1 : -1));
}
if (tapCenter && hud) {
  tapCenter.addEventListener("click", () => hud.classList.toggle("hud-hidden"));
}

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

let lastScrollY = window.scrollY;
let scrollTicking = false;

window.addEventListener(
  "scroll",
  () => {
    if (scrollTicking) return;
    scrollTicking = true;

    requestAnimationFrame(() => {
      scrollTicking = false;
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
        if (!imgs.length) return;

        const atBottom =
          window.innerHeight + currentY >= document.documentElement.scrollHeight - 40;
        if (atBottom) {
          const lastIdx = imgs.length - 1;
          if (currentPageIdx !== lastIdx) {
            currentPageIdx = lastIdx;
            updateProgressUI(lastIdx + 1, originalPages.length);
          }
          return;
        }

        const midScreen = window.innerHeight * 0.45;
        for (let idx = 0; idx < imgs.length; idx++) {
          const rect = imgs[idx].getBoundingClientRect();
          if (rect.top <= midScreen && rect.bottom >= midScreen) {
            if (currentPageIdx !== idx) {
              currentPageIdx = idx;
              updateProgressUI(idx + 1, originalPages.length);
            }
            break;
          }
        }
      }
    });
  },
  { passive: true }
);

window.addEventListener("popstate", e => {
  if (e.state?.chapter) {
    loadChapter(e.state.chapter, false);
  }
});

initReader();
