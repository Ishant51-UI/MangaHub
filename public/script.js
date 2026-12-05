gsap.registerPlugin(ScrollTrigger, ScrollToPlugin);



// ======================================
// 2. SIDEBAR
// ======================================

function toggleSidebar() {
    const sidebar = document.getElementById("sidebar");

    if (sidebar) {
        const isOpening = !sidebar.classList.contains("active");
        sidebar.classList.toggle("active");

        if (isOpening) {
            gsap.fromTo(".sidebar a",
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
// 3. MANGA VIEW COUNTS
// ======================================

// ======================================
// MANGADEX DYNAMIC HOME, VIEWS & SEARCH LOADER
// ======================================

// ======================================
// MANGADEX DYNAMIC HOME, LIVE SEARCH & VIEWS
// ======================================

let activeSearchController = null;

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
    browseBar.appendChild(dropdown);
  }
  return dropdown;
}

async function updateCardViews(mangaList) {
  for (const manga of mangaList) {
    try {
      const res = await fetch(`/views/${manga.id}`);
      const data = await res.json();
      let formattedViews = data.views || 0;

      if (formattedViews >= 1000000) {
        formattedViews = (formattedViews / 1000000).toFixed(2) + "m";
      } else if (formattedViews >= 1000) {
        formattedViews = (formattedViews / 1000).toFixed(2) + "k";
      }

      const viewEl = document.getElementById(`${manga.id}-views`);
      if (viewEl) viewEl.textContent = `${formattedViews} views`;
    } catch (_) {}
  }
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
    dropdown.innerHTML = `<div style="padding:14px; color:#aaa; text-align:center;">Searching "${searchQuery}"...</div>`;
  } else if (dropdown) {
    dropdown.style.display = "none";
  }

  try {
    const endpoint = searchQuery
      ? `/api/manga?q=${encodeURIComponent(searchQuery)}&limit=12`
      : `/api/manga?limit=21`;

    const res = await fetch(endpoint, { signal: activeSearchController.signal });
    const mangaList = await res.json();

    if (!Array.isArray(mangaList)) return;

    // Populate 3D floating hero covers after mangaList is fetched
    if (!searchQuery && typeof initHero3DStage === "function") {
      initHero3DStage(mangaList);
    }

    // Render live search dropdown when typing
    if (searchQuery && dropdown) {
      if (mangaList.length === 0) {
        dropdown.innerHTML = `<div style="padding:14px; color:#999; text-align:center;">No manga found for "${searchQuery}"</div>`;
      } else {
        dropdown.innerHTML = mangaList
          .map(
            manga => `
              <div onclick="window.location.href='/manga.html?id=${manga.id}'"
                   style="display:flex; align-items:center; gap:12px; padding:10px 14px; border-bottom:1px solid #262626; cursor:pointer; transition:background 0.15s;"
                   onmouseover="this.style.background='#252525'"
                   onmouseout="this.style.background='transparent'">
                <img src="${manga.cover_image}" alt="${manga.title}" style="width:42px; height:58px; object-fit:cover; border-radius:4px; flex-shrink:0;">
                <div style="overflow:hidden; text-align:left;">
                  <div style="color:#fff; font-weight:600; font-size:0.95rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${manga.title}</div>
                  <div style="color:#999; font-size:0.8rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${manga.description.slice(0, 80)}...</div>
                </div>
              </div>
            `
          )
          .join("");
      }
    }

    if (mangaList.length === 0) return;

    // Update Featured Slider on initial load
    if (!searchQuery && featuredSlides.length > 0) {
      featuredSlides.forEach((slide, idx) => {
        const manga = mangaList[idx];
        if (!manga) return;

        const img = slide.querySelector("img");
        const title = slide.querySelector("h2");
        const desc = slide.querySelector("p");
        const link = slide.querySelector("a");

        if (img) img.src = manga.cover_image;
        if (title) title.textContent = manga.title;
        if (desc) desc.textContent = manga.description.slice(0, 140) + "...";
        if (link) link.href = `/manga.html?id=${manga.id}`;
      });
    }

    // Update Popular & Top 10 grids
    const catalogPool = searchQuery ? mangaList : mangaList.slice(3);

    grids.forEach((grid, gridIdx) => {
      const items = searchQuery
        ? catalogPool
        : catalogPool.slice(gridIdx * 9, gridIdx * 9 + 9);

      if (items.length === 0) return;

      grid.innerHTML = items
        .map(
          manga => `
            <div class="manga-card ready" onclick="window.location.href='/manga.html?id=${manga.id}'">
              <img src="${manga.cover_image}" alt="${manga.title}" loading="lazy">
              <h3>${manga.title}</h3>
              <p id="${manga.id}-views">0 views</p>
            </div>
          `
        )
        .join("");
    });

    updateCardViews(catalogPool);
    if (window.ScrollTrigger) ScrollTrigger.refresh();
  } catch (err) {
    if (err.name !== "AbortError") {
      console.error("Failed to load MangaDex catalog:", err);
    }
  }
}

// const searchInput = document.getElementById("search-input");
// if (searchInput) {
//   let debounceTimer;
//   searchInput.addEventListener("input", e => {
//     clearTimeout(debounceTimer);
//     const val = e.target.value.trim();
//     debounceTimer = setTimeout(() => {
//       loadHomeCatalog(val);
//     }, 300);
//   });

  // Hide dropdown when clicking outside
  document.addEventListener("click", e => {
    const dropdown = document.getElementById("search-results-dropdown");
    if (dropdown && !e.target.closest(".browse-bar")) {
      dropdown.style.display = "none";
    }
  });


// Initial catalog load
loadHomeCatalog();


// ======================================
// 4. CLERK AUTHENTICATION
// ======================================

function updateAuthUI() {
    const loginBtn = document.getElementById("login-btn");
    const userButton = document.getElementById("user-button");

    if (Clerk.isSignedIn) {
        if (loginBtn) loginBtn.style.display = "none";

        if (userButton) {
            userButton.style.display = "inline-block";
            Clerk.mountUserButton(userButton);
        }
    } else {
        if (userButton) {
            Clerk.unmountUserButton(userButton);
            userButton.style.display = "none";
        }

        if (loginBtn) {
            loginBtn.style.display = "inline-block";
            loginBtn.onclick = () => Clerk.openSignIn();
        }
    }
}

window.addEventListener("load", async () => {
    try {
        await Clerk.load({
            ui: {
                ClerkUI: window.__internal_ClerkUICtor
            }
        });

        // Set initial UI state
        updateAuthUI();

        // Automatically update UI right after login/logout without requiring a refresh
        Clerk.addListener(({ user }) => {
            updateAuthUI();
        });

    } catch (error) {
        console.error("Clerk failed:", error);
    }
});

// ======================================
// 5. MANGA CAROUSEL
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
// 6. FEATURED MANGA AUTO SLIDER
// ======================================

let currentSlide = 0;

const slides = document.querySelectorAll(".featured-slide");

function showNextSlide() {
    if (slides.length <= 1) return;

    slides[currentSlide].classList.remove("active");

    currentSlide++;

    if (currentSlide >= slides.length) {
        currentSlide = 0;
    }

    slides[currentSlide].classList.add("active");
}

if (slides.length > 1) {
    setInterval(showNextSlide, 5000);
}


const mm = gsap.matchMedia();

mm.add("(prefers-reduced-motion: no-preference)", () => {
    // Paste Sections 7–11 (Hero Parallax, Hero Scroll, Section & Card Stagger, Logo, Navbar) here

// ======================================
// // ======================================
// 3D MOUSE-REACTIVE HERO STAGE
// ======================================

function initHero3DStage(mangaList) {
  const stage = document.getElementById("hero-3d-stage");
  const plane = document.getElementById("hero-3d-plane");
  if (!stage || !plane || !Array.isArray(mangaList) || mangaList.length === 0) return;

  const layoutSlots = [
    { top: "8%",  left: "6%",  z: 110,  rot: -8, scale: 1.05, blur: 0 },
    { top: "12%", left: "26%", z: -140, rot: 6,  scale: 0.82, blur: 1.5 },
    { top: "6%",  left: "68%", z: -120, rot: -5, scale: 0.85, blur: 1.5 },
    { top: "10%", left: "84%", z: 130,  rot: 9,  scale: 1.08, blur: 0 },
    { top: "58%", left: "4%",  z: 90,   rot: 7,  scale: 1.0,  blur: 0 },
    { top: "64%", left: "24%", z: -160, rot: -6, scale: 0.78, blur: 2 },
    { top: "62%", left: "70%", z: -150, rot: 5,  scale: 0.8,  blur: 2 },
    { top: "55%", left: "86%", z: 120,  rot: -9, scale: 1.05, blur: 0 }
  ];

  plane.innerHTML = mangaList
    .slice(0, layoutSlots.length)
    .map((manga, idx) => {
      const s = layoutSlots[idx];
      return `
        <div class="hero-float-card"
             onclick="window.location.href='/manga.html?id=${manga.id}'"
             style="top:${s.top}; left:${s.left}; filter:blur(${s.blur}px); z-index:${s.z > 0 ? 15 : 5};">
          <img src="${manga.cover_image}" alt="${manga.title}">
        </div>
      `;
    })
    .join("");

  const cards = gsap.utils.toArray(".hero-float-card");

  cards.forEach((card, idx) => {
    const slot = layoutSlots[idx];
    gsap.set(card, { z: slot.z, rotationZ: slot.rot, scale: slot.scale });

    gsap.to(card, {
      y: idx % 2 === 0 ? -14 : 14,
      rotationZ: slot.rot + (idx % 2 === 0 ? 3 : -3),
      duration: 2.6 + idx * 0.25,
      repeat: -1,
      yoyo: true,
      ease: "sine.inOut"
    });
  });

  const rotateXTo = gsap.quickTo(plane, "rotationX", { duration: 0.6, ease: "power3.out" });
  const rotateYTo = gsap.quickTo(plane, "rotationY", { duration: 0.6, ease: "power3.out" });
  const moveXTo   = gsap.quickTo(plane, "x",         { duration: 0.6, ease: "power3.out" });
  const moveYTo   = gsap.quickTo(plane, "y",         { duration: 0.6, ease: "power3.out" });

  stage.addEventListener("mousemove", e => {
    const rect = stage.getBoundingClientRect();
    const normX = (e.clientX - rect.left) / rect.width - 0.5;
    const normY = (e.clientY - rect.top) / rect.height - 0.5;

    rotateYTo(normX * 22);
    rotateXTo(-normY * 18);
    moveXTo(-normX * 45);
    moveYTo(-normY * 35);
  });

  stage.addEventListener("mouseleave", () => {
    rotateXTo(0);
    rotateYTo(0);
    moveXTo(0);
    moveYTo(0);
  });
}

// ======================================
// 9. SECTION & MANGA CARD ANIMATIONS
// ======================================

// Section animations (headings and featured section)
gsap.utils.toArray([
    ".featured-section",
    ".trending-section",
    ".manga-section"
]).forEach((section) => {

    gsap.fromTo(section,
        {
            y: 80,
            opacity: 0
        },
        {
            y: 0,
            opacity: 1,
            duration: 1.2,
            ease: "power3.out",

            scrollTrigger: {
                
                trigger: section,
                start: "top 85%",
                toggleActions: "play none none reverse"
            }
        }
    );

});

// Manga card stagger animations
gsap.utils.toArray(".manga-carousel").forEach((container) => {

    const cards = container.querySelectorAll(".manga-card");

    if (!cards.length) return;

    gsap.fromTo(cards,
        {
            y: 60,
            opacity: 0,
            scale: 0.9
        },
        {
            y: 0,
            opacity: 1,
            scale: 1,
            duration: 0.7,
            stagger: 0.15,
            ease: "power2.out",
            clearProps: "transform",
            onComplete: () => cards.forEach(card => card.classList.add("ready")),

            scrollTrigger: {
               
                trigger: container,
                start: "top 80%",
                toggleActions: "play none none reverse"
            }
        }
    );

});

// Recalculate trigger offsets after pinned hero + card setup
ScrollTrigger.refresh();


// ======================================
// 10. MANGA HUB LOGO ANIMATION
// ======================================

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

    logo.innerHTML = [...text].map(letter => {
        if (letter === " ") return " ";

        return `<span class="logo-letter">${letter}</span>`;
    }).join("");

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
        gsap.to(logo, {
            scale: 1.08,
            duration: 0.3,
            ease: "power2.out"
        });
    });

    logo.addEventListener("mouseleave", () => {
        gsap.to(logo, {
            scale: 1,
            duration: 0.3,
            ease: "power2.out"
        });
    });
}
// ======================================
// 11. HEADER, NAV & BROWSE BAR ANIMATIONS
// ======================================

// 1. Stagger nav links, hamburger, and browse bar button on load
gsap.from("nav a, nav button, .hamburger", {
    y: -15,
    opacity: 0,
    duration: 0.5,
    stagger: 0.08,
    delay: 0.25, // Waits slightly for your CSS header slideDown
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

// 2. Hamburger subtle spin/scale on hover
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

// ======================================
// MANGADEX DYNAMIC HOME & SEARCH LOADER
// ======================================



// Replace BOTH your old searchInput block and the new one with this single block:
const searchInput = document.getElementById("search-input");
if (searchInput) {
  let debounceTimer;
  searchInput.addEventListener("input", e => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      loadHomeCatalog(e.target.value.trim());
    }, 400);
  });
}