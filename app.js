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
    surahs: [], cache: new Map(),
    selected: Number(last.surah) || 1,
    pendingAyah: Number(last.ayah) || 0,
    bookmarks: Array.isArray(read(KEYS.bookmarks, [])) ? read(KEYS.bookmarks, []) : [],
    fontSize: 29, requestId: 0
  };
  const otherPages = {
    listen: ["التلاوات", "أنصت بقلبك", "قسم الاستماع إلى القرآن الكريم، مع اختيار القارئ والسورة والتحكم في التشغيل.", "♫", "سيُضاف مشغّل الصوت وقائمة القرّاء بعد ربط مصادر التلاوات والتحقق من روابطها."],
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

  function renderQuranShell() {
    view.innerHTML =
      '<section class="quran-page" aria-label="قارئ القرآن الكريم">' +
        '<div class="quran-page-heading"><div><span class="section-kicker">المصحف الشريف</span><h1>القرآن الكريم</h1><p>اقرأ بتأنٍ، وتدبّر في آيات الله.</p></div>' +
          '<button type="button" class="reader-index-toggle" data-action="toggle-index" aria-expanded="false"><span aria-hidden="true">☷</span> فهرس السور</button></div>' +
        '<div class="quran-reader-layout"><div class="index-backdrop" data-action="close-index"></div>' +
          '<aside class="surah-index" aria-label="فهرس السور"><div class="index-header"><div><span class="section-kicker">١١٤ سورة</span><h2>فهرس السور</h2></div>' +
            '<button class="index-close" type="button" data-action="close-index" aria-label="إغلاق الفهرس">×</button></div>' +
            '<label class="surah-filter-wrap"><span aria-hidden="true">⌕</span><input id="surahFilter" type="search" placeholder="ابحث عن سورة أو رقمها" autocomplete="off"></label>' +
            '<div class="index-count" id="indexCount">جارٍ تحميل الفهرس...</div>' +
            '<div class="surah-list" id="surahList"><div class="reader-loading compact"><span class="loading-spinner"></span><span>تحميل السور...</span></div></div></aside>' +
          '<div class="reader-column"><div class="reader-toolbar"><label class="surah-select-wrap"><span>انتقل إلى سورة</span><select id="surahSelect" aria-label="اختر سورة" disabled><option>تحميل السور...</option></select></label>' +
            '<div class="font-tools" aria-label="حجم خط الآيات"><button type="button" data-action="font-down" aria-label="تصغير الخط">A−</button><span>حجم الخط</span><button type="button" data-action="font-up" aria-label="تكبير الخط">A+</button></div></div>' +
            '<div id="readerContent" class="reader-content" aria-live="polite"><div class="reader-loading"><span class="loading-spinner"></span><strong>تهيئة المصحف</strong><span>نجهّز فهرس السور للقراءة.</span></div></div></div></div>' +
        '<p class="quran-source-note">النص العربي بالرسم العثماني · مصدر البيانات: <a href="https://alquran.cloud/api" target="_blank" rel="noopener noreferrer">AlQuran Cloud API</a></p>' +
      '</section>';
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
  function bookmarked(surah, ayah) {
    return state.bookmarks.some(function (item) { return item.id === surah + ":" + ayah; });
  }
  function renderReader(data) {
    const target = document.getElementById("readerContent");
    if (!target) return;
    const number = Number(data.number);
    const ayahs = data.ayahs;
    const first = ayahs[0] || {};
    const revelation = data.revelationType === "Meccan" ? "مكية" : "مدنية";
    const showBasmala = number !== 1 && number !== 9;
    const verses = ayahs.map(function (ayah) {
      const n = Number(ayah.numberInSurah);
      const saved = bookmarked(number, n);
      return '<article class="ayah-item" id="ayah-' + n + '"><p class="ayah-text">' + esc(ayah.text) +
        ' <span class="ayah-end" aria-label="الآية ' + ar(n) + '">' + ar(n) + '</span></p>' +
        '<div class="ayah-actions"><span>الآية ' + ar(n) + '</span><button type="button" class="ayah-bookmark' +
        (saved ? " is-saved" : "") + '" data-action="bookmark-ayah" data-surah="' + number + '" data-ayah="' + n +
        '" aria-pressed="' + saved + '"><span aria-hidden="true">' + (saved ? "★" : "☆") +
        '</span><span>' + (saved ? "محفوظة" : "حفظ الآية") + '</span></button></div></article>';
    }).join("");
    target.innerHTML = '<article class="reader-paper"><div class="reader-paper-topline"><span>المصحف الشريف</span><span>سورة رقم ' +
      ar(number) + '</span></div><header class="surah-title-card"><span class="surah-title-ornament" aria-hidden="true">۞</span><h2>' +
      esc(data.name) + '</h2><div class="surah-details"><span>' + revelation + '</span><i></i><span>' +
      ar(data.numberOfAyahs) + ' آية</span><i></i><span>الجزء ' + ar(first.juz || 1) +
      '</span></div>' + (showBasmala ? '<p class="basmala">بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ</p>' : "") +
      '</header><div class="ayah-list" style="--ayah-font-size:' + state.fontSize + 'px">' + verses +
      '</div><footer class="reader-end-controls"><button type="button" class="reader-page-button" data-action="previous-surah"' +
      (number === 1 ? " disabled" : "") + '>السورة السابقة</button><span>' + ar(number) +
      ' / ١١٤</span><button type="button" class="reader-page-button" data-action="next-surah"' +
      (number === 114 ? " disabled" : "") + '>السورة التالية</button></footer></article>' +
      '<div class="reader-integrity-note">تم تحميل ' + ar(ayahs.length) +
      ' آية. يُرجى مراجعة المصحف المعتمد عند التحقق أو الطباعة.</div>';
    const pending = state.pendingAyah;
    if (pending > 0) {
      state.pendingAyah = 0;
      setTimeout(function () {
        const el = document.getElementById("ayah-" + pending);
        if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.add("ayah-highlight"); }
      }, 120);
    }
  }
  async function loadSurah(value) {
    const number = Math.min(114, Math.max(1, Number(value) || 1));
    state.selected = number;
    state.requestId += 1;
    const request = state.requestId;
    const select = document.getElementById("surahSelect");
    if (select) select.value = String(number);
    renderIndex();
    write(KEYS.last, { surah: number, ayah: 1 });
    if (state.cache.has(number)) { renderReader(state.cache.get(number)); return; }
    loading("جارٍ جلب آيات السورة...");
    try {
      const data = await api("/surah/" + number + "/quran-uthmani");
      if (request !== state.requestId) return;
      const expected = state.surahs.find(function (s) { return Number(s.number) === number; });
      if (!data || Number(data.number) !== number || !Array.isArray(data.ayahs) || !data.ayahs.length ||
          (expected && data.ayahs.length !== Number(expected.numberOfAyahs)) ||
          data.ayahs.some(function (a, i) { return Number(a.numberInSurah) !== i + 1 || typeof a.text !== "string" || !a.text.trim(); })) {
        throw new Error("تعذّر التحقق من اكتمال نص السورة وعدد آياتها؛ لم نعرض بيانات غير مكتملة.");
      }
      state.cache.set(number, data);
      renderReader(data);
    } catch (error) {
      if (request === state.requestId) readerError(error.message || "تحقق من اتصال الإنترنت ثم أعد المحاولة.");
    }
  }
  async function renderQuranPage() {
    renderQuranShell();
    await loadIndex();
    if (state.surahs.length) {
      if (!state.surahs.some(function (s) { return Number(s.number) === state.selected; })) state.selected = 1;
      renderIndex();
      renderSelect();
      loadSurah(state.selected);
    } else readerError("تعذّر تحميل فهرس السور. تحقق من اتصال الإنترنت ثم أعد المحاولة.");
  }
  function renderBookmarks() {
    const items = state.bookmarks;
    const list = items.length ? items.map(function (item) {
      return '<article class="saved-ayah-card"><div class="saved-ayah-meta"><span>' + esc(item.surahName) +
        '</span><span>الآية ' + ar(item.ayahNumber) + '</span></div><p>' + esc(item.text) +
        '</p><div class="saved-ayah-actions"><button type="button" class="reader-soft-button" data-action="open-bookmark" data-surah="' +
        Number(item.surahNumber) + '" data-ayah="' + Number(item.ayahNumber) + '">العودة إلى الآية</button>' +
        '<button type="button" class="reader-remove-button" data-action="remove-bookmark" data-id="' + esc(item.id) + '">إزالة</button></div></article>';
    }).join("") : '<div class="empty-bookmarks"><span>☆</span><h2>لا توجد آيات محفوظة بعد</h2><p>اضغط على علامة الحفظ أسفل أي آية لتجدها هنا.</p><button class="reader-primary-button" type="button" data-page="quran">افتح المصحف</button></div>';
    view.innerHTML = '<section class="destination-page bookmarks-page"><div class="section-heading"><div><span class="section-kicker">مواضعك المختارة</span><h2>العلامات المحفوظة</h2></div><span class="bookmark-count">' +
      ar(items.length) + ' آية</span></div><div class="saved-ayah-list">' + list + '</div></section>';
  }
  function toggleBookmark(surahNumber, ayahNumber) {
    const data = state.cache.get(surahNumber);
    const ayah = data && data.ayahs.find(function (a) { return Number(a.numberInSurah) === ayahNumber; });
    const surah = state.surahs.find(function (s) { return Number(s.number) === surahNumber; });
    if (!ayah || !surah) return;
    const id = surahNumber + ":" + ayahNumber;
    if (bookmarked(surahNumber, ayahNumber)) {
      state.bookmarks = state.bookmarks.filter(function (item) { return item.id !== id; });
      toast("أزيلت الآية من العلامات المحفوظة.");
    } else {
      state.bookmarks.unshift({ id: id, surahNumber: surahNumber, surahName: surah.name, ayahNumber: ayahNumber, text: ayah.text });
      toast("حُفظت الآية في علاماتك.");
    }
    write(KEYS.bookmarks, state.bookmarks);
    renderReader(data);
  }
  function setPage(page, updateLocation) {
    const valid = ["home", "quran", "bookmarks", "listen", "tafsir", "settings"];
    const selected = valid.includes(page) ? page : "home";
    if (selected === "home") view.innerHTML = homeMarkup;
    else if (selected === "quran") renderQuranPage();
    else if (selected === "bookmarks") renderBookmarks();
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
      listen: "التلاوات | Islamik", tafsir: "التفسير والمعاني | Islamik", settings: "الإعدادات | Islamik" };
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
    if (action === "toggle-index") {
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
      loadSurah(control.dataset.surah);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (action === "previous-surah") { loadSurah(state.selected - 1); window.scrollTo({ top: 0, behavior: "smooth" }); }
    else if (action === "next-surah") { loadSurah(state.selected + 1); window.scrollTo({ top: 0, behavior: "smooth" }); }
    else if (action === "font-up" || action === "font-down") {
      state.fontSize = Math.min(42, Math.max(22, state.fontSize + (action === "font-up" ? 2 : -2)));
      const list = view.querySelector(".ayah-list");
      if (list) list.style.setProperty("--ayah-font-size", state.fontSize + "px");
    } else if (action === "bookmark-ayah") toggleBookmark(Number(control.dataset.surah), Number(control.dataset.ayah));
    else if (action === "retry-index") { state.surahs = []; renderQuranPage(); }
    else if (action === "retry-surah") { state.cache.delete(state.selected); loadSurah(state.selected); }
    else if (action === "open-bookmark") {
      state.selected = Number(control.dataset.surah);
      state.pendingAyah = Number(control.dataset.ayah);
      setPage("quran", true);
    } else if (action === "remove-bookmark") {
      state.bookmarks = state.bookmarks.filter(function (item) { return item.id !== control.dataset.id; });
      write(KEYS.bookmarks, state.bookmarks);
      renderBookmarks();
    }
  });
  document.addEventListener("input", function (event) { if (event.target.id === "surahFilter") renderIndex(); });
  document.addEventListener("change", function (event) { if (event.target.id === "surahSelect") loadSurah(event.target.value); });

  let progressTimer = 0;
  window.addEventListener("scroll", function () {
    if (progressTimer) return;
    progressTimer = window.setTimeout(function () {
      progressTimer = 0;
      const root = view.querySelector(".quran-page");
      if (!root) return;
      const items = Array.from(root.querySelectorAll(".ayah-item"));
      const visible = items.filter(function (item) {
        const rect = item.getBoundingClientRect();
        return rect.bottom > 110 && rect.top < window.innerHeight * 0.72;
      }).sort(function (a, b) {
        return Math.abs(a.getBoundingClientRect().top - 150) - Math.abs(b.getBoundingClientRect().top - 150);
      })[0];
      if (!visible) return;
      const ayahNumber = Number(visible.id.replace("ayah-", ""));
      if (!ayahNumber) return;
      const saved = read(KEYS.last, {});
      if (Number(saved.surah) === state.selected && Number(saved.ayah) === ayahNumber) return;
      write(KEYS.last, { surah: state.selected, ayah: ayahNumber });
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

  const initial = location.hash.replace("#", "");
  setPage(["home", "quran", "bookmarks", "listen", "tafsir", "settings"].includes(initial) ? initial : "home", false);
})();