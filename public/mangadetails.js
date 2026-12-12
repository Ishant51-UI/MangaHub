// ======================================
// 1. GLOBAL HELPERS & URL PARAMS
// ======================================

const PLACEHOLDER_IMG =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const params = new URLSearchParams(window.location.search);
const mangaId = params.get("id");
let firstReadableChapter = null;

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

function isSafeHttpUrl(url) {
  if (typeof url !== "string" || !url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function toggleSidebar() {
  document.getElementById("sidebar")?.classList.toggle("active");
}

function showToast(message) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 3000);
}

function openChapter(mangaSlug, chapterNumber, externalUrl = null) {
  if (externalUrl) {
    if (isSafeHttpUrl(externalUrl)) {
      window.open(externalUrl, "_blank", "noopener,noreferrer");
    } else {
      showToast("Invalid external chapter link");
    }
    return;
  }
  window.location.href = `/reader.html?id=${encodeURIComponent(mangaSlug)}&chapter=${encodeURIComponent(chapterNumber)}`;
}

// ======================================
// 2. LOAD MANGA DETAILS, CHAPTERS & VIEWS
// ======================================

async function loadViews() {
  const viewsEl = document.getElementById("manga-views");
  if (!mangaId) {
    if (viewsEl) viewsEl.textContent = "0 views";
    return;
  }

  try {
    const res = await fetch(`/views/${encodeURIComponent(mangaId)}`);
    if (!res.ok) return;
    const data = await res.json();

    let formattedViews = typeof data.views === "number" ? data.views : 0;
    if (formattedViews >= 1000000) {
      formattedViews = (formattedViews / 1000000).toFixed(2) + "m";
    } else if (formattedViews >= 1000) {
      formattedViews = (formattedViews / 1000).toFixed(2) + "k";
    }

    if (viewsEl) viewsEl.textContent = `${formattedViews} views`;
  } catch (err) {
    console.error("Failed to load views:", err);
  }
}

async function fetchJsonWithRetry(url, retries = 2) {
  const res = await fetch(url);
  if (!res.ok) {
    if ((res.status === 502 || res.status === 503 || res.status === 504) && retries > 0) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      return fetchJsonWithRetry(url, retries - 1);
    }
    throw new Error(`Server responded with ${res.status}`);
  }

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    if (retries > 0) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      return fetchJsonWithRetry(url, retries - 1);
    }
    throw new Error("Received non-JSON response from server");
  }

  return await res.json();
}

async function loadMangaDetails() {
  const titleEl = document.getElementById("manga-title");
  const imageEl = document.getElementById("manga-image");
  const descEl = document.getElementById("manga-description");
  const chapterList = document.getElementById("chapter-list");
  const tagsContainer = document.getElementById("manga-tags");

  if (!mangaId) {
    if (titleEl) titleEl.textContent = "Manga Not Specified";
    if (descEl) descEl.textContent = "Please choose a manga from the home page.";
    if (chapterList) {
      chapterList.innerHTML = `<p style="color:#999; padding:1rem 0;">No manga selected.</p>`;
    }
    return;
  }

  try {
    const data = await fetchJsonWithRetry(`/api/manga/${encodeURIComponent(mangaId)}`);

    if (titleEl) titleEl.textContent = data.manga.title || "Untitled";
    if (imageEl) imageEl.src = safeImageUrl(data.manga.cover_image);
    if (descEl) descEl.textContent = data.manga.description || "No description available.";

    if (chapterList) chapterList.textContent = "";

    if (tagsContainer) {
      const pills = [];

      if (data.manga.status) {
        pills.push(`<span class="tag-pill status-badge">${escapeHtml(data.manga.status)}</span>`);
      }
      if (data.manga.year) {
        pills.push(`<span class="tag-pill">${escapeHtml(data.manga.year)}</span>`);
      }
      if (Array.isArray(data.manga.tags)) {
        data.manga.tags.forEach(tag => {
          pills.push(`<span class="tag-pill">${escapeHtml(tag.name)}</span>`);
        });
      }

      tagsContainer.innerHTML = pills.join("");
    }

    if (!chapterList) return;

    if (!data.chapters || data.chapters.length === 0) {
      chapterList.innerHTML = `<p style="color:#999; padding:1rem 0;">No English chapters available for this title on MangaDex.</p>`;
      return;
    }

    const readable = data.chapters.find(ch => !ch.isExternal);
    firstReadableChapter = readable ? readable.chapter_number : null;

    const fragment = document.createDocumentFragment();
    data.chapters.forEach(chapter => {
      const card = document.createElement("div");
      card.className = "chapter-card";

      const heading = document.createElement("h4");
      heading.textContent = `Chapter ${chapter.chapter_number} - ${chapter.title}`;

      if (chapter.isExternal) {
        const badge = document.createElement("span");
        badge.style.fontSize = "0.75rem";
        badge.style.color = "#e63946";
        badge.style.marginLeft = "8px";
        badge.textContent = "(Official External ↗)";
        heading.appendChild(badge);
      }

      card.appendChild(heading);
      card.addEventListener("click", () => {
        openChapter(mangaId, chapter.chapter_number, chapter.externalUrl || null);
      });
      fragment.appendChild(card);
    });

    chapterList.appendChild(fragment);
  } catch (err) {
    console.error("Failed to load manga details:", err);
    if (titleEl && titleEl.textContent === "Loading...") {
      titleEl.textContent = "Unable to Load Manga";
    }
    if (chapterList) {
      chapterList.innerHTML = `<p style="color:#e63946; padding:1rem 0;">Temporarily unable to load chapters. Please refresh in a moment.</p>`;
    }
  }
}

