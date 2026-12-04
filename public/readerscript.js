// ======================================
// 1. PARAMS & DOM ELEMENTS
// ======================================

const params = new URLSearchParams(window.location.search);
const mangaId = params.get("id");
const currentChapter = parseInt(params.get("chapter"), 10) || 1;

const prevBtn = document.getElementById("prev-chapter-btn");
const nextBtn = document.getElementById("next-chapter-btn");
const prevFooterBtn = document.getElementById("prev-footer-btn");
const nextFooterBtn = document.getElementById("next-footer-btn");
const backToMangaBtn = document.getElementById("back-to-manga-btn");

// ======================================
// 2. LOAD CHAPTER PAGES & INCREMENT VIEWS
// ======================================

function loadChapterPages() {
  if (!mangaId) {
    document.getElementById("reader-title").textContent = "Manga Not Specified";
    return;
  }

  fetch(`/api/manga/${mangaId}/chapter/${currentChapter}`)
    .then(res => {
      if (!res.ok) throw new Error("Chapter not found");
      return res.json();
    })
    .then(data => {
      document.title = `${data.title} - Ch. ${data.chapter}`;
      document.getElementById("reader-title").textContent =
        `${data.title} - Chapter ${data.chapter}`;

      const container = document.getElementById("reader-pages");
      const pageCounter = document.getElementById("page-counter");

      if (!data.pages || data.pages.length === 0) {
        container.innerHTML = `<p class="reader-empty">No pages found for this chapter.</p>`;
        return;
      }

      if (pageCounter) {
        pageCounter.textContent = `${data.pages.length} Pages`;
      }

      container.innerHTML = data.pages
        .map(
          (page, index) => `
            <img
              src="${page.image_path}"
              class="reader-image"
              alt="Page ${index + 1}"
              loading="${index < 3 ? "eager" : "lazy"}"
            >
          `
        )
        .join("");

      // Increment view count once chapter loads
      fetch("/increment-view", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mangaId })
      }).catch(() => {});
    })
    .catch(err => {
      console.error(err);
      document.getElementById("reader-title").textContent = "Chapter Not Found";
      document.getElementById("reader-pages").innerHTML =
        `<p class="reader-empty">Could not load this chapter. Try going back to the manga details page.</p>`;
    });
}

// ======================================
// 3. CHAPTER NAVIGATION & KEYBOARD SHORTCUTS
// ======================================

function setupChapterNavigation() {
  if (!mangaId) return;

  if (backToMangaBtn) {
    backToMangaBtn.addEventListener("click", () => {
      window.location.href = `/manga.html?id=${mangaId}`;
    });
  }

  fetch(`/api/manga/${mangaId}`)
    .then(res => res.json())
    .then(data => {
      const maxChapter = data.chapters ? data.chapters.length : 1;

      const goPrev = () => {
        if (currentChapter > 1) {
          window.location.href = `/reader.html?id=${mangaId}&chapter=${currentChapter - 1}`;
        }
      };

      const goNext = () => {
        if (currentChapter < maxChapter) {
          window.location.href = `/reader.html?id=${mangaId}&chapter=${currentChapter + 1}`;
        }
      };

      prevBtn.addEventListener("click", goPrev);
      prevFooterBtn.addEventListener("click", goPrev);
      nextBtn.addEventListener("click", goNext);
      nextFooterBtn.addEventListener("click", goNext);

      if (currentChapter <= 1) {
        prevBtn.disabled = true;
        prevFooterBtn.disabled = true;
      }

      if (currentChapter >= maxChapter) {
        nextBtn.disabled = true;
        nextFooterBtn.disabled = true;
      }

      // Left / Right arrow keys to switch chapters
      document.addEventListener("keydown", e => {
        if (e.key === "ArrowLeft" && currentChapter > 1) goPrev();
        if (e.key === "ArrowRight" && currentChapter < maxChapter) goNext();
      });
    })
    .catch(err => console.error("Failed to load chapter list:", err));
}

// ======================================
// 4. READING PROGRESS BAR
// ======================================

window.addEventListener("scroll", () => {
  const progressBar = document.getElementById("reading-progress");
  if (!progressBar) return;

  const scrollTop = window.scrollY;
  const docHeight = document.documentElement.scrollHeight - window.innerHeight;
  const percent = docHeight > 0 ? Math.min((scrollTop / docHeight) * 100, 100) : 0;
  progressBar.style.width = `${percent}%`;
});

// ======================================
// 5. GSAP NAVBAR LOGO GLOW
// ======================================

if (window.gsap) {
  const titleNav = document.getElementById("titlenav");
  if (titleNav) {
    gsap.to(titleNav, {
      textShadow: "0 0 14px rgba(230, 57, 70, 0.9), 0 0 26px rgba(255, 255, 255, 0.45)",
      duration: 1.8,
      repeat: -1,
      yoyo: true,
      ease: "sine.inOut"
    });
  }
}

// Initialize reader
loadChapterPages();
setupChapterNavigation();