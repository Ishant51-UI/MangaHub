// ======================================
// 1. GLOBAL HELPERS & URL PARAMS
// ======================================

const params = new URLSearchParams(window.location.search);
const mangaId = params.get("id");
let firstReadableChapter = null;

function toggleSidebar() {
  document.getElementById("sidebar").classList.toggle("active");
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("show");

  setTimeout(() => {
    toast.classList.remove("show");
  }, 3000);
}

function openChapter(mangaSlug, chapterNumber, externalUrl = null) {
  if (externalUrl) {
    window.open(externalUrl, "_blank", "noopener,noreferrer");
    return;
  }
  window.location.href = `/reader.html?id=${mangaSlug}&chapter=${encodeURIComponent(chapterNumber)}`;
}

// ======================================
// 2. LOAD MANGA DETAILS, CHAPTERS & VIEWS
// ======================================

async function loadViews() {
  if (!mangaId) return;
  try {
    const res = await fetch(`/views/${mangaId}`);
    if (!res.ok) return;
    const data = await res.json();

    let formattedViews = data.views;
    if (formattedViews >= 1000000) {
      formattedViews = (formattedViews / 1000000).toFixed(2) + "m";
    } else if (formattedViews >= 1000) {
      formattedViews = (formattedViews / 1000).toFixed(2) + "k";
    }

    document.getElementById("manga-views").textContent = `${formattedViews} views`;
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
  if (!mangaId) return;

  try {
    const data = await fetchJsonWithRetry(`/api/manga/${encodeURIComponent(mangaId)}`);

    document.getElementById("manga-title").textContent = data.manga.title;
    document.getElementById("manga-image").src = data.manga.cover_image;
    document.getElementById("manga-description").textContent = data.manga.description;

    const chapterList = document.getElementById("chapter-list");
    chapterList.innerHTML = "";
    const tagsContainer = document.getElementById("manga-tags");
    if (tagsContainer) {
      const pills = [];

      if (data.manga.status) {
        pills.push(`<span class="tag-pill status-badge">${data.manga.status}</span>`);
      }
      if (data.manga.year) {
        pills.push(`<span class="tag-pill">${data.manga.year}</span>`);
      }
      if (Array.isArray(data.manga.tags)) {
        data.manga.tags.forEach(tag => {
          pills.push(`<span class="tag-pill">${tag.name}</span>`);
        });
      }

      tagsContainer.innerHTML = pills.join("");
    }

    if (!data.chapters || data.chapters.length === 0) {
      chapterList.innerHTML = `<p style="color:#999; padding:1rem 0;">No English chapters available for this title on MangaDex.</p>`;
      return;
    }

    const readable = data.chapters.find(ch => !ch.isExternal);
    firstReadableChapter = readable ? readable.chapter_number : null;

    data.chapters.forEach(chapter => {
      const badge = chapter.isExternal
        ? `<span style="font-size:0.75rem; color:#e63946; margin-left:8px;">(Official External ↗)</span>`
        : "";
      const extArg = chapter.externalUrl ? `'${chapter.externalUrl}'` : "null";

      chapterList.innerHTML += `
        <div class="chapter-card" onclick="openChapter('${mangaId}', '${chapter.chapter_number}', ${extArg})">
          <h4>Chapter ${chapter.chapter_number} - ${chapter.title} ${badge}</h4>
        </div>
      `;
    });
  } catch (err) {
    console.error("Failed to load manga details:", err);
    const chapterList = document.getElementById("chapter-list");
    if (chapterList) {
      chapterList.innerHTML = `<p style="color:#e63946; padding:1rem 0;">Temporarily unable to load chapters. Please refresh in a moment.</p>`;
    }
  }
}

// ======================================
// 3. BUTTON ACTIONS (READ & SAVE)
// ======================================

document.getElementById("read-btn").addEventListener("click", () => {
  if (!firstReadableChapter) {
    showToast("No readable chapters hosted directly—check official links below");
    return;
  }
  window.location.href = `/reader.html?id=${mangaId}&chapter=${encodeURIComponent(firstReadableChapter)}`;
});

document.getElementById("save-btn").addEventListener("click", async () => {
  if (!window.Clerk || !Clerk.isSignedIn || !Clerk.session) {
    showToast("Please login first to save manga");
    if (window.Clerk) Clerk.openSignIn();
    return;
  }

  const manga = {
    slug: mangaId,
    title: document.getElementById("manga-title").textContent,
    cover_image: document.getElementById("manga-image").src
  };

  try {
    const token = await Clerk.session.getToken();

    const res = await fetch("/save-manga", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify(manga)
    });

    const data = await res.json();
    showToast(data.message || "Saved!");
  } catch (err) {
    console.error(err);
    showToast("Something went wrong");
  }
});

// ======================================
// 4. CLERK AUTHENTICATION
// ======================================

function updateAuthUI() {
  const loginBtn = document.getElementById("login-btn");
  const userButton = document.getElementById("user-button");

  if (window.Clerk && Clerk.isSignedIn) {
    loginBtn.style.display = "none";
    userButton.style.display = "inline-flex";
    Clerk.mountUserButton(userButton);
  } else {
    if (window.Clerk) Clerk.unmountUserButton(userButton);
    userButton.style.display = "none";
    loginBtn.style.display = "inline-block";
    loginBtn.onclick = () => Clerk.openSignIn();
  }
}

window.addEventListener("load", async () => {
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

const mm = gsap.matchMedia();

mm.add("(prefers-reduced-motion: no-preference)", () => {
  const titleNav = document.getElementById("titlenav");

  if (titleNav) {
    const text = titleNav.textContent.trim();
    titleNav.innerHTML = text
      .split("")
      .map(char => (char === " " ? " " : `<span class="logo-letter">${char}</span>`))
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

// Initialize page data
loadViews();
loadMangaDetails();