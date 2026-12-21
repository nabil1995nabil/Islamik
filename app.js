(() => {
  "use strict";
  const API = "https://api.alquran.cloud/v1";
  const KEYS = { surahs: "islamik:surahs:v1", bookmarks: "islamik:bookmarks:v1", last: "islamik:last:v1" };
  const body = document.body;
  const view = document.getElementById("pageView");
  const menu = document.getElementById("menuTrigger");
  const scrim = document.getElementById("drawerScrim");
  const searchButton = document.getElementById("searchTrigger");
  const mobile = window.matchMedia("(max-width: 760px)");
  const homeMarkup = view.innerHTML;
  const spiritualData = window.ISLAMIK_SPIRITUAL_DATA || { duas: [], names: [] };
  const duaCategories = Array.from(new Set(spiritualData.duas.map(function (item) { return item.category; })));
  let selectedDuaCategories = read("islamik:duas:categories:v1", null);
  if (!Array.isArray(selectedDuaCategories)) selectedDuaCategories = duaCategories.slice();
  selectedDuaCategories = selectedDuaCategories.filter(function (category) { return duaCategories.includes(category); });
  let selectedDuaIds = read("islamik:duas:selected:v1", []);
  if (!Array.isArray(selectedDuaIds)) selectedDuaIds = [];
  let showSelectedDuasOnly = false;
  let duaVisibleLimit = 48;
  let mushafMode = read("islamik:mushaf-mode:v1", "audio");

  const AUTH_KEYS = {
    cacheUser: "islamik:cache-user:v1",
    guestBookmarks: "islamik:guest:bookmarks:v1",
    guestProgress: "islamik:guest:last:v1",
    guestImported: "islamik:guest-imported:v1"
  };
  const USER_CACHE_PREFIX = "islamik:user:";
  let supabaseClient = null;
  let activeUser = null;
  let activeUserId = null;
  let cloudProgressTimer = 0;
  let authReady = false;
  let pendingAuthSession = null;

  function userCacheKey(userId, key) {
    const suffix = key === KEYS.bookmarks ? "bookmarks" : "last";
    return USER_CACHE_PREFIX + userId + ":" + suffix + ":v1";
  }
  function rawStore(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }
  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      if (key === KEYS.bookmarks || key === KEYS.last) {
        if (activeUserId) {
          localStorage.setItem(userCacheKey(activeUserId, key), JSON.stringify(value));
        } else {
          localStorage.setItem(key === KEYS.bookmarks ? AUTH_KEYS.guestBookmarks : AUTH_KEYS.guestProgress, JSON.stringify(value));
        }
      }
    } catch (_) { toast("تعذّر الحفظ على هذا الجهاز."); }
  }

  function read(key, fallback) {
    try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : fallback; }
    catch (_) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch (_) { toast("تعذّر الحفظ على هذا الجهاز."); }
  }
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function ar(value) { return new Intl.NumberFormat("ar").format(Number(value)); }
  function norm(value) {
    return String(value || "").toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
      .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
      .replace(/[٠-٩]/g, function (digit) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)); }).trim();
  }

  const last = read(KEYS.last, {});
  const state = {
    surahs: [], cache: new Map(), pageCache: new Map(),
    selected: Number(last.surah) || 1,
    pendingAyah: Number(last.ayah) || 0,
    readerPage: Number(last.page) || 1,
    pageRequestId: 0, requestedPage: 0, requestId: 0,
    bookmarks: Array.isArray(read(KEYS.bookmarks, [])) ? read(KEYS.bookmarks, []) : [],
    fontSize: 23
  };

  const RECITERS = [
    { id: "ar.alafasy", name: "مشاري راشد العفاسي", bitrate: 128 },
    { id: "ar.husary", name: "محمود خليل الحصري", bitrate: 128 },
    { id: "ar.minshawi", name: "محمد صديق المنشاوي", bitrate: 128 },
    { id: "ar.abdulbasit", name: "عبد الباسط عبد الصمد", bitrate: 192 },
    { id: "ar.sudais", name: "عبد الرحمن السديس", bitrate: 192 },
    { id: "ar.shuraim", name: "سعود الشريم", bitrate: 128 },
    { id: "ar.ajamy", name: "أحمد بن علي العجمي", bitrate: 128 },
    { id: "ar.muhammadayoub", name: "محمد أيوب", bitrate: 128 },
    { id: "ar.hudhaify", name: "علي الحذيفي", bitrate: 128 },
    { id: "alkouchi-warsh", name: "العيون الكوشي · ورش عن نافع", mode: "surah", audioBase: "https://cdn.mp3quran.net/audio/laayoun-kouchi/r1/" }
  ];
  const playerState = {
    reciter: read("islamik:reciter:v1", "ar.alafasy"),
    repeat: [0, 1, 2, 3, 5].includes(Number(read("islamik:repeat:v1", 1))) ? Number(read("islamik:repeat:v1", 1)) : 1,
    speed: [0.75, 1, 1.25, 1.5].includes(Number(read("islamik:speed:v1", 1))) ? Number(read("islamik:speed:v1", 1)) : 1,
    currentIndex: -1,
    currentSurah: 0,
    repeatRuns: 0,
    audio: new Audio(),
    dock: null,
    seeking: false,
    follow: read("islamik:follow:v1", true) !== false
  };
  playerState.audio.preload = "none";
  playerState.audio.volume = 1;

  function makeEventId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      const r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 3 | 8)).toString(16);
    });
  }

  function pendingBookmarkKey(userId) {
    return USER_CACHE_PREFIX + userId + ":pending-bookmarks:v1";
  }
  function updatePendingBookmark(action, item) {
    if (!activeUserId || !item) return;
    const pending = read(pendingBookmarkKey(activeUserId), []);
    const id = Number(item.surahNumber) + ":" + Number(item.ayahNumber);
    const next = pending.filter(function (entry) { return entry.id !== id; });
    next.push({ action: action, id: id, item: Object.assign({}, item) });
    rawStore(pendingBookmarkKey(activeUserId), next);
  }
  function clearPendingBookmark(item) {
    if (!activeUserId || !item) return;
    const id = Number(item.surahNumber) + ":" + Number(item.ayahNumber);
    const key = pendingBookmarkKey(activeUserId);
    rawStore(key, read(key, []).filter(function (entry) { return entry.id !== id; }));
  }
  async function flushPendingBookmarks() {
    if (!activeUserId || !supabaseClient) return;
    const key = pendingBookmarkKey(activeUserId);
    const pending = read(key, []);
    for (const entry of pending) {
      const item = entry.item || {};
      if (entry.action === "delete") {
        const result = await supabaseClient.from("islamik_bookmarks").delete()
          .eq("user_id", activeUserId)
          .eq("surah_number", Number(item.surahNumber))
          .eq("ayah_number", Number(item.ayahNumber));
        if (result.error) {
          console.warn("Pending bookmark delete still needs sync:", result.error.message);
        } else {
          clearPendingBookmark(item);
          logReadingEvent("bookmark_removed", {
            surah_number: Number(item.surahNumber), ayah_number: Number(item.ayahNumber),
            global_ayah_number: Number(item.globalAyahNumber) || null,
            page_number: Number(item.pageNumber) || null
          });
        }
      } else if (entry.action === "upsert") {
        await pushBookmarksToCloud([item]);
      }
    }
  }

  function renderAuthArea() {
    const area = document.getElementById("islamikAuthArea");
    if (!area) return;
    if (!window.supabase || !supabaseClient) {
      area.innerHTML = '<span class="auth-unavailable">تعذّر تحميل خدمة الحساب</span>';
      return;
    }
    if (activeUser) {
      const name = activeUser.user_metadata && (activeUser.user_metadata.full_name || activeUser.user_metadata.name);
      const email = activeUser.email || "";
      const label = String(name || email || "مستخدم").trim();
      const initial = esc(label.slice(0, 1).toUpperCase());
      area.innerHTML =
        '<div class="sidebar-auth-profile"><span class="auth-avatar" aria-hidden="true">' + initial + '</span>' +
          '<span class="auth-user-copy"><strong>' + esc(label) + '</strong><small>' + esc(email) + '</small></span>' +
        '</div>' +
        '<button class="sidebar-auth-button auth-signout" type="button" data-auth-action="signout">خروج</button>';
    } else {
      area.innerHTML =
        '<button class="sidebar-auth-button auth-google" type="button" data-auth-action="google">' +
          '<span class="google-g" aria-hidden="true">G</span><span>تسجيل الدخول بـ Google</span>' +
        '</button>' +
        '<small class="auth-private-note">لحفظ قراءتك وعلاماتك في حسابك</small>';
    }
  }

  function refreshCurrentPageAfterSync() {
    const page = (location.hash || "#home").slice(1);
    if (page === "bookmarks") renderBookmarks();
    else if (page === "home") {
      view.innerHTML = homeMarkup;
      renderHomeProgressCard();
    }
  }

  function setCacheState(bookmarks, progress) {
    state.bookmarks = Array.isArray(bookmarks) ? bookmarks : [];
    const saved = progress && typeof progress === "object" ? progress : {};
    state.selected = Number(saved.surah) || 1;
    state.pendingAyah = Number(saved.ayah) || 0;
    state.readerPage = Number(saved.page) || 1;
    rawStore(KEYS.bookmarks, state.bookmarks);
    rawStore(KEYS.last, saved);
    if (activeUserId) {
      rawStore(userCacheKey(activeUserId, KEYS.bookmarks), state.bookmarks);
      rawStore(userCacheKey(activeUserId, KEYS.last), saved);
    } else {
      rawStore(AUTH_KEYS.guestBookmarks, state.bookmarks);
      rawStore(AUTH_KEYS.guestProgress, saved);
    }
  }

  function cloudBookmarkToLocal(row) {
    return {
      id: Number(row.surah_number) + ":" + Number(row.ayah_number),
      surahNumber: Number(row.surah_number),
      surahName: String(row.surah_name || "سورة"),
      ayahNumber: Number(row.ayah_number),
      text: String(row.ayah_text || ""),
      savedAt: Date.parse(row.created_at || "") || Date.now(),
      globalAyahNumber: Number(row.global_ayah_number),
      pageNumber: Number(row.page_number)
    };
  }

  async function prepareBookmarksForCloud(items) {
    const result = (items || []).map(function (item) { return Object.assign({}, item); });
    const surahsToFetch = Array.from(new Set(result.filter(function (item) {
      return !Number(item.globalAyahNumber || item.global_ayah_number) || !Number(item.pageNumber || item.page_number);
    }).map(function (item) { return Number(item.surahNumber); })).filter(function (n) { return n >= 1 && n <= 114; }));
    for (const surahNumber of surahsToFetch) {
      try {
        const data = await api("/surah/" + surahNumber + "/quran-uthmani");
        result.forEach(function (item) {
          if (Number(item.surahNumber) !== surahNumber) return;
          const verse = (data.ayahs || []).find(function (ayah) {
            return Number(ayah.numberInSurah) === Number(item.ayahNumber);
          });
          if (verse) {
            item.globalAyahNumber = Number(verse.number);
            item.pageNumber = Number(verse.page);
            item.text = item.text || verse.text;
            item.surahName = item.surahName || (verse.surah && verse.surah.name);
          }
        });
      } catch (error) {
        console.warn("Could not enrich a saved verse before cloud sync:", error);
      }
    }
    return result;
  }

  async function pushBookmarksToCloud(items) {
    if (!supabaseClient || !activeUserId || !items || !items.length) return { error: null };
    const prepared = await prepareBookmarksForCloud(items);
    const rows = prepared.filter(function (item) {
      return Number(item.globalAyahNumber) >= 1 && Number(item.globalAyahNumber) <= 6236 &&
        Number(item.pageNumber) >= 1 && Number(item.pageNumber) <= 604;
    }).map(function (item) {
      return {
        user_id: activeUserId,
        surah_number: Number(item.surahNumber),
        ayah_number: Number(item.ayahNumber),
        global_ayah_number: Number(item.globalAyahNumber),
        page_number: Number(item.pageNumber),
        surah_name: String(item.surahName || "سورة"),
        ayah_text: String(item.text || ""),
        created_at: new Date(Number(item.savedAt) || Date.now()).toISOString()
      };
    });
    if (!rows.length) return { error: null };
    const result = await supabaseClient.from("islamik_bookmarks")
      .upsert(rows, { onConflict: "user_id,surah_number,ayah_number" });
    prepared.forEach(function (item) {
      if (result.error) updatePendingBookmark("upsert", item);
      else clearPendingBookmark(item);
    });
    return result;
  }

  async function deleteBookmarkFromCloud(item) {
    if (!supabaseClient || !activeUserId || !item) return;
    const { error } = await supabaseClient.from("islamik_bookmarks").delete()
      .eq("user_id", activeUserId)
      .eq("surah_number", Number(item.surahNumber))
      .eq("ayah_number", Number(item.ayahNumber));
    if (error) {
      updatePendingBookmark("delete", item);
      console.warn("Bookmark removal sync failed:", error.message);
    } else {
      clearPendingBookmark(item);
      logReadingEvent("bookmark_removed", {
        surah_number: Number(item.surahNumber), ayah_number: Number(item.ayahNumber),
        global_ayah_number: Number(item.globalAyahNumber) || null,
        page_number: Number(item.pageNumber) || null
      });
    }
  }

  function logReadingEvent(eventType, details) {
    if (!supabaseClient || !activeUserId) return;
    const row = Object.assign({
      user_id: activeUserId,
      client_event_id: makeEventId(),
      event_type: eventType,
      duration_seconds: 0
    }, details || {});
    Object.keys(row).forEach(function (key) { if (row[key] === undefined) delete row[key]; });
    supabaseClient.from("islamik_reading_history").insert(row).then(function (result) {
      if (result.error) console.warn("Reading history sync failed:", result.error.message);
    }).catch(function (error) { console.warn("Reading history sync failed:", error); });
  }

  function pushProgressToCloud(progress) {
    if (!supabaseClient || !activeUserId || !progress || !Number(progress.surah)) return;
    const row = {
      user_id: activeUserId,
      surah_number: Number(progress.surah),
      ayah_number: Math.max(1, Number(progress.ayah) || 1),
      global_ayah_number: Math.max(1, Number(progress.globalAyah) || 1),
      page_number: Math.min(604, Math.max(1, Number(progress.page) || 1)),
      last_reciter_id: playerState.reciter || "ar.alafasy",
      reading_mode: playerState.audio && !playerState.audio.paused ? "listening" : "reading",
      last_read_at: new Date(Number(progress.updatedAt) || Date.now()).toISOString()
    };
    supabaseClient.from("islamik_reading_progress")
      .upsert(row, { onConflict: "user_id" })
      .then(function (result) {
        if (result.error) console.warn("Reading progress sync failed:", result.error.message);
      }).catch(function (error) { console.warn("Reading progress sync failed:", error); });
  }

  function cloudProgressToLocal(row) {
    if (!row) return null;
    const surahNumber = Number(row.surah_number);
    const surah = state.surahs.find(function (item) { return Number(item.number) === surahNumber; });
    const globalAyah = Number(row.global_ayah_number) || 1;
    const page = Number(row.page_number) || 1;
    return {
      surah: surahNumber,
      ayah: Number(row.ayah_number) || 1,
      page: page,
      globalAyah: globalAyah,
      surahName: surah ? surah.name : "سورة " + surahNumber,
      updatedAt: Date.parse(row.last_read_at || row.updated_at || "") || Date.now(),
      percent: Math.min(100, Math.max(0, globalAyah / 6236 * 100))
    };
  }

  async function activateAccount(user) {
    if (!user || !user.id || !supabaseClient) return;
    const userId = user.id;
    if (activeUserId === userId) {
      activeUser = user;
      renderAuthArea();
      return;
    }

    if (activeUserId) {
      rawStore(userCacheKey(activeUserId, KEYS.bookmarks), state.bookmarks);
      rawStore(userCacheKey(activeUserId, KEYS.last), read(KEYS.last, {}));
    }

    const cacheOwner = localStorage.getItem(AUTH_KEYS.cacheUser);
    let guestBookmarks = [];
    let guestProgress = {};
    if (!cacheOwner) {
      guestBookmarks = state.bookmarks.slice();
      guestProgress = read(KEYS.last, {});
      rawStore(AUTH_KEYS.guestBookmarks, guestBookmarks);
      rawStore(AUTH_KEYS.guestProgress, guestProgress);
    } else {
      guestBookmarks = read(AUTH_KEYS.guestBookmarks, []);
      guestProgress = read(AUTH_KEYS.guestProgress, {});
    }

    const cachedBookmarksRaw = localStorage.getItem(userCacheKey(userId, KEYS.bookmarks));
    const cachedProgressRaw = localStorage.getItem(userCacheKey(userId, KEYS.last));
    const hasUserCache = cachedBookmarksRaw !== null || cachedProgressRaw !== null || cacheOwner === userId;
    let localBookmarks = hasUserCache
      ? (read(userCacheKey(userId, KEYS.bookmarks), state.bookmarks) || [])
      : (localStorage.getItem(AUTH_KEYS.guestImported) === "true" ? [] : guestBookmarks);
    let localProgress = hasUserCache
      ? read(userCacheKey(userId, KEYS.last), {})
      : (localStorage.getItem(AUTH_KEYS.guestImported) === "true" ? {} : guestProgress);

    activeUser = user;
    activeUserId = userId;
    localStorage.setItem(AUTH_KEYS.cacheUser, userId);
    setCacheState(localBookmarks, localProgress);
    renderAuthArea();

    try {
      if (!state.surahs.length) {
        const cachedIndex = read(KEYS.surahs, null);
        if (Array.isArray(cachedIndex) && cachedIndex.length) {
          state.surahs = cachedIndex;
        } else {
          try { state.surahs = await api("/surah"); }
          catch (indexError) { console.warn("Surah names unavailable during account sync:", indexError); }
        }
      }
      const [bookmarkResult, progressResult] = await Promise.all([
        supabaseClient.from("islamik_bookmarks").select(
          "surah_number,ayah_number,global_ayah_number,page_number,surah_name,ayah_text,created_at"
        ).eq("user_id", userId).order("created_at", { ascending: false }),
        supabaseClient.from("islamik_reading_progress").select(
          "surah_number,ayah_number,global_ayah_number,page_number,last_reciter_id,reading_mode,last_read_at,updated_at"
        ).eq("user_id", userId).maybeSingle()
      ]);

      if (bookmarkResult.error) throw bookmarkResult.error;
      if (progressResult.error) throw progressResult.error;

      let migrationError = null;
      const shouldImportGuest = localStorage.getItem(AUTH_KEYS.guestImported) !== "true";
      if (shouldImportGuest && localBookmarks.length) {
        const migrated = await pushBookmarksToCloud(localBookmarks);
        migrationError = migrated.error || null;
      }
      await flushPendingBookmarks();

      const latestBookmarks = await supabaseClient.from("islamik_bookmarks").select(
        "surah_number,ayah_number,global_ayah_number,page_number,surah_name,ayah_text,created_at"
      ).eq("user_id", userId).order("created_at", { ascending: false });
      if (!latestBookmarks.error) {
        state.bookmarks = (latestBookmarks.data || []).map(cloudBookmarkToLocal);
        const pendingNow = read(pendingBookmarkKey(userId), []);
        pendingNow.forEach(function (entry) {
          if (entry.action === "delete") {
            state.bookmarks = state.bookmarks.filter(function (item) { return item.id !== entry.id; });
          } else if (entry.action === "upsert" && entry.item) {
            const pendingItem = Object.assign({}, entry.item);
            const existing = state.bookmarks.findIndex(function (item) { return item.id === entry.id; });
            if (existing >= 0) state.bookmarks[existing] = pendingItem;
            else state.bookmarks.unshift(pendingItem);
          }
        });
        write(KEYS.bookmarks, state.bookmarks);
      }

      const remoteProgress = cloudProgressToLocal(progressResult.data);
      const localTime = Number(localProgress && localProgress.updatedAt) || 0;
      const remoteTime = Number(remoteProgress && remoteProgress.updatedAt) || 0;
      if (localProgress && Number(localProgress.surah) && localTime > remoteTime) {
        pushProgressToCloud(localProgress);
        write(KEYS.last, localProgress);
      } else if (remoteProgress) {
        write(KEYS.last, remoteProgress);
        state.selected = remoteProgress.surah;
        state.pendingAyah = remoteProgress.ayah;
        state.readerPage = remoteProgress.page;
      } else if (localProgress && Number(localProgress.surah)) {
        pushProgressToCloud(localProgress);
        write(KEYS.last, localProgress);
      }

      if (shouldImportGuest && !migrationError && !latestBookmarks.error) {
        localStorage.setItem(AUTH_KEYS.guestImported, "true");
      }
      rawStore(userCacheKey(userId, KEYS.bookmarks), state.bookmarks);
      rawStore(userCacheKey(userId, KEYS.last), read(KEYS.last, {}));
      refreshCurrentPageAfterSync();
    } catch (error) {
      console.warn("Islamik cloud sync could not be completed:", error && error.message ? error.message : error);
      toast("تم تسجيل الدخول، لكن تعذّرت المزامنة الآن. ستبقى بياناتك المحلية محفوظة.");
    }
    renderAuthArea();
  }

  function activateGuest() {
    if (cloudProgressTimer) {
      clearTimeout(cloudProgressTimer);
      cloudProgressTimer = 0;
    }
    const previousCacheOwner = localStorage.getItem(AUTH_KEYS.cacheUser);
    let guestBookmarks;
    let guestProgress;
    if (!previousCacheOwner) {
      guestBookmarks = localStorage.getItem(AUTH_KEYS.guestBookmarks) !== null
        ? read(AUTH_KEYS.guestBookmarks, [])
        : state.bookmarks;
      guestProgress = localStorage.getItem(AUTH_KEYS.guestProgress) !== null
        ? read(AUTH_KEYS.guestProgress, {})
        : read(KEYS.last, {});
      rawStore(AUTH_KEYS.guestBookmarks, guestBookmarks);
      rawStore(AUTH_KEYS.guestProgress, guestProgress);
    } else {
      guestBookmarks = read(AUTH_KEYS.guestBookmarks, []);
      guestProgress = read(AUTH_KEYS.guestProgress, {});
    }
    activeUser = null;
    activeUserId = null;
    localStorage.removeItem(AUTH_KEYS.cacheUser);
    setCacheState(guestBookmarks, guestProgress);
    renderAuthArea();
    refreshCurrentPageAfterSync();
  }

  async function initializeAuthentication() {
    const area = document.getElementById("islamikAuthArea");
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      renderAuthArea();
      activateGuest();
      return;
    }
    try {
      supabaseClient = window.supabase.createClient(
        "https://etuayfsoldimixslaqxx.supabase.co",
        "sb_publishable_lc0bw9PcyqHUnGufUeJ8EA_7Xyj2mRm"
      );
      if (area) area.innerHTML = '<span class="auth-loading">جارٍ التحقق من الحساب…</span>';

      const { data: sessionData, error } = await supabaseClient.auth.getSession();
      if (error) throw error;
      if (sessionData && sessionData.session && sessionData.session.user) {
        await activateAccount(sessionData.session.user);
      } else {
        activateGuest();
      }

      const { data: authListener } = supabaseClient.auth.onAuthStateChange(function (event, session) {
        if (!authReady) {
          pendingAuthSession = { event: event, session: session };
          return;
        }
        window.setTimeout(function () {
          if (event === "SIGNED_OUT" || !session) {
            activateGuest();
          } else if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
            activateAccount(session.user);
          }
        }, 0);
      });
      window.addEventListener("beforeunload", function () {
        if (authListener && authListener.subscription) authListener.subscription.unsubscribe();
      });
      authReady = true;
      if (pendingAuthSession) {
        const pending = pendingAuthSession;
        pendingAuthSession = null;
        if (pending.event === "SIGNED_OUT" || !pending.session) activateGuest();
        else if (pending.session.user) await activateAccount(pending.session.user);
      }
    } catch (error) {
      console.warn("Supabase Auth initialization failed:", error && error.message ? error.message : error);
      activateGuest();
    }
  }

  async function handleAuthAction(event) {
    const button = event.target.closest("[data-auth-action]");
    if (!button) return;
    const action = button.dataset.authAction;
    button.disabled = true;
    if (!supabaseClient) {
      toast("خدمة الحساب غير متاحة الآن.");
      button.disabled = false;
      return;
    }
    if (action === "google") {
      const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin + window.location.pathname }
      });
      if (error) {
        console.warn("Google sign-in error:", error.message);
        toast(/provider is not enabled|unsupported provider/i.test(error.message)
          ? "يلزم تفعيل Google من إعدادات Supabase أولاً."
          : "تعذّر بدء تسجيل الدخول: " + error.message);
        button.disabled = false;
      }
    } else if (action === "signout") {
      const { error } = await supabaseClient.auth.signOut();
      if (error) {
        toast("تعذّر تسجيل الخروج: " + error.message);
        button.disabled = false;
      } else {
        activateGuest();
        toast("تم تسجيل الخروج. بيانات حسابك بقيت محفوظة في السحابة.");
      }
    }
  }
  const otherPages = {
    listen: ["التلاوات", "أنصت بقلبك", "استمع إلى القرآن بالقارئ الذي تفضله، وتابع الآيات مع تمييز موضع التلاوة.", "♫", "افتح المصحف واختر زر التشغيل بجوار أي آية. سيبقى المشغّل متاحاً أثناء التنقل، ويمكنك اختيار القارئ والتكرار والسرعة وتفعيل متابعة الآيات تلقائياً."],
    tafsir: ["التفسير والمعاني", "تدبّر وفهم", "قسم لعرض معاني الآيات والتفاسير المعتمدة بطريقة منظمة وسهلة القراءة.", "۝", "ستضاف مصادر تفسير موثوقة مع توضيح اسم المصدر، دون خلط نص القرآن بنص التفسير."],
    settings: ["الإعدادات", "تجربتك كما تحب", "تحكم في مظهر القراءة وحجم الخط وطريقة العرض والتفضيلات العامة.", "⚙", "تغيير حجم خط الآيات متاح الآن من أدوات القارئ."]
  };

  function toast(message) {
    const host = view.querySelector(".quran-page") || view;
    let node = host.querySelector(".reader-toast");
    if (!node) {
      node = document.createElement("div");
      node.className = "reader-toast";
      node.setAttribute("role", "status");
      host.appendChild(node);
    }
    node.textContent = message;
    node.classList.add("is-visible");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { node.classList.remove("is-visible"); }, 2300);
  }
  async function api(path) {
    const response = await fetch(API + path, { headers: { Accept: "application/json" }, cache: "default" });
    if (!response.ok) throw new Error("خطأ في الاتصال بمصدر القرآن (" + response.status + ").");
    const result = await response.json();
    if (result.code !== 200 || !result.data) throw new Error("لم تصل بيانات قرآنية صالحة من المصدر.");
    return result.data;
  }
  function closeDrawer() {
    body.classList.remove("drawer-open");
    if (menu) menu.setAttribute("aria-expanded", "false");
  }
  function openDrawer() {
    if (mobile.matches) {
      body.classList.add("drawer-open");
      menu.setAttribute("aria-expanded", "true");
    } else {
      body.classList.toggle("sidebar-hidden");
      menu.setAttribute("aria-expanded", String(!body.classList.contains("sidebar-hidden")));
    }
  }
  function activeLinks(page) {
    document.querySelectorAll("[data-page]").forEach(function (el) {
      const active = el.dataset.page === page;
      el.classList.toggle("is-active", active);
      if (el.matches(".bottom-link, .side-link")) {
        if (active) el.setAttribute("aria-current", "page");
        else el.removeAttribute("aria-current");
      }
    });
  }


  function ensurePlayerDock() {
    if (document.getElementById("audioPlayerDock")) {
      playerState.dock = document.getElementById("audioPlayerDock");
      return;
    }
    const dock = document.createElement("section");
    dock.className = "audio-player-dock";
    dock.id = "audioPlayerDock";
    dock.hidden = true;
    dock.setAttribute("aria-label", "مشغّل تلاوة القرآن");
    dock.innerHTML =
      '<div class="audio-player-main">' +
        '<div class="player-track">' +
          '<div class="player-cover" aria-hidden="true"><span>♫</span></div>' +
          '<div class="player-track-copy"><strong id="playerTrackTitle">جاهز للتلاوة</strong><span id="playerTrackMeta">اختر آية للبدء</span></div>' +
        '</div>' +
        '<div class="player-options">' +
          '<label><span>القارئ</span><select id="playerReciter" aria-label="اختيار القارئ"></select></label>' +
          '<label><span id="playerRepeatLabel">تكرار الآية</span><select id="playerRepeat" aria-label="عدد مرات تكرار الآية">' +
            '<option value="1">مرة واحدة</option><option value="2">مرتان</option><option value="3">3 مرات</option><option value="5">5 مرات</option><option value="0">مستمر</option>' +
          '</select></label>' +
          '<label class="player-speed"><span>السرعة</span><select id="playerSpeed" aria-label="سرعة التلاوة">' +
            '<option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option>' +
          '</select></label>' +
        '</div>' +
        '<div class="player-controls">' +
          '<button type="button" class="player-control-button" data-player="previous" aria-label="الآية السابقة" title="الآية السابقة">⏮</button>' +
          '<button type="button" class="player-play-button" data-player="toggle" aria-label="تشغيل" title="تشغيل أو إيقاف">▶</button>' +
          '<button type="button" class="player-control-button" data-player="next" aria-label="الآية التالية" title="الآية التالية">⏭</button>' +
        '</div>' +
      '</div>' +
      '<div class="player-progress-row">' +
        '<span id="playerCurrentTime">٠:٠٠</span>' +
        '<input id="playerSeek" type="range" min="0" max="1000" value="0" step="1" aria-label="موضع التلاوة">' +
        '<span id="playerDuration">٠:٠٠</span>' +
        '<button type="button" class="player-follow-toggle" data-player="follow" aria-pressed="' + playerState.follow + '" title="متابعة الآية أثناء التلاوة"><span aria-hidden="true">↟</span><span>متابعة الآيات</span></button>' +
        '<button type="button" class="player-close-button" data-player="close" aria-label="إخفاء المشغّل" title="إخفاء المشغّل">×</button>' +
      '</div>' +
      '<p class="player-status" id="playerStatus" aria-live="polite"></p>';
    document.body.appendChild(dock);
    playerState.dock = dock;

    const reciterSelect = dock.querySelector("#playerReciter");
    reciterSelect.innerHTML = RECITERS.map(function (reciter) {
      return '<option value="' + reciter.id + '">' + esc(reciter.name) + '</option>';
    }).join("");
    playerState.reciter = RECITERS.some(function (r) { return r.id === playerState.reciter; }) ? playerState.reciter : RECITERS[0].id;
    reciterSelect.value = playerState.reciter;
    dock.querySelector("#playerRepeat").value = String(playerState.repeat);
    dock.querySelector("#playerSpeed").value = String(playerState.speed);

    reciterSelect.addEventListener("change", function () {
      const previousReciter = RECITERS.find(function (item) { return item.id === playerState.reciter; }) || RECITERS[0];
      const nextReciter = RECITERS.find(function (item) { return item.id === reciterSelect.value; }) || RECITERS[0];
      const switchingPlaybackMode = previousReciter.mode === "surah" || nextReciter.mode === "surah";
      playerState.reciter = nextReciter.id;
      write("islamik:reciter:v1", playerState.reciter);
      if (playerState.currentIndex >= 0) {
        const wasPlaying = !playerState.audio.paused;
        const position = Number(playerState.audio.currentTime) || 0;
        startPlayerAyah(
          playerState.currentIndex,
          wasPlaying,
          !switchingPlaybackMode,
          switchingPlaybackMode ? undefined : position,
          playerState.currentSurah
        );
      }
    });
    dock.querySelector("#playerRepeat").addEventListener("change", function (event) {
      playerState.repeat = Number(event.target.value);
      playerState.repeatRuns = 0;
      write("islamik:repeat:v1", playerState.repeat);
      updatePlayerStatus();
    });
    dock.querySelector("#playerSpeed").addEventListener("change", function (event) {
      playerState.speed = Number(event.target.value) || 1;
      playerState.audio.playbackRate = playerState.speed;
      write("islamik:speed:v1", playerState.speed);
    });
    const seek = dock.querySelector("#playerSeek");
    seek.addEventListener("input", function () {
      playerState.seeking = true;
      const duration = playerState.audio.duration;
      if (Number.isFinite(duration) && duration > 0) {
        playerState.audio.currentTime = duration * Number(seek.value) / 1000;
      }
      updatePlayerTimes();
    });
    seek.addEventListener("change", function () { playerState.seeking = false; });
    dock.addEventListener("click", function (event) {
      const button = event.target.closest("[data-player]");
      if (!button) return;
      const action = button.dataset.player;
      if (action === "toggle") togglePlayer();
      else if (action === "previous") movePlayer(-1);
      else if (action === "next") movePlayer(1);
      else if (action === "close") hidePlayer();
      else if (action === "follow") toggleAutoFollow();
    });

    const audio = playerState.audio;
    audio.addEventListener("play", function () {
      updatePlayerButton();
      refreshPlayingHighlight();
      setPlayerVisible(true);
      if (playerState.follow) scrollToPlayingAyah();
    });
    audio.addEventListener("pause", function () { updatePlayerButton(); refreshPlayingHighlight(); });
    audio.addEventListener("timeupdate", updatePlayerTimes);
    audio.addEventListener("loadedmetadata", updatePlayerTimes);
    audio.addEventListener("durationchange", updatePlayerTimes);
    audio.addEventListener("waiting", function () { setPlayerStatus("جارٍ تحميل الصوت..."); });
    audio.addEventListener("canplay", function () { updatePlayerStatus(); });
    audio.addEventListener("ended", handleAudioEnded);
    audio.addEventListener("error", function () {
      setPlayerStatus("تعذّر تحميل هذه التلاوة. جرّب قارئاً آخر أو تحقق من الاتصال.");
      updatePlayerButton();
    });
    audio.playbackRate = playerState.speed;
  }

  function setPlayerVisible(visible) {
    ensurePlayerDock();
    playerState.dock.hidden = !visible;
    document.body.classList.toggle("player-visible", Boolean(visible));
  }
  function setPlayerStatus(message) {
    const el = playerState.dock && playerState.dock.querySelector("#playerStatus");
    if (el) el.textContent = message || "";
  }
  function updatePlayerStatus() {
    const reciter = RECITERS.find(function (item) { return item.id === playerState.reciter; }) || RECITERS[0];
    if (reciter.mode === "surah") {
      const repeatText = playerState.repeat === 0 ? "تكرار السورة باستمرار" :
        playerState.repeat > 1 ? "تكرار السورة " + ar(playerState.repeat) + " مرات" :
        "الانتقال تلقائياً إلى السورة التالية";
      setPlayerStatus("ورش عن نافع · " + repeatText + " · دون تمييز آيات");
      return;
    }
    const text = playerState.repeat === 0 ? "تكرار الآية باستمرار" :
      playerState.repeat > 1 ? "تكرار الآية " + ar(playerState.repeat) + " مرات" : "الانتقال تلقائياً إلى الآية التالية";
    setPlayerStatus(text);
  }
  function updatePlayerButton() {
    if (!playerState.dock) return;
    const button = playerState.dock.querySelector('[data-player="toggle"]');
    const playing = !playerState.audio.paused;
    button.textContent = playing ? "Ⅱ" : "▶";
    button.setAttribute("aria-label", playing ? "إيقاف مؤقت" : "تشغيل");
    button.title = playing ? "إيقاف مؤقت" : "تشغيل";
    playerState.dock.classList.toggle("is-playing", playing);
  }
  function timeLabel(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return ar(mins) + ":" + String(secs).padStart(2, "0").replace(/[0-9]/g, function (digit) { return "٠١٢٣٤٥٦٧٨٩"[Number(digit)]; });
  }
  function updatePlayerTimes() {
    if (!playerState.dock) return;
    const audio = playerState.audio;
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    const current = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    playerState.dock.querySelector("#playerCurrentTime").textContent = timeLabel(current);
    playerState.dock.querySelector("#playerDuration").textContent = timeLabel(duration);
    const seek = playerState.dock.querySelector("#playerSeek");
    if (!playerState.seeking) seek.value = duration > 0 ? String(Math.round(current / duration * 1000)) : "0";
  }
  function scrollToPlayingAyah(force) {
    const activeReciter = RECITERS.find(function (item) { return item.id === playerState.reciter; }) || RECITERS[0];
    if (activeReciter.mode === "surah") return;
    if (!playerState.follow && !force) return;
    if (playerState.currentIndex < 0) return;
    const data = state.cache.get(playerState.currentSurah);
    const ayah = data && data.ayahs[playerState.currentIndex];
    if (!ayah) return;

    const pageNumber = Number(ayah.page);
    if (pageNumber >= 1 && pageNumber <= 604 && pageNumber !== state.readerPage) {
      loadMushafPage(pageNumber, {
        direction: pageNumber > state.readerPage ? "next" : "previous",
        focusSurah: playerState.currentSurah,
        focusAyah: Number(ayah.numberInSurah)
      });
      return;
    }

    const el = document.getElementById("ayah-" + playerState.currentSurah + "-" + Number(ayah.numberInSurah));
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const topbar = document.querySelector(".topbar");
    const dock = playerState.dock && !playerState.dock.hidden ? playerState.dock : null;
    const bottomNav = document.querySelector(".bottom-nav");
    const safeTop = Math.max(94, topbar ? topbar.getBoundingClientRect().bottom + 18 : 100);
    const dockTop = dock ? dock.getBoundingClientRect().top : (bottomNav ? bottomNav.getBoundingClientRect().top : window.innerHeight - 90);
    const safeBottom = Math.max(safeTop + 80, dockTop - 20);
    const bandTop = safeTop + 20;
    const bandBottom = safeBottom - 20;
    const isWithinReadingBand = rect.top >= bandTop && rect.bottom <= bandBottom;

    if (isWithinReadingBand) return;
    const available = Math.max(80, safeBottom - safeTop);
    const targetOffset = safeTop + Math.max(12, (available - Math.min(rect.height, available)) * 0.34);
    const targetY = Math.max(0, window.scrollY + rect.top - targetOffset);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: targetY, behavior: reducedMotion ? "auto" : "smooth" });
  }

  function updateAutoFollowControl() {
    if (!playerState.dock) return;
    const button = playerState.dock.querySelector('[data-player="follow"]');
    if (!button) return;
    const reciter = RECITERS.find(function (item) { return item.id === playerState.reciter; }) || RECITERS[0];
    const fullSurahMode = reciter.mode === "surah";
    button.disabled = fullSurahMode;
    button.classList.toggle("is-unavailable", fullSurahMode);
    button.classList.toggle("is-enabled", !fullSurahMode && playerState.follow);
    button.setAttribute("aria-pressed", String(!fullSurahMode && playerState.follow));
    button.title = fullSurahMode ? "هذا القارئ يوفر تلاوة السورة كاملة دون توقيت للآيات" :
      (playerState.follow ? "إيقاف متابعة الآيات تلقائياً" : "تشغيل متابعة الآيات تلقائياً");
    const label = button.querySelector("span:last-child");
    if (label) label.textContent = fullSurahMode ? "السورة كاملة" : "متابعة الآيات";
  }
  function toggleAutoFollow() {
    playerState.follow = !playerState.follow;
    write("islamik:follow:v1", playerState.follow);
    updateAutoFollowControl();
    if (playerState.follow) {
      setPlayerStatus("تم تفعيل متابعة الآيات تلقائياً.");
      scrollToPlayingAyah(true);
    } else {
      setPlayerStatus("تم إيقاف متابعة الآيات. يمكنك تقليب الصفحات يدوياً.");
    }
  }
  function refreshPlayingHighlight() {
    view.querySelectorAll(".ayah-reading-text.is-current-reading").forEach(function (item) {
      item.classList.remove("is-current-reading");
      item.removeAttribute("aria-current");
    });
    const reciter = RECITERS.find(function (item) { return item.id === playerState.reciter; }) || RECITERS[0];
    if (reciter.mode === "surah") return;
    const data = state.cache.get(playerState.currentSurah);
    const ayah = data && data.ayahs[playerState.currentIndex];
    if (!ayah) return;
    const el = document.getElementById("ayah-" + playerState.currentSurah + "-" + Number(ayah.numberInSurah));
    const readingText = el && el.querySelector(".ayah-reading-text");
    if (readingText) {
      readingText.classList.add("is-current-reading");
      readingText.setAttribute("aria-current", "true");
    }
  }
  function updatePlayerTrack() {
    const data = state.cache.get(playerState.currentSurah);
    const ayah = data && data.ayahs[playerState.currentIndex];
    if (!playerState.dock || !ayah) return;
    const surah = state.surahs.find(function (item) { return Number(item.number) === playerState.currentSurah; });
    const surahName = surah ? surah.name.replace(/^سُورَةُ?\s*/, "") : "";
    const reciter = RECITERS.find(function (item) { return item.id === playerState.reciter; }) || RECITERS[0];
    playerState.dock.querySelector("#playerTrackTitle").textContent = "سورة " + surahName +
      (reciter.mode === "surah" ? " · السورة كاملة" : " · الآية " + ar(ayah.numberInSurah));
    playerState.dock.querySelector("#playerTrackMeta").textContent = reciter.mode === "surah" ?
      reciter.name + " · MP3Quran" : reciter.name;
    const repeatLabel = playerState.dock.querySelector("#playerRepeatLabel");
    if (repeatLabel) repeatLabel.textContent = reciter.mode === "surah" ? "تكرار السورة" : "تكرار الآية";
    const repeatSelect = playerState.dock.querySelector("#playerRepeat");
    if (repeatSelect) repeatSelect.setAttribute("aria-label", reciter.mode === "surah" ? "عدد مرات تكرار السورة" : "عدد مرات تكرار الآية");
    updatePlayerStatus();
    updatePlayerButton();
    updateAutoFollowControl();
  }
  function hidePlayer() {
    if (!playerState.dock) return;
    playerState.audio.pause();
    playerState.dock.hidden = true;
    document.body.classList.remove("player-visible");
  }
  function startPlayerAyah(index, autoplay, preservePosition, startAt, surahNumber) {
    ensurePlayerDock();
    const targetSurah = Number(surahNumber) || state.selected;
    const surahData = state.cache.get(targetSurah);
    if (!surahData || !surahData.ayahs[index]) {
      toast("افتح السورة وانتظر تحميل آياتها أولاً.");
      return;
    }
    const reciter = RECITERS.find(function (item) { return item.id === playerState.reciter; }) || RECITERS[0];
    const fullSurahMode = reciter.mode === "surah";
    if (fullSurahMode && index > 0) {
      toast("تلاوة العيون الكوشي متاحة للسورة كاملة، ويبدأ التشغيل من أولها.");
    }
    const selectedIndex = fullSurahMode ? 0 : index;
    const ayah = surahData.ayahs[selectedIndex];
    if (autoplay) logReadingEvent("started_recitation", {
      surah_number: targetSurah, ayah_number: Number(ayah.numberInSurah) || selectedIndex + 1,
      global_ayah_number: Number(ayah.number) || null, reciter_id: playerState.reciter
    });
    playerState.currentSurah = targetSurah;
    playerState.currentIndex = selectedIndex;
    playerState.repeatRuns = 0;
    state.selected = targetSurah;
    const select = document.getElementById("surahSelect");
    if (select) select.value = String(targetSurah);
    renderIndex();

    const audio = playerState.audio;
    const source = fullSurahMode
      ? reciter.audioBase + String(targetSurah).padStart(3, "0") + ".mp3"
      : "https://cdn.islamic.network/quran/audio/" + reciter.bitrate + "/" + reciter.id + "/" + Number(ayah.number) + ".mp3";
    audio.pause();
    audio.src = source;
    audio.playbackRate = playerState.speed;
    audio.load();
    updatePlayerTrack();
    updatePlayerTimes();
    setPlayerVisible(true);
    refreshPlayingHighlight();
    if (!fullSurahMode && playerState.follow) scrollToPlayingAyah();

    if (!fullSurahMode && preservePosition && Number.isFinite(startAt)) {
      audio.addEventListener("loadedmetadata", function restorePosition() {
        audio.removeEventListener("loadedmetadata", restorePosition);
        if (Number.isFinite(audio.duration)) audio.currentTime = Math.min(startAt, Math.max(0, audio.duration - 0.25));
        if (autoplay) audio.play().catch(function () { setPlayerStatus("اضغط تشغيل لبدء التلاوة."); });
      });
    } else if (autoplay) {
      audio.play().then(function () { updatePlayerButton(); }).catch(function () {
        setPlayerStatus("تعذّر بدء التلاوة. تحقق من الاتصال ثم حاول مجدداً.");
      });
    } else {
      updatePlayerButton();
      setPlayerStatus("جاهز للتشغيل");
    }
    saveReadingProgress(
      targetSurah,
      Number(ayah.numberInSurah),
      Number(ayah.page) || state.readerPage,
      Number(ayah.number),
      (surahData.surah && surahData.surah.name) || (state.surahs.find(function (item) { return Number(item.number) === targetSurah; }) || {}).name
    );
  }
  function togglePlayer() {
    ensurePlayerDock();
    const audio = playerState.audio;
    if (playerState.currentIndex < 0) {
      const data = state.cache.get(state.selected);
      if (data) startPlayerAyah(0, true);
      else toast("حمّل السورة أولاً ثم ابدأ التلاوة.");
      return;
    }
    if (audio.paused) {
      audio.play().then(updatePlayerButton).catch(function () { setPlayerStatus("تعذّر بدء الصوت. حاول مرة أخرى."); });
    } else audio.pause();
  }
  function movePlayer(direction) {
    const reciter = RECITERS.find(function (item) { return item.id === playerState.reciter; }) || RECITERS[0];
    if (reciter.mode === "surah") {
      const nextSurah = (Number(playerState.currentSurah) || Number(state.selected) || 1) + (direction > 0 ? 1 : -1);
      if (nextSurah < 1 || nextSurah > 114) {
        playerState.audio.pause();
        setPlayerStatus(direction > 0 ? "انتهت سورة الناس." : "هذه أول سورة في المصحف.");
        return;
      }
      loadSurah(nextSurah, { playerIndex: 0, autoplay: true });
      return;
    }

    const data = state.cache.get(playerState.currentSurah || state.selected);
    if (!data || playerState.currentIndex < 0) {
      const current = state.cache.get(state.selected);
      if (current) startPlayerAyah(direction < 0 ? current.ayahs.length - 1 : 0, true);
      else toast("افتح سورة أولاً.");
      return;
    }
    const target = playerState.currentIndex + direction;
    if (target >= 0 && target < data.ayahs.length) {
      startPlayerAyah(target, true, false, undefined, playerState.currentSurah);
      return;
    }
    const adjacentSurah = playerState.currentSurah + (direction > 0 ? 1 : -1);
    if (adjacentSurah < 1 || adjacentSurah > 114) {
      playerState.audio.pause();
      setPlayerStatus(direction > 0 ? "انتهت سورة الناس." : "هذه أول آية في سورة الفاتحة.");
      return;
    }
    const adjacent = state.surahs.find(function (item) { return Number(item.number) === adjacentSurah; });
    const adjacentIndex = direction > 0 ? 0 : Math.max(0, Number(adjacent && adjacent.numberOfAyahs) - 1);
    loadSurah(adjacentSurah, { playerIndex: adjacentIndex, autoplay: true });
  }
  function handleAudioEnded() {
    if (playerState.repeat === 0 || playerState.repeatRuns < playerState.repeat - 1) {
      playerState.repeatRuns += 1;
      playerState.audio.currentTime = 0;
      playerState.audio.play().catch(function () { setPlayerStatus("اضغط تشغيل لمتابعة التكرار."); });
      updatePlayerStatus();
      return;
    }
    playerState.repeatRuns = 0;
    movePlayer(1);
  }

  function renderQuranShell() {
    view.innerHTML =
      '<section class="quran-page" aria-label="قارئ القرآن الكريم">' +
        '<div class="quran-page-heading"><div><span class="section-kicker">المصحف الشريف</span><h1>القرآن الكريم</h1><p>اقرأ بتأنٍ، وتدبّر في آيات الله.</p></div>' +
          '<div class="reader-heading-actions"><button type="button" class="reader-start-surah" data-action="play-surah"><span aria-hidden="true">▶</span> تشغيل السورة</button><button type="button" class="reader-index-toggle" data-action="toggle-index" aria-expanded="false"><span aria-hidden="true">☷</span> فهرس السور</button></div></div>' +
        '<div class="quran-reader-layout"><div class="index-backdrop" data-action="close-index"></div>' +
          '<aside class="surah-index" aria-label="فهرس السور"><div class="index-header"><div><span class="section-kicker">١١٤ سورة</span><h2>فهرس السور</h2></div>' +
            '<button class="index-close" type="button" data-action="close-index" aria-label="إغلاق الفهرس">×</button></div>' +
            '<label class="surah-filter-wrap"><span aria-hidden="true">⌕</span><input id="surahFilter" type="search" placeholder="ابحث عن سورة أو رقمها" autocomplete="off"></label>' +
            '<div class="index-count" id="indexCount">جارٍ تحميل الفهرس...</div>' +
            '<div class="surah-list" id="surahList"><div class="reader-loading compact"><span class="loading-spinner"></span><span>تحميل السور...</span></div></div></aside>' +
          '<div class="reader-column"><div class="mushaf-modes" role="group" aria-label="طريقة قراءة المصحف">' +
            '<button type="button" data-action="mushaf-mode" data-mode="audio" class="' + (mushafMode === "audio" ? "is-active" : "") + '"><span>♫</span> قرآن صوت وصورة</button>' +
            '<button type="button" data-action="mushaf-mode" data-mode="text" class="' + (mushafMode === "text" ? "is-active" : "") + '"><span>۞</span> قرآن مكتوب فقط</button>' +
            '<button type="button" data-action="mushaf-mode" data-mode="hizb" class="' + (mushafMode === "hizb" ? "is-active" : "") + '"><span>٦٠</span> القرآن ٦٠ حزباً</button></div>' +
            '<div class="hizb-panel" id="hizbPanel"' + (mushafMode === "hizb" ? "" : " hidden") + '>' +
              '<div class="hizb-panel-head"><div><span class="section-kicker">بدون صوت</span><h2>فهرس الأحزاب الستين</h2></div>' +
              '<label class="hizb-ayah-jump"><span>الانتقال لآية</span><span class="hizb-ayah-row"><input id="hizbAyahInput" type="number" min="1" placeholder="رقم الآية"><button type="button" data-action="hizb-go-ayah">اذهب</button></span></label></div>' +
              '<div class="hizb-grid">' + Array.from({length:60},function(_,i){return '<button type="button" data-action="open-hizb" data-hizb="'+(i+1)+'"><b>'+ar(i+1)+'</b><small>حزب</small></button>';}).join("") + '</div>' +
              '<p class="hizb-note">اختر حزباً لفتحه من أوله، أو اختر السورة من القائمة أسفله ثم رقم الآية.</p></div>' +
            '<div class="reader-toolbar"><label class="surah-select-wrap"><span>انتقل إلى سورة</span><select id="surahSelect" aria-label="اختر سورة" disabled><option>تحميل السور...</option></select></label>' +
            '<div class="font-tools" aria-label="حجم خط الآيات"><button type="button" data-action="font-down" aria-label="تصغير الخط">A−</button><span>حجم الخط</span><button type="button" data-action="font-up" aria-label="تكبير الخط">A+</button></div></div>' +
            '<div id="readerContent" class="reader-content" aria-live="polite"><div class="reader-loading"><span class="loading-spinner"></span><strong>تهيئة المصحف</strong><span>نجهّز فهرس السور للقراءة.</span></div></div></div></div>' +
        '<p class="quran-source-note">النص العربي بالرسم العثماني · مصدر البيانات: <a href="https://alquran.cloud/api" target="_blank" rel="noopener noreferrer">AlQuran Cloud API</a></p>' +
      '</section>';
    setupMushafGestures();
  }

  function setupMushafGestures() {
    const reader = document.getElementById("readerContent");
    if (!reader) return;
    let startX = null;
    let startY = null;
    reader.addEventListener("touchstart", function (event) {
      const touch = event.touches && event.touches[0];
      if (!touch || (event.target.closest && event.target.closest("button,select,input"))) return;
      startX = touch.clientX;
      startY = touch.clientY;
    }, { passive: true });
    reader.addEventListener("touchend", function (event) {
      const touch = event.changedTouches && event.changedTouches[0];
      if (!touch || startX === null) return;
      const deltaX = touch.clientX - startX;
      const deltaY = touch.clientY - startY;
      startX = null;
      startY = null;
      if (Math.abs(deltaX) < 58 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return;
      navigateMushafPage(deltaX < 0 ? 1 : -1);
    }, { passive: true });
  }

  function navigateMushafPage(direction) {
    const nextPage = state.readerPage + Number(direction);
    if (nextPage < 1 || nextPage > 604) return;
    loadMushafPage(nextPage, { direction: direction > 0 ? "next" : "previous" });
  }

  function renderSelect() {
    const select = document.getElementById("surahSelect");
    if (!select) return;
    select.innerHTML = state.surahs.map(function (s) {
      return '<option value="' + Number(s.number) + '"' + (Number(s.number) === state.selected ? " selected" : "") + '>' +
        ar(s.number) + " · " + esc(s.name) + "</option>";
    }).join("");
    select.disabled = false;
  }
  function renderIndex() {
    const list = document.getElementById("surahList");
    const count = document.getElementById("indexCount");
    if (!list || !count) return;
    const filter = norm(document.getElementById("surahFilter") ? document.getElementById("surahFilter").value : "");
    const rows = state.surahs.filter(function (s) {
      return !filter || norm(s.number + " " + s.name + " " + s.englishName).includes(filter);
    });
    count.textContent = filter ? "نتائج البحث: " + ar(rows.length) : "عدد السور: " + ar(state.surahs.length);
    if (!rows.length) {
      list.innerHTML = '<div class="index-empty">لم نعثر على سورة بهذا الاسم.</div>';
      return;
    }
    list.innerHTML = rows.map(function (s) {
      return '<button type="button" class="surah-index-item' + (Number(s.number) === state.selected ? " is-selected" : "") +
        '" data-action="select-surah" data-surah="' + Number(s.number) + '">' +
        '<span class="surah-index-number">' + ar(s.number) + '</span><span class="surah-index-name"><strong>' +
        esc(s.name.replace(/^سُورَةُ?\s*/, "")) + '</strong><small>' + esc(s.englishName) +
        '</small></span><span class="surah-index-count">' + ar(s.numberOfAyahs) + '</span></button>';
    }).join("");
  }
  async function loadIndex() {
    const cached = read(KEYS.surahs, null);
    if (Array.isArray(cached) && cached.length === 114) {
      state.surahs = cached;
      renderIndex();
      renderSelect();
    }
    try {
      const data = await api("/surah");
      if (!Array.isArray(data) || data.length !== 114 || data.some(function (s) { return !s.number || !s.name || !s.numberOfAyahs; })) {
        throw new Error("فهرس السور غير مكتمل.");
      }
      state.surahs = data;
      write(KEYS.surahs, data);
      renderIndex();
      renderSelect();
    } catch (error) {
      if (state.surahs.length === 114) toast("تعذّر تحديث الفهرس؛ نعرض النسخة المحفوظة.");
      else {
        const list = document.getElementById("surahList");
        const count = document.getElementById("indexCount");
        if (list) list.innerHTML = '<div class="index-error">تعذّر تحميل فهرس السور.<button type="button" data-action="retry-index">إعادة المحاولة</button></div>';
        if (count) count.textContent = "لا يوجد اتصال بمصدر البيانات";
      }
    }
  }
  function loading(message) {
    const target = document.getElementById("readerContent");
    if (target) target.innerHTML = '<div class="reader-loading"><span class="loading-spinner"></span><strong>' + esc(message) + '</strong><span>يرجى الانتظار لحظات.</span></div>';
  }
  function readerError(message) {
    const target = document.getElementById("readerContent");
    if (target) target.innerHTML = '<div class="reader-error"><span aria-hidden="true">⌁</span><h2>لم نتمكن من تحميل السورة</h2><p>' +
      esc(message) + '</p><button type="button" class="reader-primary-button" data-action="retry-surah">إعادة المحاولة</button></div>';
  }
  function saveReadingProgress(surahNumber, ayahNumber, pageNumber, globalAyah, surahName) {
    const surah = state.surahs.find(function (item) { return Number(item.number) === Number(surahNumber); });
    const previousProgress = read(KEYS.last, {});
    const progress = {
      surah: Number(surahNumber) || 1,
      ayah: Math.max(1, Number(ayahNumber) || 1),
      page: Math.min(604, Math.max(1, Number(pageNumber) || state.readerPage || 1)),
      globalAyah: Math.max(0, Number(globalAyah) || 0),
      surahName: surahName || (surah && surah.name) || "سورة",
      updatedAt: Date.now()
    };
    progress.percent = progress.globalAyah > 0
      ? Math.min(100, Math.max(0, progress.globalAyah / 6236 * 100))
      : Math.min(100, progress.page / 604 * 100);
    write(KEYS.last, progress);
    if (activeUserId) {
      if (Number(previousProgress.page) !== progress.page || Number(previousProgress.surah) !== progress.surah) {
        logReadingEvent("read_progress", {
          surah_number: progress.surah, ayah_number: progress.ayah,
          global_ayah_number: progress.globalAyah || null, page_number: progress.page
        });
      }
      clearTimeout(cloudProgressTimer);
      const progressSnapshot = Object.assign({}, progress);
      cloudProgressTimer = window.setTimeout(function () { pushProgressToCloud(progressSnapshot); }, 1400);
    }
    return progress;
  }

  function getReadingProgress() {
    const saved = read(KEYS.last, {});
    if (!saved || !Number(saved.surah)) return null;
    return {
      surah: Math.min(114, Math.max(1, Number(saved.surah) || 1)),
      ayah: Math.max(1, Number(saved.ayah) || 1),
      page: Math.min(604, Math.max(1, Number(saved.page) || 1)),
      globalAyah: Math.max(0, Number(saved.globalAyah) || 0),
      surahName: String(saved.surahName || "سورة"),
      percent: Math.min(100, Math.max(0, Number(saved.percent) || (Number(saved.page) / 604 * 100)))
    };
  }

  function renderHomeProgressCard() {
    const card = view.querySelector(".continue-card");
    if (!card) return;
    const copy = card.querySelector(".continue-copy");
    const button = card.querySelector(".text-button");
    const progress = getReadingProgress();
    if (!copy || !button) return;
    if (!progress) {
      copy.innerHTML = '<span class="section-kicker">رحلتك مع القرآن</span><h2>ابدأ رحلتك مع القرآن</h2><p>احفظ موضعك تلقائياً أثناء القراءة، وعد إليه في أي وقت من هذا الجهاز.</p>';
      button.dataset.page = "quran";
      button.removeAttribute("data-action");
      button.innerHTML = 'ابدأ القراءة <span>←</span>';
      return;
    }
    const percent = progress.percent.toFixed(1).replace(/\.0$/, "");
    copy.innerHTML = '<span class="section-kicker">متابعة وردك اليومي</span><h2>أكمل من حيث وصلت</h2>' +
      '<p>آخر موضع محفوظ: ' + esc(progress.surahName) + ' · الآية ' + ar(progress.ayah) +
      ' · الصفحة ' + ar(progress.page) + ' من ٦٠٤</p>' +
      '<div class="reading-progress-track" role="progressbar" aria-label="تقدم القراءة في القرآن" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + percent + '">' +
      '<span style="width:' + percent + '%"></span></div>' +
      '<small class="reading-progress-caption">أنجزت تقريباً ' + ar(Math.round(progress.percent)) + '٪ من المصحف</small>';
    button.removeAttribute("data-page");
    button.dataset.action = "continue-reading";
    button.innerHTML = 'متابعة القراءة <span>←</span>';
  }

  function bookmarked(surah, ayah) {
    return state.bookmarks.some(function (item) { return item.id === surah + ":" + ayah; });
  }
  function renderReader(data, options) {
    options = options || {};
    const target = document.getElementById("readerContent");
    if (!target) return;
    const pageNumber = Number(data.number);
    const ayahs = data.ayahs || [];
    const first = ayahs[0] || {};
    const firstSurah = first.surah || state.surahs.find(function (item) { return Number(item.number) === Number(state.selected); }) || {};
    const currentAudioData = state.cache.get(playerState.currentSurah);
    const currentAudioAyah = currentAudioData && currentAudioData.ayahs[playerState.currentIndex];
    const activeOnPage = ayahs.find(function (ayah) {
      return Number(ayah.surah && ayah.surah.number) === playerState.currentSurah &&
        currentAudioAyah && Number(ayah.numberInSurah) === Number(currentAudioAyah.numberInSurah);
    });
    const focusSurah = Number(options.focusSurah) || (activeOnPage ? playerState.currentSurah : Number(first.surah && first.surah.number));
    const focusAyah = Number(options.focusAyah) || (activeOnPage && Number(activeOnPage.numberInSurah)) || 0;
    state.selected = focusSurah || Number(first.surah && first.surah.number) || 1;
    state.readerPage = pageNumber;
    const select = document.getElementById("surahSelect");
    if (select) select.value = String(state.selected);
    renderIndex();

    let flow = "";
    let currentSurah = 0;
    let paragraphOpen = false;
    ayahs.forEach(function (ayah) {
      const surah = ayah.surah || state.surahs.find(function (item) {
        return Number(item.number) === Number(ayah.surahNumber);
      }) || {};
      const surahNumber = Number(surah.number) || 1;
      const ayahNumber = Number(ayah.numberInSurah);
      const surahName = surah.name || "سورة";
      if (surahNumber !== currentSurah) {
        if (paragraphOpen) flow += "</p>";
        if (ayahNumber === 1) {
          flow += '<header class="mushaf-surah-heading"><span aria-hidden="true">۞</span><h2>' + esc(surahName) + '</h2><small>' +
            (surah.revelationType === "Meccan" ? "مكية" : "مدنية") + ' · ' + ar(surah.numberOfAyahs || 0) + ' آية</small></header>';
          if (surahNumber !== 1 && surahNumber !== 9) {
            flow += '<p class="mushaf-basmala">بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</p>';
          }
        }
        flow += '<p class="mushaf-flow">';
        paragraphOpen = true;
        currentSurah = surahNumber;
      }
      const saved = bookmarked(surahNumber, ayahNumber);
      const active = playerState.currentSurah === surahNumber && playerState.currentIndex === ayahNumber - 1;
      flow += '<span class="ayah-unit" id="ayah-' + surahNumber + '-' + ayahNumber + '">' +
        '<span class="ayah-reading-text' + (active ? ' is-current-reading' : '') + '" role="button" tabindex="0" data-action="play-ayah" data-surah="' +
        surahNumber + '" data-ayah-index="' + (ayahNumber - 1) + '" data-global-ayah="' + Number(ayah.number) + '" aria-label="تشغيل سورة ' + esc(surahName) + ' الآية ' + ar(ayahNumber) + '">' +
        esc(ayah.text) + '</span><span class="ayah-end" aria-hidden="true">' + ar(ayahNumber) + '</span>' +
        '<button type="button" class="ayah-bookmark-toggle' + (saved ? ' is-saved' : '') +
        '" data-action="bookmark-ayah" data-surah="' + surahNumber + '" data-ayah="' + ayahNumber +
        '" aria-pressed="' + saved + '" aria-label="' + (saved ? 'إزالة الآية من المحفوظات' : 'حفظ الآية') +
        '" title="' + (saved ? 'إزالة من الآيات المحفوظة' : 'حفظ الآية') + '">' + (saved ? '★' : '☆') + '</button></span> ';
    });
    if (paragraphOpen) flow += "</p>";

    const firstSurahName = firstSurah.name || "";
    const directionClass = options.direction === "previous" ? "mushaf-page-enter-previous" :
      (options.direction === "next" ? "mushaf-page-enter-next" : "");
    target.innerHTML = '<article class="reader-paper ' + directionClass + '" aria-label="صفحة المصحف ' + ar(pageNumber) + '">' +
      '<div class="reader-paper-topline"><span>مصحف المدينة المنورة · رواية حفص</span><span>' + esc(firstSurahName) + '</span></div>' +
      '<div class="mushaf-page-inner"><div class="mushaf-page-ornament" aria-hidden="true"><span>۞</span><i></i><span>۞</span></div>' +
      '<div class="mushaf-page-body" style="--mushaf-font-size:' + state.fontSize + 'px">' + flow + '</div>' +
      '<div class="mushaf-page-bottom-mark" aria-hidden="true"><span>۞</span></div></div>' +
      '<footer class="mushaf-page-controls"><button type="button" class="reader-page-button" data-action="previous-page"' +
      (pageNumber <= 1 ? " disabled" : "") + ' aria-label="الصفحة السابقة">‹ الصفحة السابقة</button>' +
      '<span>صفحة ' + ar(pageNumber) + ' من ٦٠٤</span><button type="button" class="reader-page-button" data-action="next-page"' +
      (pageNumber >= 604 ? " disabled" : "") + ' aria-label="الصفحة التالية">الصفحة التالية ›</button></footer>' +
      '</article><p class="mushaf-swipe-hint">اسحب من اليمين إلى اليسار للانتقال إلى الصفحة التالية</p>';

    const focusVerse = focusSurah && focusAyah ? { surah: focusSurah, ayah: focusAyah } : null;
    const progressVerse = focusVerse || (activeOnPage ? {
      surah: playerState.currentSurah, ayah: Number(activeOnPage.numberInSurah)
    } : {
      surah: Number(first.surah && first.surah.number) || state.selected,
      ayah: Number(first.numberInSurah) || 1
    });
    const progressAyah = ayahs.find(function (item) {
      return Number(item.surah && item.surah.number) === Number(progressVerse.surah) &&
        Number(item.numberInSurah) === Number(progressVerse.ayah);
    }) || first;
    if (!options.preserveProgress) {
      saveReadingProgress(
        progressVerse.surah,
        progressVerse.ayah,
        pageNumber,
        Number(progressAyah.number) || 0,
        (progressAyah.surah && progressAyah.surah.name) || firstSurahName
      );
    }
    refreshPlayingHighlight();

    if (focusVerse) {
      window.requestAnimationFrame(function () {
        const focused = document.getElementById("ayah-" + focusVerse.surah + "-" + focusVerse.ayah);
        if (focused) {
          focused.classList.add("is-focus-target");
          focused.scrollIntoView({ behavior: "smooth", block: "center" });
          window.setTimeout(function () { focused.classList.remove("is-focus-target"); }, 1500);
        }
      });
    } else if (playerState.follow && !playerState.audio.paused && playerState.currentIndex >= 0) {
      window.requestAnimationFrame(function () { scrollToPlayingAyah(true); });
    }
  }

  async function loadMushafPage(value, options) {
    options = options || {};
    const pageNumber = Math.min(604, Math.max(1, Number(value) || 1));
    if (state.requestedPage === pageNumber) return;
    const request = ++state.pageRequestId;
    state.requestedPage = pageNumber;
    const direction = options.direction || (pageNumber >= state.readerPage ? "next" : "previous");
    const cached = state.pageCache.get(pageNumber);
    if (cached) {
      state.requestedPage = 0;
      renderReader(cached, Object.assign({}, options, { direction: direction }));
      return;
    }
    loading("جارٍ تجهيز صفحة المصحف...");
    try {
      const data = await api("/page/" + pageNumber + "/quran-uthmani");
      if (request !== state.pageRequestId) return;
      if (!data || Number(data.number) !== pageNumber || !Array.isArray(data.ayahs) || !data.ayahs.length ||
          data.ayahs.some(function (ayah) {
            return typeof ayah.text !== "string" || !ayah.text.trim() ||
              !Number(ayah.number) || !Number(ayah.numberInSurah) ||
              !ayah.surah || !Number(ayah.surah.number);
          })) {
        throw new Error("لم نتمكن من التحقق من محتوى صفحة المصحف؛ لم نعرض بيانات غير مكتملة.");
      }
      state.pageCache.set(pageNumber, data);
      state.requestedPage = 0;
      renderReader(data, Object.assign({}, options, { direction: direction }));
    } catch (error) {
      if (request === state.pageRequestId) {
        state.requestedPage = 0;
        readerError(error.message || "تحقق من اتصال الإنترنت ثم أعد المحاولة.");
      }
    }
  }

  async function loadSurah(value, options) {
    options = options || {};
    const number = Math.min(114, Math.max(1, Number(value) || 1));
    if (!Number.isInteger(options.playerIndex) && playerState.currentIndex >= 0 && playerState.currentSurah !== number) {
      playerState.audio.pause();
      playerState.currentIndex = -1;
      playerState.currentSurah = 0;
      setPlayerVisible(false);
    }
    state.selected = number;
    logReadingEvent("opened_surah", { surah_number: number });
    state.requestId += 1;
    const request = state.requestId;
    const select = document.getElementById("surahSelect");
    if (select) select.value = String(number);
    renderIndex();

    try {
      let data = state.cache.get(number);
      if (!data) {
        loading("جارٍ جلب آيات السورة للتحقق من موضع الصفحة...");
        data = await api("/surah/" + number + "/quran-uthmani");
        if (request !== state.requestId) return;
        const expected = state.surahs.find(function (surah) { return Number(surah.number) === number; });
        if (!data || Number(data.number) !== number || !Array.isArray(data.ayahs) || !data.ayahs.length ||
            (expected && data.ayahs.length !== Number(expected.numberOfAyahs)) ||
            data.ayahs.some(function (ayah, index) {
              return Number(ayah.numberInSurah) !== index + 1 || typeof ayah.text !== "string" || !ayah.text.trim() ||
                !Number.isFinite(Number(ayah.page)) || Number(ayah.page) < 1 || Number(ayah.page) > 604;
            })) {
          throw new Error("تعذّر التحقق من اكتمال السورة وأرقام صفحاتها؛ لم نعرض بيانات غير مكتملة.");
        }
        state.cache.set(number, data);
      }
      if (request !== state.requestId) return;
      if (Number.isInteger(options.playerIndex)) {
        startPlayerAyah(options.playerIndex, Boolean(options.autoplay), false, undefined, number);
      } else {
        const requestedAyah = state.pendingAyah > 0 ? state.pendingAyah : 1;
        const targetAyah = data.ayahs[requestedAyah - 1] || data.ayahs[0];
        state.pendingAyah = 0;
        if (select) select.value = String(number);
        await loadMushafPage(Number(targetAyah.page), {
          direction: Number(targetAyah.page) >= state.readerPage ? "next" : "previous",
          focusSurah: number,
          focusAyah: requestedAyah
        });
      }
    } catch (error) {
      if (request === state.requestId) readerError(error.message || "تحقق من اتصال الإنترنت ثم أعد المحاولة.");
    }
  }
  async function renderQuranPage() {
    renderQuranShell();
    await loadIndex();
    if (state.surahs.length) {
      const saved = read(KEYS.last, {});
      if (!state.pendingAyah && Number(saved.surah)) {
        state.selected = Number(saved.surah);
        state.pendingAyah = Number(saved.ayah) || 1;
      }
      if (!state.surahs.some(function (surah) { return Number(surah.number) === state.selected; })) state.selected = 1;
      renderIndex();
      renderSelect();
      loadSurah(state.selected);
    } else readerError("تعذّر تحميل فهرس السور. تحقق من اتصال الإنترنت ثم أعد المحاولة.");
  }
  function renderBookmarks() {
    const items = state.bookmarks.slice().sort(function (a, b) {
      return Number(b.savedAt || 0) - Number(a.savedAt || 0);
    });
    const progress = getReadingProgress();
    const progressCard = progress
      ? '<article class="saved-reading-card"><div><span class="section-kicker">آخر موضع قراءة</span><h3>' + esc(progress.surahName) +
        '</h3><p>الآية ' + ar(progress.ayah) + ' · الصفحة ' + ar(progress.page) + ' من ٦٠٤</p></div>' +
        '<button type="button" class="reader-soft-button" data-action="continue-reading">متابعة القراءة</button></article>'
      : "";
    const list = items.length ? items.map(function (item) {
      return '<article class="saved-ayah-card"><div class="saved-ayah-meta"><span>' + esc(item.surahName) +
        '</span><span>الآية ' + ar(item.ayahNumber) + '</span></div><p>' + esc(item.text) +
        '</p><div class="saved-ayah-actions"><button type="button" class="reader-soft-button" data-action="open-bookmark" data-surah="' +
        Number(item.surahNumber) + '" data-ayah="' + Number(item.ayahNumber) + '">العودة إلى الآية</button>' +
        '<button type="button" class="reader-remove-button" data-action="remove-bookmark" data-id="' + esc(item.id) + '">إزالة</button></div></article>';
    }).join("") : '<div class="empty-bookmarks"><span>☆</span><h2>لا توجد آيات محفوظة بعد</h2><p>اضغط على نجمة الحفظ بجانب رقم الآية لتجدها هنا.</p><button class="reader-primary-button" type="button" data-page="quran">افتح المصحف</button></div>';
    view.innerHTML = '<section class="destination-page bookmarks-page"><div class="section-heading"><div><span class="section-kicker">مواضعك المختارة</span><h2>الآيات المحفوظة</h2></div><span class="bookmark-count">' +
      ar(items.length) + ' آية</span></div>' + progressCard + '<div class="saved-ayah-list">' + list + '</div></section>';
  }

  function renderDuaResults() {
    const target = document.getElementById("duasResults");
    const count = document.getElementById("duaCount");
    const search = document.getElementById("duaSearch");
    if (!target || !count) return;
    const query = norm(search ? search.value : "");
    const items = spiritualData.duas.filter(function (item) {
      const categoryMatch = selectedDuaCategories.includes(item.category);
      const searchMatch = !query || norm(item.text + " " + item.category + " " + item.source).includes(query);
      const selectedMatch = !showSelectedDuasOnly || selectedDuaIds.includes(item.id);
      return categoryMatch && searchMatch && selectedMatch;
    });
    count.textContent = "يعرض " + ar(Math.min(items.length, duaVisibleLimit)) + " من " + ar(items.length) + " دعاء";
    if (!items.length) {
      const emptyTitle = showSelectedDuasOnly ? "لم تختر أدعية بعد" : "لا توجد أدعية مطابقة";
      const emptyHint = showSelectedDuasOnly ? "اختر الأدعية التي تريدها من القائمة، ثم اعرض مختاراتك." : "غيّر التصنيفات المختارة أو جرّب كلمة بحث أخرى.";
      target.innerHTML = '<div class="spiritual-empty"><span>۞</span><h3>' + emptyTitle + '</h3><p>' + emptyHint + '</p></div>';
      return;
    }
    target.innerHTML = '<div class="dua-card-grid">' + items.slice(0, duaVisibleLimit).map(function (item, index) {
      return '<article class="dua-card"><div class="dua-card-top"><span class="dua-category-label">' + esc(item.category) +
        '</span><span class="dua-number">' + ar(index + 1) + '</span></div><p class="dua-text">' + esc(item.text) +
        '</p><div class="dua-card-bottom"><span class="dua-source">' + esc(item.source || "دعاء عام") +
        '</span><div class="dua-card-actions"><button type="button" class="dua-pick-button' + (selectedDuaIds.includes(item.id) ? " is-picked" : "") +
        '" data-action="dua-select-toggle" data-dua-id="' + esc(item.id) + '" aria-pressed="' + selectedDuaIds.includes(item.id) + '">' +
        (selectedDuaIds.includes(item.id) ? "✓ مختار" : "＋ اختيار") + '</button><button type="button" class="dua-copy-button" data-action="dua-copy" data-dua-id="' + esc(item.id) +
        '"><span aria-hidden="true">▢</span> نسخ</button></div></div></article>';
    }).join("") + '</div>' + (items.length > duaVisibleLimit
      ? '<button type="button" class="dua-more-button" data-action="dua-more">عرض المزيد من الأدعية (' + ar(items.length - duaVisibleLimit) + ' متبقٍ)</button>' : '');
  }

  function renderDuasPage() {
    const allSelected = selectedDuaCategories.length === duaCategories.length;
    const categoryButtons = duaCategories.map(function (category) {
      const selected = selectedDuaCategories.includes(category);
      const categoryCount = spiritualData.duas.filter(function (item) { return item.category === category; }).length;
      return '<button type="button" class="dua-filter-chip' + (selected ? ' is-selected' : '') +
        '" data-action="dua-toggle-category" data-category="' + esc(category) + '" aria-pressed="' + selected + '">' +
        '<span class="dua-chip-check">' + (selected ? '✓' : '+') + '</span><span>' + esc(category) +
        '</span><small>' + ar(categoryCount) + '</small></button>';
    }).join("");
    view.innerHTML = '<section class="destination-page spiritual-page duas-page">' +
      '<header class="spiritual-hero dua-hero"><div class="spiritual-hero-content"><span class="spiritual-eyebrow">زاد القلب والروح</span>' +
      '<h1>الأدعية</h1><p>مجموعة واسعة من الأدعية، اختر ما تحتاج إليه أو اجمعها كلها في مكان واحد.</p>' +
      '<div class="spiritual-stats"><span><strong>' + ar(spiritualData.duas.length) + '</strong> دعاء</span><i></i><span><strong>' +
      ar(duaCategories.length) + '</strong> تصنيف</span></div></div><span class="spiritual-hero-symbol" aria-hidden="true">۞</span></header>' +
      '<section class="spiritual-tools"><label class="spiritual-search"><span aria-hidden="true">⌕</span>' +
      '<input id="duaSearch" type="search" placeholder="ابحث في نصوص الأدعية أو التصنيفات..." autocomplete="off"></label>' +
      '<div class="dua-filter-heading"><div><span class="section-kicker">رتّب ما تريد قراءته</span><h2>اختر تصنيفات الأدعية</h2></div>' +
      '<div class="dua-toolbar-actions"><button type="button" id="showSelectedDuas" class="dua-show-selected' +
      (showSelectedDuasOnly ? ' is-active' : '') + '" data-action="duas-show-selected" aria-pressed="' + showSelectedDuasOnly +
      '" ' + (selectedDuaIds.length ? '' : 'disabled') + '>عرض مختاراتي <span id="duasSelectedCount">' + ar(selectedDuaIds.length) + '</span></button>' +
      '<button type="button" class="dua-select-all' + (allSelected && !showSelectedDuasOnly ? ' is-active' : '') +
      '" data-action="duas-select-all" aria-pressed="' + (allSelected && !showSelectedDuasOnly) + '">عرض جميع الأدعية</button></div></div>' +
      '<details class="dua-dropdown"><summary><span>اختياراتي والتصنيفات</span><small>' + ar(selectedDuaCategories.length) + ' تصنيف · ' + ar(selectedDuaIds.length) + ' دعاء مختار</small></summary>' +
      '<div class="dua-category-options">' + categoryButtons + '</div></details></section>' +
      (function(){var d=new Date();var idx=(d.getFullYear()*372+d.getMonth()*31+d.getDate()*7)%spiritualData.duas.length;var dua=spiritualData.duas[idx];return '<div class="asma-daily dua-daily"><small>دعاء اليوم · '+esc(dua.category)+'</small><p class="dua-daily-text">'+esc(dua.text)+'</p><button type="button" class="dua-copy-button" data-action="dua-copy" data-dua-id="'+esc(dua.id)+'">نسخ دعاء اليوم</button></div>';})() +
      '<div class="dua-results-heading"><div><span class="section-kicker">مكتبة الأدعية</span><h2>أدعية مختارة لك</h2></div>' +
      '<span id="duaCount" class="dua-results-count"></span></div><div id="duasResults" aria-live="polite"></div>' +
      '<p class="spiritual-footnote">تنبيه: الأدعية المصنّفة «دعاء عام» صيغ مباحة للدعاء وليست أحاديث منسوبة للنبي ﷺ. وقد ذُكر مصدر الآيات والأحاديث بجوار النصوص المنقولة.</p>' +
      '</section>';
    renderDuaResults();
  }

  const TAFSIR_EDITIONS = [
    ["ar.muyassar", "التفسير الميسر"], ["ar.jalalayn", "تفسير الجلالين"],
    ["ar.qurtubi", "تفسير القرطبي"], ["ar.baghawi", "تفسير البغوي"],
    ["ar.waseet", "التفسير الوسيط"], ["ar.miqbas", "تنوير المقباس"]
  ];
  let tafsirState = { surah: 1, ayah: 1, edition: read("islamik:tafsir:v1", "ar.muyassar") };

  async function renderTafsirPage() {
    view.innerHTML = '<section class="destination-page spiritual-page tafsir-page">' +
      '<header class="spiritual-hero asma-hero"><div class="spiritual-hero-content"><span class="spiritual-eyebrow">تدبّر وفهم</span>' +
      '<h1>التفسير والمعاني</h1><p>اختر السورة والآية والتفسير، واقرأ معاني كلام الله من تفاسير معتمدة.</p>' +
      '<div class="spiritual-stats"><span><strong>١١٤</strong> سورة</span><i></i><span><strong>٦</strong> تفاسير</span></div></div>' +
      '<span class="spiritual-hero-symbol" aria-hidden="true">۝</span></header>' +
      '<section class="tafsir-controls">' +
        '<label><span>السورة</span><select id="tafsirSurah"><option>تحميل السور...</option></select></label>' +
        '<label><span>الآية</span><input id="tafsirAyah" type="number" min="1" value="1"></label>' +
        '<label><span>التفسير</span><select id="tafsirEdition">' +
          TAFSIR_EDITIONS.map(function (e) { return '<option value="' + e[0] + '"' + (e[0] === tafsirState.edition ? " selected" : "") + '>' + e[1] + '</option>'; }).join("") +
        '</select></label>' +
        '<button type="button" class="tafsir-go" data-action="tafsir-go">اعرض التفسير</button>' +
      '</section>' +
      '<div id="tafsirResult" aria-live="polite"><div class="spiritual-empty"><span>۝</span><h3>اختر سورة وآية</h3><p>سيظهر نص الآية وتفسيرها هنا.</p></div></div>' +
      '</section>';
    try {
      if (!state.surahs.length) state.surahs = await api("/surah");
      const select = document.getElementById("tafsirSurah");
      if (select) {
        select.innerHTML = state.surahs.map(function (surah) {
          return '<option value="' + surah.number + '">' + ar(surah.number) + ' · ' + esc(surah.name) + ' (' + ar(surah.numberOfAyahs) + ' آية)</option>';
        }).join("");
        select.value = String(tafsirState.surah);
      }
      loadTafsir();
    } catch (e) {
      const box = document.getElementById("tafsirResult");
      if (box) box.innerHTML = '<div class="spiritual-empty"><span>۝</span><h3>تعذّر التحميل</h3><p>تحقق من الاتصال ثم أعد المحاولة.</p></div>';
    }
  }

  async function loadTafsir() {
    const box = document.getElementById("tafsirResult");
    if (!box) return;
    const surahSelect = document.getElementById("tafsirSurah");
    const ayahInput = document.getElementById("tafsirAyah");
    const editionSelect = document.getElementById("tafsirEdition");
    if (surahSelect) tafsirState.surah = Number(surahSelect.value) || 1;
    if (ayahInput) tafsirState.ayah = Math.max(1, Number(ayahInput.value) || 1);
    if (editionSelect) { tafsirState.edition = editionSelect.value; write("islamik:tafsir:v1", tafsirState.edition); }
    const surahInfo = state.surahs.find(function (x) { return x.number === tafsirState.surah; });
    if (surahInfo && tafsirState.ayah > surahInfo.numberOfAyahs) {
      tafsirState.ayah = surahInfo.numberOfAyahs;
      if (ayahInput) ayahInput.value = String(tafsirState.ayah);
    }
    box.innerHTML = '<div class="spiritual-empty"><span>۝</span><h3>جارٍ جلب التفسير...</h3></div>';
    try {
      const ref = tafsirState.surah + ":" + tafsirState.ayah;
      const results = await Promise.all([api("/ayah/" + ref + "/quran-uthmani"), api("/ayah/" + ref + "/" + tafsirState.edition)]);
      const ayahText = results[0], tafsir = results[1];
      const editionName = (TAFSIR_EDITIONS.find(function (e) { return e[0] === tafsirState.edition; }) || [])[1] || "التفسير";
      box.innerHTML = '<article class="tafsir-card">' +
        '<div class="tafsir-card-head"><span>' + esc(ayahText.surah.name) + ' · الآية ' + ar(tafsirState.ayah) + '</span><span class="tafsir-edition-name">' + esc(editionName) + '</span></div>' +
        '<p class="tafsir-ayah-text">' + esc(ayahText.text) + ' <span class="tafsir-ayah-num">﴿' + ar(tafsirState.ayah) + '﴾</span></p>' +
        '<div class="tafsir-divider"><span>۞</span></div>' +
        '<p class="tafsir-text">' + esc(tafsir.text) + '</p>' +
        '<div class="tafsir-nav"><button type="button" data-action="tafsir-prev">← الآية السابقة</button>' +
        '<button type="button" data-action="tafsir-copy">نسخ التفسير</button>' +
        '<button type="button" data-action="tafsir-next">الآية التالية →</button></div></article>';
      box.dataset.tafsirText = tafsir.text;
    } catch (e) {
      box.innerHTML = '<div class="spiritual-empty"><span>۝</span><h3>تعذّر جلب التفسير</h3><p>تحقق من الاتصال ورقم الآية ثم أعد المحاولة.</p></div>';
    }
  }

  function renderAsmaResults() {
    const target = document.getElementById("asmaResults");
    const count = document.getElementById("asmaCount");
    const search = document.getElementById("asmaSearch");
    if (!target || !count) return;
    const query = norm(search ? search.value : "");
    const items = spiritualData.names.filter(function (item) {
      return !query || norm(item.name + " " + item.meaning).includes(query);
    });
    count.textContent = "يعرض " + ar(items.length) + " اسمًا";
    if (!items.length) {
      target.innerHTML = '<div class="spiritual-empty"><span>۞</span><h3>لم نعثر على اسم مطابق</h3><p>جرّب البحث بكلمة أخرى.</p></div>';
      return;
    }
    target.innerHTML = '<div class="asma-grid">' + items.map(function (item) {
      const originalIndex = spiritualData.names.indexOf(item);
      return '<article class="asma-card"><span class="asma-number">' + ar(originalIndex + 1) +
        '</span><h2>' + esc(item.name) + '</h2><p>' + esc(item.meaning) +
        '</p><button type="button" data-action="asma-copy" data-name-index="' + originalIndex +
        '" aria-label="نسخ اسم ' + esc(item.name) + '">نسخ الاسم</button></article>';
    }).join("") + '</div>';
  }

  function renderAsmaPage() {
    view.innerHTML = '<section class="destination-page spiritual-page asma-page">' +
      '<header class="spiritual-hero asma-hero"><div class="spiritual-hero-content"><span class="spiritual-eyebrow">ولله الأسماء الحسنى فادعوه بها</span>' +
      '<h1>أسماء الله الحسنى</h1><p>تعرّف إلى الأسماء ومعانيها، وتأمّل ما تدل عليه من كمال الله وجلاله ورحمته.</p>' +
      '<div class="spiritual-stats"><span><strong>' + ar(spiritualData.names.length) + '</strong> اسمًا</span><i></i><span>معاني مختصرة</span></div>' +
      '</div><span class="spiritual-hero-symbol" aria-hidden="true">ﷲ</span></header>' +
      '<section class="spiritual-tools asma-tools"><label class="spiritual-search"><span aria-hidden="true">⌕</span>' +
      '<input id="asmaSearch" type="search" placeholder="ابحث عن اسم أو معنى..." autocomplete="off"></label>' +
      '<div class="dua-results-heading"><div><span class="section-kicker">تأمّل وتعرّف</span><h2>الأسماء ومعانيها</h2></div>' +
      '<span id="asmaCount" class="dua-results-count"></span></div></section>' +
      (function(){var d=new Date();var idx=(d.getFullYear()*372+d.getMonth()*31+d.getDate())%spiritualData.names.length;var n=spiritualData.names[idx];return '<div class="asma-daily"><small>اسم اليوم · '+ar(idx+1)+'</small><h2>'+esc(n.name)+'</h2><p>'+esc(n.meaning)+'</p></div>';})() +
      '<div id="asmaResults" aria-live="polite"></div>' +
      '<p class="spiritual-footnote">هذه قائمة مشهورة متداولة للتعلّم والتدبّر، وليست حصرًا لجميع أسماء الله؛ فقد اختلف أهل العلم في تعيين القائمة التي تُسرد فيها الأسماء التسعة والتسعون.</p>' +
      '</section>';
    renderAsmaResults();
  }

  function copySpiritualText(text, successMessage) {
    const fallback = function () {
      const field = document.createElement("textarea");
      field.value = text;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      let copied = false;
      try { copied = document.execCommand("copy"); } catch (_) {}
      field.remove();
      toast(copied ? successMessage : "تعذّر النسخ؛ حدّد النص وانسخه يدويًا.");
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast(successMessage);
      }).catch(fallback);
    } else fallback();
  }

  function toggleBookmark(surahNumber, ayahNumber) {
    const surahData = state.cache.get(surahNumber);
    const pageData = state.pageCache.get(state.readerPage);
    const ayah = (surahData && surahData.ayahs.find(function (item) { return Number(item.numberInSurah) === ayahNumber; })) ||
      (pageData && pageData.ayahs.find(function (item) {
        return Number(item.surah && item.surah.number) === surahNumber && Number(item.numberInSurah) === ayahNumber;
      }));
    const surah = state.surahs.find(function (item) { return Number(item.number) === surahNumber; }) ||
      (ayah && ayah.surah);
    if (!ayah || !surah) return;
    const id = surahNumber + ":" + ayahNumber;
    if (bookmarked(surahNumber, ayahNumber)) {
      const removedItem = state.bookmarks.find(function (item) { return item.id === id; });
      state.bookmarks = state.bookmarks.filter(function (item) { return item.id !== id; });
      if (removedItem) deleteBookmarkFromCloud(removedItem);
      toast("أزيلت الآية من العلامات المحفوظة.");
    } else {
      state.bookmarks.unshift({
        id: id, surahNumber: surahNumber, surahName: surah.name,
        ayahNumber: ayahNumber, text: ayah.text, savedAt: Date.now(),
        globalAyahNumber: Number(ayah.number) || 1, pageNumber: Number(ayah.page) || state.readerPage || 1
      });
      const savedItem = state.bookmarks[0];
      if (savedItem) {
        pushBookmarksToCloud([savedItem]).then(function (result) {
          if (result && result.error) toast("حُفظت الآية على الجهاز، وتعذّرت مزامنتها الآن.");
        });
        logReadingEvent("bookmark_added", {
          surah_number: surahNumber, ayah_number: ayahNumber,
          global_ayah_number: Number(ayah.number) || null,
          page_number: Number(ayah.page) || state.readerPage
        });
      }
      toast("حُفظت الآية في علاماتك.");
    }
    write(KEYS.bookmarks, state.bookmarks);
    const currentPage = state.pageCache.get(state.readerPage);
    if (currentPage) renderReader(currentPage, { preserveProgress: true });
  }
  function setPage(page, updateLocation) {
    const valid = ["home", "quran", "bookmarks", "duas", "asma", "listen", "tafsir", "settings"];
    const selected = valid.includes(page) ? page : "home";
    if (selected === "home") {
      view.innerHTML = homeMarkup;
      renderHomeProgressCard();
    }
    else if (selected === "quran") renderQuranPage();
    else if (selected === "bookmarks") renderBookmarks();
    else if (selected === "duas") renderDuasPage();
    else if (selected === "asma") renderAsmaPage();
    else if (selected === "tafsir") renderTafsirPage();
    else {
      const item = otherPages[selected] || otherPages.listen;
      view.innerHTML = '<section class="destination-page"><div class="destination-hero"><span class="destination-eyebrow">' +
        esc(item[1]) + '</span><div class="destination-mark" aria-hidden="true">' + esc(item[3]) +
        '</div><h1>' + esc(item[0]) + '</h1><p>' + esc(item[2]) +
        '</p><div class="destination-note">' + esc(item[4]) + '</div></div></section>';
    }
    activeLinks(selected);
    closeDrawer();
    const titles = { home: "Islamik | القرآن الكريم", quran: "القرآن الكريم | Islamik", bookmarks: "علاماتي المحفوظة | Islamik",
      listen: "التلاوات | Islamik", tafsir: "التفسير والمعاني | Islamik", settings: "الإعدادات | Islamik",
      duas: "الأدعية | Islamik", asma: "أسماء الله الحسنى | Islamik" };
    document.title = titles[selected];
    if (updateLocation !== false && location.hash !== "#" + selected) history.replaceState(null, "", "#" + selected);
    view.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  document.addEventListener("click", function (event) {
    const page = event.target.closest("[data-page]");
    if (page) { event.preventDefault(); setPage(page.dataset.page, true); return; }
    const control = event.target.closest("[data-action]");
    if (!control) return;
    const action = control.dataset.action;
    if (action === "continue-reading") {
      const progress = getReadingProgress();
      state.selected = progress ? progress.surah : 1;
      state.pendingAyah = progress ? progress.ayah : 1;
      setPage("quran", true);
    } else if (action === "play-ayah") {
      const surahNumber = Number(control.dataset.surah) || state.selected;
      const ayahIndex = Number(control.dataset.ayahIndex);
      if (state.cache.has(surahNumber)) startPlayerAyah(ayahIndex, true, false, undefined, surahNumber);
      else loadSurah(surahNumber, { playerIndex: ayahIndex, autoplay: true });
    } else if (action === "play-surah") {
      if (state.cache.has(state.selected)) startPlayerAyah(0, true, false, undefined, state.selected);
      else loadSurah(state.selected, { playerIndex: 0, autoplay: true });
    } else if (action === "toggle-index") {
      const root = view.querySelector(".quran-page");
      const open = !root.classList.contains("index-open");
      root.classList.toggle("index-open", open);
      control.setAttribute("aria-expanded", String(open));
      if (open) document.getElementById("surahFilter").focus();
    } else if (action === "close-index") {
      view.querySelector(".quran-page").classList.remove("index-open");
      view.querySelector('[data-action="toggle-index"]').setAttribute("aria-expanded", "false");
    } else if (action === "select-surah") {
      view.querySelector(".quran-page").classList.remove("index-open");
      view.querySelector('[data-action="toggle-index"]').setAttribute("aria-expanded", "false");
      state.pendingAyah = 0;
      loadSurah(control.dataset.surah);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (action === "previous-page") navigateMushafPage(-1);
    else if (action === "next-page") navigateMushafPage(1);
    else if (action === "font-up" || action === "font-down") {
      state.fontSize = Math.min(34, Math.max(18, state.fontSize + (action === "font-up" ? 2 : -2)));
      const body = view.querySelector(".mushaf-page-body");
      if (body) body.style.setProperty("--mushaf-font-size", state.fontSize + "px");
    } else if (action === "bookmark-ayah") {
      toggleBookmark(Number(control.dataset.surah), Number(control.dataset.ayah));
    } else if (action === "retry-index") {
      state.surahs = [];
      renderQuranPage();
    } else if (action === "retry-surah") {
      state.cache.delete(state.selected);
      loadSurah(state.selected);
    } else if (action === "open-bookmark") {
      state.selected = Number(control.dataset.surah);
      state.pendingAyah = Number(control.dataset.ayah);
      setPage("quran", true);
    } else if (action === "remove-bookmark") {
      const removedItem = state.bookmarks.find(function (item) { return item.id === control.dataset.id; });
      state.bookmarks = state.bookmarks.filter(function (item) { return item.id !== control.dataset.id; });
      if (removedItem) deleteBookmarkFromCloud(removedItem);
      write(KEYS.bookmarks, state.bookmarks);
      renderBookmarks();
    } else if (action === "duas-select-all") {
      selectedDuaCategories = duaCategories.slice();
      showSelectedDuasOnly = false;
      write("islamik:duas:categories:v1", selectedDuaCategories);
      renderDuasPage();
    } else if (action === "duas-show-selected") {
      showSelectedDuasOnly = !showSelectedDuasOnly;
      renderDuasPage();
    } else if (action === "dua-toggle-category") {
      const category = control.dataset.category;
      if (selectedDuaCategories.includes(category)) {
        selectedDuaCategories = selectedDuaCategories.filter(function (item) { return item !== category; });
      } else selectedDuaCategories = selectedDuaCategories.concat(category);
      write("islamik:duas:categories:v1", selectedDuaCategories);
      renderDuasPage();
    } else if (action === "dua-select-toggle") {
      const id = control.dataset.duaId;
      if (selectedDuaIds.includes(id)) selectedDuaIds = selectedDuaIds.filter(function (item) { return item !== id; });
      else selectedDuaIds = selectedDuaIds.concat(id);
      write("islamik:duas:selected:v1", selectedDuaIds);
      const countNode = document.getElementById("duasSelectedCount");
      if (countNode) countNode.textContent = ar(selectedDuaIds.length);
      const showButton = document.getElementById("showSelectedDuas");
      if (showButton) showButton.disabled = selectedDuaIds.length === 0;
      renderDuaResults();
    } else if (action === "mushaf-mode") {
      mushafMode = control.dataset.mode;
      write("islamik:mushaf-mode:v1", mushafMode);
      document.querySelectorAll(".mushaf-modes button").forEach(function (b) { b.classList.toggle("is-active", b.dataset.mode === mushafMode); });
      const panel = document.getElementById("hizbPanel");
      if (panel) panel.hidden = mushafMode !== "hizb";
      const dock = document.getElementById("audioPlayerDock");
      if (mushafMode !== "audio") { playerState.audio.pause(); if (dock) dock.style.display = "none"; }
      else if (dock) dock.style.display = "";
      document.querySelectorAll(".reader-start-surah").forEach(function (b) { b.style.display = mushafMode === "audio" ? "" : "none"; });
    } else if (action === "open-hizb") {
      const hizb = Number(control.dataset.hizb);
      control.disabled = true;
      fetch("https://api.alquran.cloud/v1/hizbQuarter/" + ((hizb - 1) * 4 + 1))
        .then(function (r) { return r.json(); })
        .then(function (data) {
          const first = data && data.data && data.data.ayahs && data.data.ayahs[0];
          if (!first) throw new Error("hizb");
          state.pendingAyah = first.numberInSurah;
          loadSurah(first.surah.number);
        })
        .catch(function () { control.disabled = false; });
    } else if (action === "hizb-go-ayah") {
      const input = document.getElementById("hizbAyahInput");
      const ayah = Math.max(1, Number(input && input.value) || 1);
      state.pendingAyah = ayah;
      loadSurah(state.selected || 1);
    } else if (action === "tafsir-go") {
      loadTafsir();
    } else if (action === "tafsir-prev" || action === "tafsir-next") {
      const surahInfo = state.surahs.find(function (x) { return x.number === tafsirState.surah; });
      let ayah = tafsirState.ayah + (action === "tafsir-next" ? 1 : -1);
      let surah = tafsirState.surah;
      if (surahInfo && ayah > surahInfo.numberOfAyahs && surah < 114) { surah += 1; ayah = 1; }
      if (ayah < 1 && surah > 1) {
        surah -= 1;
        const prev = state.surahs.find(function (x) { return x.number === surah; });
        ayah = prev ? prev.numberOfAyahs : 1;
      }
      tafsirState.surah = surah; tafsirState.ayah = Math.max(1, ayah);
      const ss = document.getElementById("tafsirSurah"); if (ss) ss.value = String(surah);
      const ai = document.getElementById("tafsirAyah"); if (ai) ai.value = String(tafsirState.ayah);
      loadTafsir();
    } else if (action === "tafsir-copy") {
      const box = document.getElementById("tafsirResult");
      if (box && box.dataset.tafsirText) copySpiritualText(box.dataset.tafsirText, "تم نسخ التفسير.");
    } else if (action === "dua-more") {
      duaVisibleLimit += 48;
      renderDuaResults();
    } else if (action === "dua-copy") {
      const dua = spiritualData.duas.find(function (item) { return item.id === control.dataset.duaId; });
      if (dua) copySpiritualText(dua.text, "تم نسخ الدعاء.");
    } else if (action === "asma-copy") {
      const name = spiritualData.names[Number(control.dataset.nameIndex)];
      if (name) copySpiritualText(name.name, "تم نسخ الاسم.");
    }
  });
  document.addEventListener("input", function (event) {
    if (event.target.id === "surahFilter") renderIndex();
    else if (event.target.id === "duaSearch") { duaVisibleLimit = 48; renderDuaResults(); }
    else if (event.target.id === "asmaSearch") renderAsmaResults();
  });
  document.addEventListener("change", function (event) {
    if (event.target.id === "surahSelect") loadSurah(event.target.value);
  });

  let progressTimer = 0;
  window.addEventListener("scroll", function () {
    if (progressTimer) return;
    progressTimer = window.setTimeout(function () {
      progressTimer = 0;
      const root = view.querySelector(".quran-page");
      if (!root) return;
      const items = Array.from(root.querySelectorAll(".ayah-reading-text"));
      const visible = items.filter(function (item) {
        const rect = item.getBoundingClientRect();
        return rect.bottom > 110 && rect.top < window.innerHeight * 0.72;
      }).sort(function (a, b) {
        return Math.abs(a.getBoundingClientRect().top - 150) - Math.abs(b.getBoundingClientRect().top - 150);
      })[0];
      if (!visible || (!playerState.audio.paused && playerState.follow)) return;
      const surahNumber = Number(visible.dataset.surah);
      const ayahNumber = Number(visible.dataset.ayahIndex) + 1;
      const globalAyah = Number(visible.dataset.globalAyah) || 0;
      if (!surahNumber || !ayahNumber) return;
      if (state.selected !== surahNumber) {
        state.selected = surahNumber;
        const select = document.getElementById("surahSelect");
        if (select) select.value = String(surahNumber);
        renderIndex();
      }
      const saved = read(KEYS.last, {});
      if (Number(saved.surah) === surahNumber && Number(saved.ayah) === ayahNumber &&
          Number(saved.page) === state.readerPage && Number(saved.globalAyah) === globalAyah) return;
      const surah = state.surahs.find(function (item) { return Number(item.number) === surahNumber; });
      saveReadingProgress(surahNumber, ayahNumber, state.readerPage, globalAyah, surah && surah.name);
    }, 320);
  }, { passive: true });

  if (menu) menu.addEventListener("click", openDrawer);
  if (scrim) scrim.addEventListener("click", closeDrawer);
  if (searchButton) searchButton.addEventListener("click", function () {
    setPage("quran", true);
    setTimeout(function () {
      const filter = document.getElementById("surahFilter");
      if (filter) {
        filter.focus();
        if (mobile.matches) {
          view.querySelector(".quran-page").classList.add("index-open");
          view.querySelector('[data-action="toggle-index"]').setAttribute("aria-expanded", "true");
        }
      }
    }, 220);
  });
  document.addEventListener("keydown", function (event) {
    const verse = event.target.closest && event.target.closest('[data-action="play-ayah"]');
    if (verse && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      const surahNumber = Number(verse.dataset.surah) || state.selected;
      const ayahIndex = Number(verse.dataset.ayahIndex);
      if (state.cache.has(surahNumber)) startPlayerAyah(ayahIndex, true, false, undefined, surahNumber);
      else loadSurah(surahNumber, { playerIndex: ayahIndex, autoplay: true });
      return;
    }
    if (event.key === "ArrowLeft" && view.querySelector(".quran-page") && !event.target.closest("input,select,textarea,button")) {
      event.preventDefault();
      navigateMushafPage(1);
    } else if (event.key === "ArrowRight" && view.querySelector(".quran-page") && !event.target.closest("input,select,textarea,button")) {
      event.preventDefault();
      navigateMushafPage(-1);
    }
    if (event.key === "Escape") {
      closeDrawer();
      const root = view.querySelector(".quran-page");
      if (root) {
        root.classList.remove("index-open");
        const toggle = root.querySelector('[data-action="toggle-index"]');
        if (toggle) toggle.setAttribute("aria-expanded", "false");
      }
    }
  });
  mobile.addEventListener("change", function () {
    closeDrawer();
    body.classList.remove("sidebar-hidden");
    const root = view.querySelector(".quran-page");
    if (root) root.classList.remove("index-open");
  });

  ensurePlayerDock();
  const authArea = document.getElementById("islamikAuthArea");
  if (authArea) authArea.addEventListener("click", handleAuthAction);
  const initial = location.hash.replace("#", "");
  initializeAuthentication().then(function () {
    setPage(["home", "quran", "bookmarks", "duas", "asma", "listen", "tafsir", "settings"].includes(initial) ? initial : "home", false);
  });
})();