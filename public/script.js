// ======================================
// 1. GSAP PLUGIN REGISTRATION & HELPERS
// ======================================

const PLACEHOLDER_IMG =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

if (window.gsap && window.ScrollTrigger && window.ScrollToPlugin) {
  gsap.registerPlugin(ScrollTrigger, ScrollToPlugin);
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

// ======================================
// 2. SIDEBAR
// ======================================

function toggleSidebar() {
  const sidebar = document.getElementById("sidebar");

  if (sidebar) {
    const isOpening = !sidebar.classList.contains("active");
    sidebar.classList.toggle("active");

    if (isOpening && window.gsap) {
      gsap.killTweensOf(".sidebar a");
      gsap.fromTo(
        ".sidebar a",
        { x: 30, opacity: 0 },
        {
          x: 0,
          opacity: 1,
          duration: 0.35,
          stagger: 0.06,
          delay: 0.15,
          ease: "power2.out",
          clearProps: "transform,opacity"
        }
      );
    }
  }
}

// ======================================
// 3. 3D Z-TUNNEL & FREE 360° HOLD-TO-ORBIT HERO STAGE
// ======================================

let heroCardStates = [];

function initHero3DStage(mangaList) {
  const stage = document.getElementById("hero-3d-stage");
  const plane = document.getElementById("hero-3d-plane");
  if (!stage || !plane || !Array.isArray(mangaList) || mangaList.length === 0) return;

  const isMobile = window.innerWidth <= 768;
  const tunnelCount = Math.min(mangaList.length, isMobile ? 12 : 16);
  const items = mangaList.slice(0, tunnelCount);

  const zNear = 520;
  const zFar = -1450;
  const zSpan = zNear - zFar;

  plane.innerHTML = items
    .map(
      (manga, idx) => `
        <div class="hero-float-card" data-id="${escapeHtml(manga.id)}" data-idx="${idx}">
          <img src="${escapeHtml(safeImageUrl(manga.cover_image))}" alt="${escapeHtml(manga.title)}" draggable="false">
        </div>
      `
    )
    .join("");

  const cards = Array.from(plane.querySelectorAll(".hero-float-card"));

  const baseSpreadX = isMobile ? 145 : 360;
  const stepSpreadX = isMobile ? 32 : 75;
  const stepSpreadY = isMobile ? 95 : 145;

  heroCardStates = cards.map((el, idx) => {
    const side = idx % 2 === 0 ? -1 : 1;
    const tier = Math.floor(idx / 2) % 3;
    const x = side * (baseSpreadX + tier * stepSpreadX);
    const y = (tier - 1) * stepSpreadY + side * 20;
    const rotY = -side * 28;
    const rotZ = side * (tier === 1 ? -4 : 5);
    const initialZ = zFar + (idx / tunnelCount) * zSpan;

    return { el, x, y, rotY, rotZ, z: initialZ };
  });

  if (stage.dataset.bound) return;
  stage.dataset.bound = "true";

  let targetRotX = 0;
  let targetRotY = 0;
  let currentRotX = 0;
  let currentRotY = 0;
  let diveVelocity = 2.4;
  let isDragging = false;
  let dragMoved = false;
  let gestureLock = null; // null | "orbit" | "scroll"
  let startX = 0;
  let startY = 0;
  let startRotX = 0;
  let startRotY = 0;

  const resetBtn = document.getElementById("hero-reset-btn");
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "true";
    resetBtn.addEventListener("click", e => {
      e.stopPropagation();
      targetRotX = 0;
      targetRotY = 0;
    });
  }

  stage.addEventListener("pointerdown", e => {
    if (e.target.closest("#hero-reset-btn")) return;
    isDragging = true;
    dragMoved = false;
    gestureLock = e.pointerType === "mouse" ? "orbit" : null;
    startX = e.clientX;
    startY = e.clientY;
    startRotX = targetRotX;
    startRotY = targetRotY;
    if (gestureLock === "orbit") stage.classList.add("is-dragging");
  });

  window.addEventListener("pointermove", e => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!gestureLock) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        gestureLock = "scroll";
        isDragging = false;
        return;
      }
      gestureLock = "orbit";
      stage.classList.add("is-dragging");
    }

    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      dragMoved = true;
    }

    const isTouch = e.pointerType !== "mouse";
    const sensitivity = isTouch ? 0.5 : 0.32;
    targetRotY = startRotY + dx * sensitivity;

    if (!isTouch) {
      targetRotX = startRotX - dy * sensitivity;
    } else {
      targetRotX = Math.max(-22, Math.min(22, startRotX - dy * 0.15));
    }
  });

  window.addEventListener("pointerup", () => {
    if (!isDragging) return;
    isDragging = false;
    gestureLock = null;
    stage.classList.remove("is-dragging");
  });

  window.addEventListener("pointercancel", () => {
    isDragging = false;
    gestureLock = null;
    stage.classList.remove("is-dragging");
  });

  stage.addEventListener(
    "wheel",
    e => {
      if (Math.abs(e.deltaY) > 0) {
        diveVelocity += e.deltaY * 0.035;
        diveVelocity = Math.max(-18, Math.min(24, diveVelocity));
      }
    },
    { passive: true }
  );

  plane.addEventListener("click", e => {
    if (dragMoved) return;
    const card = e.target.closest(".hero-float-card");
    if (card && card.dataset.id) {
      window.location.href = `/manga.html?id=${encodeURIComponent(card.dataset.id)}`;
    }
  });

  if (window.gsap) {
    gsap.ticker.add(() => {
      currentRotX += (targetRotX - currentRotX) * 0.09;
      currentRotY += (targetRotY - currentRotY) * 0.09;
      diveVelocity += (2.4 - diveVelocity) * 0.04;

      plane.style.transform = `translate3d(0, 0, 0) rotateX(${currentRotX.toFixed(2)}deg) rotateY(${currentRotY.toFixed(2)}deg)`;

      for (const item of heroCardStates) {
        item.z += diveVelocity;

        if (item.z > zNear) {
          item.z -= zSpan;
        } else if (item.z < zFar) {
          item.z += zSpan;
        }

        let opacity = 1;
        if (item.z < zFar + 300) {
          opacity = Math.max(0, (item.z - zFar) / 300);
        } else if (item.z > zNear - 180) {
          opacity = Math.max(0, (zNear - item.z) / 180);
        }

        item.el.style.opacity = opacity.toFixed(2);
        item.el.style.transform = `translate3d(${item.x}px, ${item.y}px, ${item.z.toFixed(1)}px) rotateY(${item.rotY}deg) rotateZ(${item.rotZ}deg)`;
      }
    });
  }
}

