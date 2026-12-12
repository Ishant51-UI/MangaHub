// ======================================
// CUSTOM HEADLESS CLERK AUTH & PROFILE MENU
// ======================================

(function () {
  let clerkReady = false;
  let activeTab = "signin"; // "signin" | "signup"
  let verifyMode = null;    // null | "signin" | "signup"
  let activeSignIn = null;
  let activeSignUp = null;
  let activeEmailFactor = null;
  let pendingEmail = "";
  let isSubmitting = false;
  let renderedUserKey = null;

  const changeListeners = new Set();

  const EYE_OPEN_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
      <circle cx="12" cy="12" r="3"></circle>
    </svg>
  `;

  const EYE_CLOSED_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path>
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path>
      <line x1="1" y1="1" x2="23" y2="23"></line>
    </svg>
  `;

  const GOOGLE_ICON_SVG = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#EA4335" d="M12 10.2v3.92h5.46c-.24 1.26-.96 2.33-2.04 3.04l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.47 0-.72-.06-1.41-.19-2.05H12z"></path>
      <path fill="#34A853" d="M12 22c2.75 0 5.06-.91 6.75-2.48l-3.3-2.56c-.91.61-2.08.97-3.45.97-2.65 0-4.9-1.79-5.7-4.2H2.89v2.64A10 10 0 0 0 12 22z"></path>
      <path fill="#4A90E2" d="M6.3 13.73A5.99 5.99 0 0 1 5.98 12c0-.6.11-1.18.32-1.73V7.63H2.89A10 10 0 0 0 2 12c0 1.61.39 3.14 1.09 4.37l3.21-2.64z"></path>
      <path fill="#FBBC05" d="M12 6.07c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 3.04 14.74 2 12 2A10 10 0 0 0 2.89 7.63l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"></path>
    </svg>
  `;

  function setPanelVisible(el, visible) {
    if (!el) return;
    el.hidden = !visible;
    el.classList.toggle("mh-hidden", !visible);
  }

  function resetPasswordVisibility(modal) {
    if (!modal) return;
    modal.querySelectorAll("[data-toggle-password]").forEach(btn => {
      const target = document.getElementById(btn.dataset.togglePassword);
      if (target) target.type = "password";
      btn.setAttribute("aria-label", "Show password");
      btn.setAttribute("aria-pressed", "false");
      btn.innerHTML = EYE_OPEN_SVG;
    });
  }

  function extractClerkError(err) {
    return (
      err?.errors?.[0]?.longMessage ||
      err?.errors?.[0]?.message ||
      err?.message ||
      "Authentication failed. Please try again."
    );
  }

  function ensureModal() {
    let modal = document.getElementById("mh-auth-modal");
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = "mh-auth-modal";
    modal.className = "mh-auth-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "mh-auth-heading");

    modal.innerHTML = `
      <div class="mh-auth-backdrop" data-close-auth></div>
      <div class="mh-auth-dialog">
        <button type="button" class="mh-auth-close" aria-label="Close authentication modal" data-close-auth>&times;</button>

        <div class="mh-auth-brand">
          <h2>Manga <span>Hub</span></h2>
          <p id="mh-auth-heading">Sign in to sync your manga list</p>
        </div>

        <div class="mh-auth-tabs" id="mh-auth-tabs">
          <button type="button" class="mh-auth-tab active" data-auth-tab="signin">Sign In</button>
          <button type="button" class="mh-auth-tab" data-auth-tab="signup">Create Account</button>
        </div>

        <div id="mh-auth-error" class="mh-auth-error" role="alert"></div>
        <div id="mh-auth-info" class="mh-auth-info"></div>

        <!-- Sign In Form -->
        <form id="mh-signin-form" class="mh-auth-form" novalidate>
          <button type="button" class="mh-oauth-btn" data-oauth-provider="oauth_google" data-oauth-mode="signin">
            ${GOOGLE_ICON_SVG}
            <span>Continue with Google</span>
          </button>
          <div class="mh-oauth-divider"><span>or</span></div>
          <div class="mh-auth-field">
            <label for="mh-signin-email">Email</label>
            <input id="mh-signin-email" type="email" autocomplete="email" placeholder="you@example.com" required>
          </div>
          <div class="mh-auth-field">
            <label for="mh-signin-password">Password</label>
            <div class="mh-password-wrap">
              <input id="mh-signin-password" type="password" autocomplete="current-password" placeholder="Enter your password" required>
              <button type="button" class="mh-password-toggle" data-toggle-password="mh-signin-password" aria-label="Show password" aria-pressed="false">${EYE_OPEN_SVG}</button>
            </div>
          </div>
          <button type="submit" id="mh-signin-submit" class="mh-auth-submit">Sign In</button>
        </form>

        <!-- Sign Up Form -->
        <form id="mh-signup-form" class="mh-auth-form mh-hidden" hidden novalidate>
          <button type="button" class="mh-oauth-btn" data-oauth-provider="oauth_google" data-oauth-mode="signup">
            ${GOOGLE_ICON_SVG}
            <span>Continue with Google</span>
          </button>
          <div class="mh-oauth-divider"><span>or</span></div>
          <div class="mh-auth-field">
            <label for="mh-signup-email">Email</label>
            <input id="mh-signup-email" type="email" autocomplete="email" placeholder="you@example.com" required>
          </div>
          <div class="mh-auth-field">
            <label for="mh-signup-password">Password</label>
            <div class="mh-password-wrap">
              <input id="mh-signup-password" type="password" autocomplete="new-password" placeholder="Create a strong password" required>
              <button type="button" class="mh-password-toggle" data-toggle-password="mh-signup-password" aria-label="Show password" aria-pressed="false">${EYE_OPEN_SVG}</button>
            </div>
          </div>
          <div id="clerk-captcha" class="mh-captcha-wrap"></div>
          <button type="submit" id="mh-signup-submit" class="mh-auth-submit">Create Account</button>
        </form>

        <!-- 6-Digit Email Verification / Device Trust Form -->
        <form id="mh-verify-form" class="mh-auth-form mh-hidden" hidden novalidate>
          <p id="mh-verify-subtitle" class="mh-verify-subtitle"></p>
          <div class="mh-auth-field">
            <label for="mh-verify-code">6-Digit Verification Code</label>
            <input
              id="mh-verify-code"
              class="mh-otp-input"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              placeholder="000000"
              required
            >
          </div>
          <button type="submit" id="mh-verify-submit" class="mh-auth-submit">Verify Code</button>
          <div class="mh-auth-secondary-row">
            <button type="button" id="mh-verify-back" class="mh-auth-link-btn">← Back</button>
            <button type="button" id="mh-verify-resend" class="mh-auth-link-btn">Resend code</button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(modal);

    modal.querySelectorAll("[data-close-auth]").forEach(el => {
      el.addEventListener("click", closeModal);
    });

    modal.querySelectorAll("[data-auth-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (isSubmitting) return;
        setAuthView(btn.dataset.authTab);
      });
    });

    modal.querySelectorAll("[data-toggle-password]").forEach(btn => {
      btn.addEventListener("click", () => {
        const input = document.getElementById(btn.dataset.togglePassword);
        if (!input) return;
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
        btn.setAttribute("aria-pressed", String(!showing));
        btn.innerHTML = showing ? EYE_OPEN_SVG : EYE_CLOSED_SVG;
      });
    });

    modal.querySelectorAll("[data-oauth-provider]").forEach(btn => {
      btn.addEventListener("click", () => {
        handleOAuthRedirect(btn.dataset.oauthProvider, btn.dataset.oauthMode);
      });
    });

    document.getElementById("mh-signin-form").addEventListener("submit", handleSignInSubmit);
    document.getElementById("mh-signup-form").addEventListener("submit", handleSignUpSubmit);
    document.getElementById("mh-verify-form").addEventListener("submit", handleVerifySubmit);
    document.getElementById("mh-verify-back").addEventListener("click", handleVerifyBack);
    document.getElementById("mh-verify-resend").addEventListener("click", handleResendCode);

    return modal;
  }

  function showError(message) {
    const el = document.getElementById("mh-auth-error");
    if (!el) return;
    if (message) {
      el.textContent = message;
      el.classList.add("visible");
    } else {
      el.textContent = "";
      el.classList.remove("visible");
    }
  }

  function showInfo(message) {
    const el = document.getElementById("mh-auth-info");
    if (!el) return;
    if (message) {
      el.textContent = message;
      el.classList.add("visible");
    } else {
      el.textContent = "";
      el.classList.remove("visible");
    }
  }

  function setBusy(busy, labelOverride = null) {
    isSubmitting = busy;
    const signInBtn = document.getElementById("mh-signin-submit");
    const signUpBtn = document.getElementById("mh-signup-submit");
    const verifyBtn = document.getElementById("mh-verify-submit");
    const resendBtn = document.getElementById("mh-verify-resend");
    const backBtn = document.getElementById("mh-verify-back");

    if (signInBtn) {
      signInBtn.disabled = busy;
      signInBtn.textContent = busy && activeTab === "signin" && !verifyMode ? (labelOverride || "Signing in...") : "Sign In";
    }
    if (signUpBtn) {
      signUpBtn.disabled = busy;
      signUpBtn.textContent = busy && activeTab === "signup" && !verifyMode ? (labelOverride || "Creating account...") : "Create Account";
    }
    if (verifyBtn) {
      verifyBtn.disabled = busy;
      verifyBtn.textContent = busy && verifyMode ? (labelOverride || "Verifying...") : "Verify Code";
    }
    if (resendBtn) resendBtn.disabled = busy;
    if (backBtn) backBtn.disabled = busy;
    document.querySelectorAll("[data-oauth-provider]").forEach(btn => {
      btn.disabled = busy;
    });
  }

  function setAuthView(mode, infoMessage = "") {
    ensureModal();
    showError("");
    showInfo(infoMessage);

    const tabs = document.getElementById("mh-auth-tabs");
    const heading = document.getElementById("mh-auth-heading");
    const signInForm = document.getElementById("mh-signin-form");
    const signUpForm = document.getElementById("mh-signup-form");
    const verifyForm = document.getElementById("mh-verify-form");
    const verifySubtitle = document.getElementById("mh-verify-subtitle");
    const verifyCodeInput = document.getElementById("mh-verify-code");

    if (mode === "signin" || mode === "signup") {
      activeTab = mode;
      verifyMode = null;
      setPanelVisible(tabs, true);
      setPanelVisible(signInForm, mode === "signin");
      setPanelVisible(signUpForm, mode === "signup");
      setPanelVisible(verifyForm, false);

      tabs.querySelectorAll("[data-auth-tab]").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.authTab === mode);
      });

      heading.textContent =
        mode === "signin"
          ? "Sign in to sync your manga list"
          : "Create an account to save your favourites";

      requestAnimationFrame(() => {
        const input = document.getElementById(
          mode === "signin" ? "mh-signin-email" : "mh-signup-email"
        );
        input?.focus();
      });
    } else if (mode === "signin-verify" || mode === "signup-verify") {
      verifyMode = mode === "signin-verify" ? "signin" : "signup";
      setPanelVisible(tabs, false);
      setPanelVisible(signInForm, false);
      setPanelVisible(signUpForm, false);
      setPanelVisible(verifyForm, true);

      if (verifyMode === "signin") {
        heading.textContent = "Verify this device";
        verifySubtitle.textContent = `Enter the 6-digit verification code sent to ${pendingEmail}.`;
      } else {
        heading.textContent = "Verify your email";
        verifySubtitle.textContent = `Enter the 6-digit confirmation code sent to ${pendingEmail}.`;
      }

      if (verifyCodeInput) {
        verifyCodeInput.value = "";
        requestAnimationFrame(() => verifyCodeInput.focus());
      }
    }
  }

  function openModal(mode = "signin") {
    const modal = ensureModal();
    activeSignIn = null;
    activeSignUp = null;
    activeEmailFactor = null;
    resetPasswordVisibility(modal);
    setAuthView(mode === "signup" ? "signup" : "signin");
    modal.classList.add("open");
  }

  function closeModal() {
    const modal = document.getElementById("mh-auth-modal");
    if (!modal) return;
    modal.classList.remove("open");
    resetPasswordVisibility(modal);
    showError("");
    showInfo("");
  }

  async function handleOAuthRedirect(strategy, mode = "signin") {
    if (isSubmitting) return;

    if (!clerkReady || !window.Clerk?.client) {
      showError("Authentication service is still loading. Please try again in a moment.");
      return;
    }

    showError("");
    showInfo("");
    setBusy(true);

    try {
      const params = {
        strategy,
        redirectUrl: "/sso-callback",
        redirectUrlComplete: "/"
      };

      if (mode === "signup" && window.Clerk.client.signUp) {
        try {
          await window.Clerk.client.signUp.authenticateWithRedirect(params);
          return;
        } catch {
          await window.Clerk.client.signIn.authenticateWithRedirect(params);
          return;
        }
      }

      await window.Clerk.client.signIn.authenticateWithRedirect(params);
    } catch (err) {
      showError(extractClerkError(err));
      setBusy(false);
    }
  }

  async function handleSignInSubmit(e) {
    e.preventDefault();
    if (isSubmitting) return;

    if (!clerkReady || !window.Clerk?.client) {
      showError("Authentication service is still loading. Please try again in a moment.");
      return;
    }

    const email = document.getElementById("mh-signin-email")?.value.trim() || "";
    const password = document.getElementById("mh-signin-password")?.value || "";

    if (!email || !password) {
      showError("Please enter both your email address and password.");
      return;
    }

    showError("");
    showInfo("");
    setBusy(true);

    try {
      let signInAttempt = await window.Clerk.client.signIn.create({
        identifier: email,
        password
      });

      if (signInAttempt.status === "needs_first_factor") {
        signInAttempt = await signInAttempt.attemptFirstFactor({
          strategy: "password",
          password
        });
      }

      activeSignIn = signInAttempt;

      if (signInAttempt.status === "complete") {
        await window.Clerk.setActive({ session: signInAttempt.createdSessionId });
        closeModal();
        return;
      }

      if (
        signInAttempt.status === "needs_second_factor" ||
        signInAttempt.status === "needs_client_trust"
      ) {
        const factors = Array.isArray(signInAttempt.supportedSecondFactors)
          ? signInAttempt.supportedSecondFactors
          : [];
        const emailFactor = factors.find(f => f.strategy === "email_code");

        if (!emailFactor) {
          showError("A second verification factor is required, but email code is not available.");
          return;
        }

        activeEmailFactor = emailFactor;
        pendingEmail = emailFactor.safeIdentifier || email;

        await signInAttempt.prepareSecondFactor({
          strategy: "email_code",
          ...(emailFactor.emailAddressId ? { emailAddressId: emailFactor.emailAddressId } : {})
        });

        setAuthView("signin-verify");
        return;
      }

      showError(`Unable to complete sign-in (status: ${signInAttempt.status}).`);
    } catch (err) {
      showError(extractClerkError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignUpSubmit(e) {
    e.preventDefault();
    if (isSubmitting) return;

    if (!clerkReady || !window.Clerk?.client) {
      showError("Authentication service is still loading. Please try again in a moment.");
      return;
    }

    const emailAddress = document.getElementById("mh-signup-email")?.value.trim() || "";
    const password = document.getElementById("mh-signup-password")?.value || "";

    if (!emailAddress || !password) {
      showError("Please enter an email address and password.");
      return;
    }

    showError("");
    showInfo("");
    setBusy(true);

    try {
      const signUpAttempt = await window.Clerk.client.signUp.create({
        emailAddress,
        password
      });

      activeSignUp = signUpAttempt;
      pendingEmail = emailAddress;

      if (signUpAttempt.status === "complete") {
        await window.Clerk.setActive({ session: signUpAttempt.createdSessionId });
        closeModal();
        return;
      }

      if (signUpAttempt.status === "missing_requirements") {
        await signUpAttempt.prepareEmailAddressVerification({
          strategy: "email_code"
        });
        setAuthView("signup-verify");
        return;
      }

      showError(`Sign-up requires additional steps (status: ${signUpAttempt.status}).`);
    } catch (err) {
      showError(extractClerkError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifySubmit(e) {
    e.preventDefault();
    if (isSubmitting) return;

    const code = (document.getElementById("mh-verify-code")?.value || "").trim();
    if (!/^\d{6}$/.test(code)) {
      showError("Please enter the 6-digit verification code from your email.");
      return;
    }

    showError("");
    showInfo("");
    setBusy(true);

    try {
      if (verifyMode === "signup" && activeSignUp) {
        const result = await activeSignUp.attemptEmailAddressVerification({ code });
        activeSignUp = result;

        if (result.status === "complete") {
          await window.Clerk.setActive({ session: result.createdSessionId });
          closeModal();
          return;
        }

        showError(`Email verification incomplete (status: ${result.status}).`);
      } else if (verifyMode === "signin" && activeSignIn) {
        const result = await activeSignIn.attemptSecondFactor({
          strategy: "email_code",
          code
        });
        activeSignIn = result;

        if (result.status === "complete") {
          await window.Clerk.setActive({ session: result.createdSessionId });
          closeModal();
          return;
        }

        showError(`Device verification incomplete (status: ${result.status}).`);
      } else {
        showError("Verification session expired. Please start again.");
      }
    } catch (err) {
      showError(extractClerkError(err));
    } finally {
      setBusy(false);
    }
  }

  function handleVerifyBack() {
    if (isSubmitting) return;
    setAuthView(verifyMode === "signup" ? "signup" : "signin");
  }

  async function handleResendCode() {
    if (isSubmitting) return;
    showError("");
    showInfo("");
    setBusy(true, "Sending...");

    try {
      if (verifyMode === "signup" && activeSignUp) {
        await activeSignUp.prepareEmailAddressVerification({ strategy: "email_code" });
      } else if (verifyMode === "signin" && activeSignIn) {
        await activeSignIn.prepareSecondFactor({
          strategy: "email_code",
          ...(activeEmailFactor?.emailAddressId
            ? { emailAddressId: activeEmailFactor.emailAddressId }
            : {})
        });
      }
      showInfo(`A new verification code has been sent to ${pendingEmail}.`);
    } catch (err) {
      showError(extractClerkError(err));
    } finally {
      setBusy(false);
    }
  }

  function renderProfileMenu(userButton, user) {
    const email = user.primaryEmailAddress?.emailAddress || "";
    const displayName = user.fullName || user.firstName || user.username || email || "Reader";
    const imageUrl = user.hasImage && user.imageUrl ? user.imageUrl : "";
    const key = `${user.id}|${displayName}|${email}|${imageUrl}`;

    if (renderedUserKey === key && userButton.querySelector(".mh-profile-menu")) {
      return;
    }
    renderedUserKey = key;

    userButton.textContent = "";

    const wrapper = document.createElement("div");
    wrapper.className = "mh-profile-menu";

    const avatarBtn = document.createElement("button");
    avatarBtn.type = "button";
    avatarBtn.className = "mh-avatar-btn";
    avatarBtn.setAttribute("aria-haspopup", "true");
    avatarBtn.setAttribute("aria-expanded", "false");
    avatarBtn.setAttribute("aria-label", "Account menu");

    if (imageUrl) {
      const img = document.createElement("img");
      img.className = "mh-avatar-img";
      img.src = imageUrl;
      img.alt = displayName;
      avatarBtn.appendChild(img);
    } else {
      const fallback = document.createElement("span");
      fallback.className = "mh-avatar-fallback";
      fallback.textContent = displayName.trim().charAt(0).toUpperCase() || "M";
      avatarBtn.appendChild(fallback);
    }

    const chevron = document.createElement("span");
    chevron.className = "mh-avatar-chevron";
    chevron.textContent = "▼";
    avatarBtn.appendChild(chevron);

    const dropdown = document.createElement("div");
    dropdown.className = "mh-profile-dropdown";
    dropdown.setAttribute("role", "menu");

    const header = document.createElement("div");
    header.className = "mh-profile-header";

    const nameEl = document.createElement("div");
    nameEl.className = "mh-profile-name";
    nameEl.textContent = displayName;
    header.appendChild(nameEl);

    if (email && email !== displayName) {
      const emailEl = document.createElement("div");
      emailEl.className = "mh-profile-email";
      emailEl.textContent = email;
      header.appendChild(emailEl);
    }

    const watchlistLink = document.createElement("a");
    watchlistLink.className = "mh-profile-item";
    watchlistLink.href = "/watchlist.html";
    watchlistLink.setAttribute("role", "menuitem");
    watchlistLink.textContent = "My Manga List";

    const signOutBtn = document.createElement("button");
    signOutBtn.type = "button";
    signOutBtn.className = "mh-profile-signout";
    signOutBtn.setAttribute("role", "menuitem");
    signOutBtn.textContent = "Sign Out";
    signOutBtn.addEventListener("click", async () => {
      dropdown.classList.remove("open");
      avatarBtn.setAttribute("aria-expanded", "false");
      if (window.Clerk) {
        await window.Clerk.signOut();
      }
    });

    dropdown.appendChild(header);
    dropdown.appendChild(watchlistLink);
    dropdown.appendChild(signOutBtn);

    avatarBtn.addEventListener("click", e => {
      e.stopPropagation();
      const willOpen = !dropdown.classList.contains("open");
      dropdown.classList.toggle("open", willOpen);
      avatarBtn.setAttribute("aria-expanded", String(willOpen));
    });

    wrapper.appendChild(avatarBtn);
    wrapper.appendChild(dropdown);
    userButton.appendChild(wrapper);
  }

  function updateAuthUI() {
    const loginBtn = document.getElementById("login-btn");
    const userButton = document.getElementById("user-button");
    const isSignedIn = Boolean(window.Clerk?.isSignedIn && window.Clerk?.user);

    if (isSignedIn) {
      if (loginBtn) loginBtn.style.display = "none";
      if (userButton) {
        userButton.style.display = "inline-flex";
        renderProfileMenu(userButton, window.Clerk.user);
      }
    } else {
      renderedUserKey = null;
      if (userButton) {
        userButton.textContent = "";
        userButton.style.display = "none";
      }
      if (loginBtn) {
        loginBtn.style.display = "inline-block";
        loginBtn.onclick = () => openModal("signin");
      }
    }
  }

  function notifyListeners() {
    updateAuthUI();
    changeListeners.forEach(cb => {
      try {
        cb({
          isSignedIn: Boolean(window.Clerk?.isSignedIn),
          user: window.Clerk?.user || null
        });
      } catch (err) {
        console.error("Auth listener error:", err);
      }
    });
  }

  document.addEventListener("click", e => {
    if (e.target.closest("#login-btn")) {
      openModal("signin");
      return;
    }

    const menu = document.querySelector(".mh-profile-menu");
    const dropdown = menu?.querySelector(".mh-profile-dropdown");
    const avatarBtn = menu?.querySelector(".mh-avatar-btn");
    if (dropdown && dropdown.classList.contains("open") && !menu.contains(e.target)) {
      dropdown.classList.remove("open");
      avatarBtn?.setAttribute("aria-expanded", "false");
    }
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      closeModal();
      const dropdown = document.querySelector(".mh-profile-dropdown.open");
      const avatarBtn = document.querySelector(".mh-avatar-btn");
      if (dropdown) {
        dropdown.classList.remove("open");
        avatarBtn?.setAttribute("aria-expanded", "false");
      }
    }
  });

  window.addEventListener("load", async () => {
    if (!window.Clerk) return;
    try {
      await window.Clerk.load();
      clerkReady = true;
      notifyListeners();
      window.Clerk.addListener(() => notifyListeners());
    } catch (err) {
      console.error("Clerk failed to initialize:", err);
    }
  });

  window.MangaHubAuth = {
    open: openModal,
    close: closeModal,
    isReady: () => clerkReady,
    isSignedIn: () => Boolean(window.Clerk?.isSignedIn && window.Clerk?.session),
    getUser: () => window.Clerk?.user || null,
    getToken: async () => {
      if (!window.Clerk?.session) return null;
      return await window.Clerk.session.getToken();
    },
    signOut: async () => {
      if (window.Clerk) await window.Clerk.signOut();
    },
    onChange: cb => {
      if (typeof cb !== "function") return () => {};
      changeListeners.add(cb);
      if (clerkReady) {
        cb({
          isSignedIn: Boolean(window.Clerk?.isSignedIn),
          user: window.Clerk?.user || null
        });
      }
      return () => changeListeners.delete(cb);
    }
  };
})();