// ======================================
// 3. BUTTON ACTIONS (READ & SAVE)
// ======================================

const readBtn = document.getElementById("read-btn");
if (readBtn) {
  readBtn.addEventListener("click", () => {
    if (!mangaId) {
      showToast("No manga selected");
      return;
    }
    if (!firstReadableChapter) {
      showToast("No readable chapters hosted directly—check official links below");
      return;
    }
    window.location.href = `/reader.html?id=${encodeURIComponent(mangaId)}&chapter=${encodeURIComponent(firstReadableChapter)}`;
  });
}

const saveBtn = document.getElementById("save-btn");
if (saveBtn) {
  saveBtn.addEventListener("click", async () => {
    if (!mangaId) {
      showToast("No manga selected");
      return;
    }
    if (!window.Clerk || !Clerk.isSignedIn || !Clerk.session) {
      showToast("Please login first to save manga");
      if (window.Clerk) Clerk.openSignIn();
      return;
    }

    const manga = {
      slug: mangaId,
      title: document.getElementById("manga-title")?.textContent || "Untitled",
      cover_image: document.getElementById("manga-image")?.getAttribute("src") || ""
    };

    try {
      const token = await Clerk.session.getToken();

      const res = await fetch("/save-manga", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(manga)
      });

      const contentType = res.headers.get("content-type") || "";
      const data = contentType.includes("application/json") ? await res.json() : {};
      if (!res.ok) {
        showToast(data.message || "Failed to save manga");
        return;
      }
      showToast(data.message || "Saved!");
    } catch (err) {
      console.error(err);
      showToast("Something went wrong");
    }
  });
}

// ======================================
// 4. CLERK AUTHENTICATION
// ======================================

let userButtonMounted = false;

function updateAuthUI() {
  const loginBtn = document.getElementById("login-btn");
  const userButton = document.getElementById("user-button");

  if (window.Clerk && Clerk.isSignedIn) {
    if (loginBtn) loginBtn.style.display = "none";
    if (userButton) {
      userButton.style.display = "inline-flex";
      if (!userButtonMounted) {
        Clerk.mountUserButton(userButton);
        userButtonMounted = true;
      }
    }
  } else {
    if (window.Clerk && userButton && userButtonMounted) {
      Clerk.unmountUserButton(userButton);
      userButtonMounted = false;
    }
    if (userButton) userButton.style.display = "none";
    if (loginBtn) {
      loginBtn.style.display = "inline-block";
      loginBtn.onclick = () => {
        if (window.Clerk) Clerk.openSignIn();
      };
    }
  }
}

window.addEventListener("load", async () => {
  if (!window.Clerk) return;
  try {
    await Clerk.load({
      ui: {
        ClerkUI: window.__internal_ClerkUICtor
      },
      appearance: {
        baseTheme: window.ClerkThemes?.dark,
        variables: {
          colorPrimary: "#e63946",
          colorBackground: "#1c1c1c",
          colorInputBackground: "#242424",
          colorInputText: "#ffffff",
          colorText: "#ffffff",
          colorTextSecondary: "#aaaaaa",
          borderRadius: "8px"
        }
      }
    });

    updateAuthUI();
    Clerk.addListener(() => updateAuthUI());
  } catch (err) {
    console.error("Clerk failed on details page:", err);
  }
});

// ======================================
// 5. GSAP NAVBAR LOGO ANIMATION & GLOW
// ======================================

if (window.gsap) {
  const mm = gsap.matchMedia();

  mm.add("(prefers-reduced-motion: no-preference)", () => {
    const titleNav = document.getElementById("titlenav");

    if (titleNav) {
      const text = titleNav.textContent.trim();
      titleNav.innerHTML = text
        .split("")
        .map(char => (char === " " ? " " : `<span class="logo-letter">${escapeHtml(char)}</span>`))
        .join("");

      const letters = titleNav.querySelectorAll(".logo-letter");

      gsap.fromTo(
        letters,
        { y: -15, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.6,
          stagger: 0.04,
          ease: "back.out(1.7)"
        }
      );

      gsap.to(titleNav, {
        textShadow: "0 0 14px rgba(230, 57, 70, 0.9), 0 0 26px rgba(255, 255, 255, 0.45)",
        duration: 1.8,
        repeat: -1,
        yoyo: true,
        ease: "sine.inOut"
      });

      titleNav.addEventListener("mouseenter", () => {
        gsap.to(letters, {
          y: -4,
          color: "#e63946",
          textShadow: "0 0 16px rgba(230, 57, 70, 1)",
          duration: 0.25,
          stagger: 0.025,
          ease: "power2.out"
        });
      });

      titleNav.addEventListener("mouseleave", () => {
        gsap.to(letters, {
          y: 0,
          color: "#ffffff",
          textShadow: "none",
          duration: 0.3,
          stagger: 0.02,
          ease: "power2.out"
        });
      });
    }
  });
}

// Initialize page data
loadViews();
loadMangaDetails();