// ======================================
// 4. MANGADEX DYNAMIC HOME, LIVE SEARCH & VIEWS
// ======================================

let activeSearchController = null;
let initialCatalogLoaded = false;

function ensureSearchDropdown() {
  const browseBar = document.querySelector(".browse-bar");
  if (!browseBar) return null;

  browseBar.style.position = "relative";
  let dropdown = document.getElementById("search-results-dropdown");

  if (!dropdown) {
    dropdown = document.createElement("div");
    dropdown.id = "search-results-dropdown";
    Object.assign(dropdown.style, {
      position: "absolute",
      top: "100%",
      left: "50%",
      transform: "translateX(-50%)",
      width: "min(600px, 92vw)",
      maxHeight: "420px",
      overflowY: "auto",
      background: "#181818",
      border: "1px solid #333",
      borderRadius: "10px",
      boxShadow: "0 12px 32px rgba(0,0,0,0.85)",
      zIndex: "1500",
      display: "none",
      marginTop: "6px"
    });

    dropdown.addEventListener("click", e => {
      const item = e.target.closest("[data-manga-id]");
      if (item?.dataset.mangaId) {
        window.location.href = `/manga.html?id=${encodeURIComponent(item.dataset.mangaId)}`;
      }
    });

    browseBar.appendChild(dropdown);
  }
  return dropdown;
}

function setDropdownMessage(dropdown, text, color = "#aaa") {
  dropdown.textContent = "";
  const msg = document.createElement("div");
  msg.style.padding = "14px";
  msg.style.color = color;
  msg.style.textAlign = "center";
  msg.textContent = text;
  dropdown.appendChild(msg);
}

async function updateCardViews(mangaList) {
  await Promise.allSettled(
    mangaList.map(async manga => {
      const res = await fetch(`/views/${encodeURIComponent(manga.id)}`);
      if (!res.ok) return;
      const data = await res.json();
      let formattedViews = typeof data.views === "number" ? data.views : 0;

      if (formattedViews >= 1000000) {
        formattedViews = (formattedViews / 1000000).toFixed(2) + "m";
      } else if (formattedViews >= 1000) {
        formattedViews = (formattedViews / 1000).toFixed(2) + "k";
      }

      const viewEl = document.getElementById(`${manga.id}-views`);
      if (viewEl) viewEl.textContent = `${formattedViews} views`;
    })
  );
}

