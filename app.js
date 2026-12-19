(() => {
  "use strict";

  const body = document.body;
  const pageView = document.getElementById("pageView");
  const menuTrigger = document.getElementById("menuTrigger");
  const drawerScrim = document.getElementById("drawerScrim");
  const searchPanel = document.getElementById("searchPanel");
  const searchTrigger = document.getElementById("searchTrigger");
  const closeSearch = document.getElementById("closeSearch");
  const mobileLayout = window.matchMedia("(max-width: 760px)");
  const homeMarkup = pageView.innerHTML;

  const pages = {
    quran: {
      title: "القرآن الكريم",
      eyebrow: "كلام الله · نور وهداية",
      description: "مساحة قراءة القرآن الكريم. سنضيف فهرس السور والأجزاء وعرض الآيات وخيارات القراءة في مرحلة بناء المصحف.",
      icon: "۞",
      note: "المرحلة التالية: بناء فهرس السور الـ 114 وربط نص المصحف بمصدر موثوق، مع التحقق من النص والرسم قبل إتاحته للقراءة."
    },
    listen: {
      title: "التلاوات",
      eyebrow: "أنصت بقلبك",
      description: "قسم الاستماع إلى القرآن الكريم، مع إمكانية اختيار القارئ والسورة والتحكم في التشغيل.",
      icon: "♫",
      note: "سيتم بناء مشغّل صوتي واضح، مع قائمة القرّاء وإمكانية متابعة التلاوة من موضعها."
    },
    bookmarks: {
      title: "علاماتي المحفوظة",
      eyebrow: "مواضع تود العودة إليها",
      description: "هنا ستجد الآيات والعلامات التي تحفظها أثناء القراءة، لتصل إليها بسهولة في أي وقت.",
      icon: "☆",
      note: "سيتم ربط العلامات بموضع السورة والآية، ثم إضافة حفظ التقدّم والمزامنة عند تجهيز نظام التخزين."
    },
    tafsir: {
      title: "التفسير والمعاني",
      eyebrow: "تدبّر وفهم",
      description: "قسم مخصص لعرض معاني الآيات والتفاسير المعتمدة بطريقة منظمة وسهلة القراءة.",
      icon: "۝",
      note: "سنضيف مصادر تفسير موثوقة، مع توضيح اسم المصدر وعدم خلط نص القرآن بنص التفسير."
    },
    settings: {
      title: "الإعدادات",
      eyebrow: "تجربتك كما تحب",
      description: "تحكم في مظهر القراءة وحجم الخط وطريقة العرض والتفضيلات العامة للتطبيق.",
      icon: "⚙",
      note: "سيتم تفعيل خيارات الخط وحجمه والوضع الليلي واللغة بعد بناء قارئ المصحف."
    }
  };

  function closeDrawer() {
    body.classList.remove("drawer-open");
    menuTrigger?.setAttribute("aria-expanded", "false");
  }

  function openDrawer() {
    if (mobileLayout.matches) {
      body.classList.add("drawer-open");
      menuTrigger?.setAttribute("aria-expanded", "true");
    } else {
      body.classList.toggle("sidebar-hidden");
      menuTrigger?.setAttribute("aria-expanded", String(!body.classList.contains("sidebar-hidden")));
    }
  }

  function updateActiveLinks(page) {
    document.querySelectorAll("[data-page]").forEach((element) => {
      const active = element.dataset.page === page;
      element.classList.toggle("is-active", active);
      if (element.matches(".bottom-link, .side-link")) {
        if (active) element.setAttribute("aria-current", "page");
        else element.removeAttribute("aria-current");
      }
    });
  }

  function renderDestination(page) {
    const item = pages[page];
    pageView.innerHTML = `
      <section class="destination-page">
        <div class="destination-hero">
          <span class="destination-eyebrow">${item.eyebrow}</span>
          <div class="destination-mark" aria-hidden="true">${item.icon}</div>
          <h1>${item.title}</h1>
          <p>${item.description}</p>
          <div class="destination-note">${item.note}</div>
        </div>
      </section>`;
  }

  function setPage(page, updateLocation = true) {
    const selected = page === "home" || Object.hasOwn(pages, page) ? page : "home";
    if (selected === "home") pageView.innerHTML = homeMarkup;
    else renderDestination(selected);

    updateActiveLinks(selected);
    closeDrawer();
    document.title = selected === "home" ? "Islamik | القرآن الكريم" : `${pages[selected].title} | Islamik`;

    if (updateLocation) {
      const nextHash = selected === "home" ? "#home" : `#${selected}`;
      if (window.location.hash !== nextHash) history.replaceState(null, "", nextHash);
    }
    pageView.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openSearch() {
    searchPanel.classList.add("is-open");
    searchPanel.setAttribute("aria-hidden", "false");
    closeSearch.focus();
  }

  function hideSearch() {
    searchPanel.classList.remove("is-open");
    searchPanel.setAttribute("aria-hidden", "true");
    searchTrigger.focus();
  }

  document.addEventListener("click", (event) => {
    const pageControl = event.target.closest("[data-page]");
    if (pageControl) {
      event.preventDefault();
      setPage(pageControl.dataset.page);
    }
  });

  menuTrigger.addEventListener("click", openDrawer);
  drawerScrim.addEventListener("click", closeDrawer);
  searchTrigger.addEventListener("click", openSearch);
  closeSearch.addEventListener("click", hideSearch);

  searchPanel.addEventListener("click", (event) => {
    if (event.target === searchPanel) hideSearch();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeDrawer();
      if (searchPanel.classList.contains("is-open")) hideSearch();
    }
  });

  mobileLayout.addEventListener("change", () => {
    closeDrawer();
    body.classList.remove("sidebar-hidden");
    menuTrigger.setAttribute("aria-expanded", "false");
  });

  const initialPage = window.location.hash.replace("#", "");
  if (initialPage && (initialPage === "home" || Object.hasOwn(pages, initialPage))) {
    setPage(initialPage, false);
  } else {
    updateActiveLinks("home");
  }
})();