function animateCatalogCards() {
  if (!window.gsap || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  gsap.utils.toArray(".manga-carousel").forEach(container => {
    const cards = container.querySelectorAll(".manga-card");
    if (!cards.length) return;

    gsap.fromTo(
      cards,
      { y: 60, opacity: 0, scale: 0.9 },
      {
        y: 0,
        opacity: 1,
        scale: 1,
        duration: 0.7,
        stagger: 0.12,
        ease: "power2.out",
        clearProps: "transform",
        onComplete: () => cards.forEach(card => card.classList.add("ready")),
        scrollTrigger: window.ScrollTrigger
          ? {
              trigger: container,
              start: "top 80%",
              toggleActions: "play none none reverse"
            }
          : undefined
      }
    );
  });

  if (window.ScrollTrigger) ScrollTrigger.refresh();
}

async function loadHomeCatalog(searchQuery = "") {
  const grids = document.querySelectorAll(".manga-grid");
  const featuredSlides = document.querySelectorAll(".featured-slide");
  const dropdown = ensureSearchDropdown();

  if (activeSearchController) {
    activeSearchController.abort();
  }
  activeSearchController = new AbortController();

  if (searchQuery && dropdown) {
    dropdown.style.display = "block";
    setDropdownMessage(dropdown, `Searching "${searchQuery}"...`, "#aaa");
  } else if (dropdown) {
    dropdown.style.display = "none";
  }

  // If clearing search and initial catalog is already rendered, keep existing page content
  if (!searchQuery && initialCatalogLoaded) {
    return;
  }

  try {
    const endpoint = searchQuery
      ? `/api/manga?q=${encodeURIComponent(searchQuery)}&limit=12`
      : `/api/manga?limit=21`;

    const res = await fetch(endpoint, { signal: activeSearchController.signal });
    if (!res.ok) {
      throw new Error(`Catalog request failed (${res.status})`);
    }

    const mangaList = await res.json();
    if (!Array.isArray(mangaList)) return;

    if (searchQuery && dropdown) {
      if (mangaList.length === 0) {
        setDropdownMessage(dropdown, `No manga found for "${searchQuery}"`, "#999");
      } else {
        dropdown.innerHTML = mangaList
          .map(
            manga => `
              <div data-manga-id="${escapeHtml(manga.id)}"
                   style="display:flex; align-items:center; gap:12px; padding:10px 14px; border-bottom:1px solid #262626; cursor:pointer; transition:background 0.15s;"
                   onmouseover="this.style.background='#252525'"
                   onmouseout="this.style.background='transparent'">
                <img src="${escapeHtml(safeImageUrl(manga.cover_image))}" alt="${escapeHtml(manga.title)}" style="width:42px; height:58px; object-fit:cover; border-radius:4px; flex-shrink:0;">
                <div style="overflow:hidden; text-align:left;">
                  <div style="color:#fff; font-weight:600; font-size:0.95rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(manga.title)}</div>
                  <div style="color:#999; font-size:0.8rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml((manga.description || "").slice(0, 80))}...</div>
                </div>
              </div>
            `
          )
          .join("");
      }
      return;
    }

    if (mangaList.length === 0) return;

    initialCatalogLoaded = true;
    initHero3DStage(mangaList);

    if (featuredSlides.length > 0) {
      featuredSlides.forEach((slide, idx) => {
        const manga = mangaList[idx];
        if (!manga) return;

        const img = slide.querySelector("img");
        const title = slide.querySelector("h2");
        const desc = slide.querySelector("p");
        const link = slide.querySelector("a");

        if (img) img.src = safeImageUrl(manga.cover_image);
        if (title) title.textContent = manga.title;
        if (desc) desc.textContent = (manga.description || "").slice(0, 140) + "...";
        if (link) link.href = `/manga.html?id=${encodeURIComponent(manga.id)}`;
      });
    }

    const catalogPool = mangaList.slice(3);

    grids.forEach((grid, gridIdx) => {
      const items = catalogPool.slice(gridIdx * 9, gridIdx * 9 + 9);
      if (items.length === 0) return;

      grid.innerHTML = items
        .map(
          manga => `
            <div class="manga-card ready" data-manga-id="${escapeHtml(manga.id)}">
              <img src="${escapeHtml(safeImageUrl(manga.cover_image))}" alt="${escapeHtml(manga.title)}" loading="lazy">
              <h3>${escapeHtml(manga.title)}</h3>
              <p id="${escapeHtml(manga.id)}-views">0 views</p>
            </div>
          `
        )
        .join("");

      if (!grid.dataset.bound) {
        grid.dataset.bound = "true";
        grid.addEventListener("click", e => {
          const card = e.target.closest(".manga-card[data-manga-id]");
          if (card?.dataset.mangaId) {
            window.location.href = `/manga.html?id=${encodeURIComponent(card.dataset.mangaId)}`;
          }
        });
      }
    });

    animateCatalogCards();
    updateCardViews(catalogPool);
  } catch (err) {
    if (err.name !== "AbortError") {
      console.error("Failed to load MangaDex catalog:", err);
      if (searchQuery && dropdown) {
        setDropdownMessage(dropdown, "Search temporarily unavailable.", "#e63946");
      }
    }
  }
}

const searchInput = document.getElementById("search-input");
if (searchInput) {
  let debounceTimer;
  searchInput.addEventListener("input", e => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      loadHomeCatalog(e.target.value.trim());
    }, 350);
  });
}

document.addEventListener("click", e => {
  const dropdown = document.getElementById("search-results-dropdown");
  if (dropdown && !e.target.closest(".browse-bar")) {
    dropdown.style.display = "none";
  }
});

loadHomeCatalog();

// ======================================
// 5. CLERK AUTHENTICATION
// ======================================

let userButtonMounted = false;

function updateAuthUI() {
  const loginBtn = document.getElementById("login-btn");
  const userButton = document.getElementById("user-button");

  if (window.Clerk && Clerk.isSignedIn) {
    if (loginBtn) loginBtn.style.display = "none";

    if (userButton) {
      userButton.style.display = "inline-block";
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
      }
    });

    updateAuthUI();

    Clerk.addListener(() => {
      updateAuthUI();
    });
  } catch (error) {
    console.error("Clerk failed:", error);
  }
});

// ======================================
// 6. MANGA CAROUSEL
// ======================================

function scrollManga(direction, button) {
  const triggerBtn = button || window.event?.currentTarget || window.event?.target;
  const carousel = triggerBtn
    ? triggerBtn.closest(".manga-carousel")
    : document.querySelector(".manga-carousel");

  if (!carousel) return;

  const mangaGrid = carousel.querySelector(".manga-grid");
  if (!mangaGrid) return;

  mangaGrid.scrollBy({
    left: direction * 400,
    behavior: "smooth"
  });
}

// ======================================
// 7. FEATURED MANGA AUTO SLIDER
// ======================================

let currentSlide = 0;
const slides = document.querySelectorAll(".featured-slide");

function showNextSlide() {
  if (slides.length <= 1) return;

  slides[currentSlide].classList.remove("active");
  currentSlide = (currentSlide + 1) % slides.length;
  slides[currentSlide].classList.add("active");
}

if (slides.length > 1) {
  setInterval(showNextSlide, 5000);
}

// ======================================
// 8. SCROLL, LOGO & NAVBAR ANIMATIONS
// ======================================

if (window.gsap) {
  const mm = gsap.matchMedia();

  mm.add("(prefers-reduced-motion: no-preference)", () => {
    gsap.utils
      .toArray([".featured-section", ".trending-section", ".manga-section"])
      .forEach(section => {
        gsap.fromTo(
          section,
          { y: 80, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 1.2,
            ease: "power3.out",
            scrollTrigger: window.ScrollTrigger
              ? {
                  trigger: section,
                  start: "top 85%",
                  toggleActions: "play none none reverse"
                }
              : undefined
          }
        );
      });

    if (window.ScrollTrigger) ScrollTrigger.refresh();

    gsap.to("#titlenav", {
      textShadow: "0 0 10px #e63946, 0 0 20px #e63946, 0 0 35px #e63946",
      duration: 1.5,
      repeat: -1,
      yoyo: true,
      ease: "sine.inOut"
    });

    const logo = document.querySelector("#titlenav");
    if (logo) {
      const text = logo.textContent;
      logo.innerHTML = [...text]
        .map(letter => (letter === " " ? " " : `<span class="logo-letter">${escapeHtml(letter)}</span>`))
        .join("");

      const logoLetters = document.querySelectorAll("#titlenav .logo-letter");

      gsap.from(logoLetters, {
        y: 25,
        opacity: 0,
        rotateX: -90,
        duration: 0.8,
        stagger: 0.07,
        ease: "back.out(1.7)",
        delay: 0.2
      });

      logo.addEventListener("mouseenter", () => {
        gsap.to(logo, { scale: 1.08, duration: 0.3, ease: "power2.out" });
      });

      logo.addEventListener("mouseleave", () => {
        gsap.to(logo, { scale: 1, duration: 0.3, ease: "power2.out" });
      });
    }

    gsap.from("nav a, nav button, .hamburger", {
      y: -15,
      opacity: 0,
      duration: 0.5,
      stagger: 0.08,
      delay: 0.25,
      ease: "power2.out",
      clearProps: "transform,opacity"
    });

    gsap.from(".browse-bar button, .browse-bar input", {
      y: 12,
      opacity: 0,
      duration: 0.5,
      stagger: 0.1,
      delay: 0.35,
      ease: "power2.out",
      clearProps: "transform,opacity"
    });

    const hamburger = document.querySelector(".hamburger");
    if (hamburger) {
      hamburger.addEventListener("mouseenter", () => {
        gsap.to(hamburger, { scale: 1.15, rotate: 90, duration: 0.25, ease: "back.out(1.7)" });
      });
      hamburger.addEventListener("mouseleave", () => {
        gsap.to(hamburger, { scale: 1, rotate: 0, duration: 0.25, ease: "power2.out" });
      });
    }
  });
}
