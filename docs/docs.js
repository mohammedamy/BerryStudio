// BerryStudio docs site (WP-16) — no build step, no framework, mirrors the
// root app's own "no dependency creep" rule. Each page embeds both an
// English and an Arabic content block (data-lang="en"/"ar"); this script
// toggles which one is visible, plus <html dir>/lang (the same job
// js/i18n.js does for the main app, kept deliberately tiny and separate
// since docs pages don't load the app's module graph), and renders the
// sidebar nav from one shared list so all 13 pages can't drift out of sync.
(function () {
  const KEY = "bsDocsLang";

  const NAV = [
    { grp: { en: "Get started", ar: "البداية" } },
    { href: "", en: "Quick start", ar: "البداية السريعة" },
    { href: "user-guide.html", en: "Complete user & plotter guide", ar: "الدليل الشامل والبلوتر" },
    { grp: { en: "Reference", ar: "المرجع" } },
    { href: "tools.html", en: "Tool reference", ar: "دليل الأدوات" },
    { href: "shortcuts.html", en: "Keyboard shortcuts", ar: "اختصارات لوحة المفاتيح" },
    { grp: { en: "Bring your own AI", ar: "استخدم ذكاءك الاصطناعي" } },
    { href: "ai-setup/", en: "AI setup overview", ar: "نظرة عامة على الإعداد" },
    { href: "ai-setup/anthropic.html", en: "Anthropic (Claude)", ar: "Anthropic (Claude)" },
    { href: "ai-setup/openai.html", en: "OpenAI", ar: "OpenAI" },
    { href: "ai-setup/gemini.html", en: "Google Gemini", ar: "Google Gemini" },
    { href: "ai-setup/openai-compatible.html", en: "OpenAI-compatible", ar: "متوافق مع OpenAI" },
    { href: "ai-setup/ollama.html", en: "Ollama (local)", ar: "Ollama (محلي)" },
    { href: "ai-setup/lmstudio.html", en: "LM Studio (local)", ar: "LM Studio (محلي)" },
    { href: "ai-setup/llamacpp-vllm.html", en: "llama.cpp / vLLM (local)", ar: "llama.cpp / vLLM (محلي)" },
    { href: "ai-setup/proxy.html", en: "Your own proxy", ar: "الخادم الوسيط الخاص بك" },
    { grp: { en: "Help", ar: "المساعدة" } },
    { href: "3d-troubleshooting.html", en: "3D troubleshooting", ar: "حل مشاكل العرض ثلاثي الأبعاد" },
    { href: "faq.html", en: "FAQ", ar: "الأسئلة الشائعة" },
  ];

  function appLang() {
    // Default to whatever language the main app was last used in, if known,
    // so a reader who just switched the app to Arabic lands on Arabic docs.
    try {
      const raw = localStorage.getItem("pps");
      if (raw) {
        const s = JSON.parse(raw);
        if (s && (s.lang === "ar" || s.lang === "en")) return s.lang;
      }
    } catch (e) { /* ignore malformed/absent app state */ }
    return null;
  }

  function currentLang() {
    return localStorage.getItem(KEY) || appLang() || "en";
  }

  function depth() {
    // "docs/index.html" -> 0 extra levels up to reach docs/; "docs/ai-setup/x.html" -> 1
    return location.pathname.includes("/ai-setup/") ? 1 : 0;
  }

  function resolveHref(itemHref) {
    if (depth() === 1) {
      if (itemHref === "") return "../";
      if (itemHref === "ai-setup/") return "./";
      if (itemHref.startsWith("ai-setup/")) return itemHref.slice("ai-setup/".length);
      return `../${itemHref}`;
    }
    return itemHref === "" ? "./" : itemHref;
  }

  function renderNav(lang) {
    const mount = document.getElementById("docsNav");
    if (!mount) return;
    const up = depth() === 1 ? "../" : "";
    const rawLeaf = location.pathname.split("/").pop();
    const leaf = !rawLeaf || rawLeaf === "index.html" ? "" : rawLeaf;
    const hereFull = (depth() === 1 ? "ai-setup/" : "") + leaf;
    let html = "";
    NAV.forEach((item) => {
      if (item.grp) { html += `<div class="grp">${item.grp[lang]}</div>`; return; }
      const active = item.href === hereFull;
      html += `<a href="${resolveHref(item.href)}"${active ? ' class="current" aria-current="page"' : ""}>${item[lang]}</a>`;
    });
    html += `
      <div class="docs-pdf-box">
        <div class="grp">${lang === "ar" ? "كتالوج PDF المصوّر" : "Illustrated PDF Guides"}</div>
        <a class="docs-dl-btn" href="${up}BerryStudio-Arabic-Guide.pdf" download="BerryStudio-Arabic-Guide.pdf" hreflang="ar" type="application/pdf">
          <span>${lang === "ar" ? "الدليل العربي الكامل" : "Arabic PDF Guide"}</span><span>⬇ PDF</span>
        </a>
        <a class="docs-dl-btn" href="${up}BerryStudio-English-Guide.pdf" download="BerryStudio-English-Guide.pdf" hreflang="en" type="application/pdf">
          <span>${lang === "ar" ? "الدليل الإنجليزي الكامل" : "English PDF Guide"}</span><span>⬇ PDF</span>
        </a>
      </div>`;
    mount.innerHTML = html;
  }

  function renderTopDownloads(lang) {
    const bar = document.querySelector(".docs-topbar");
    if (!bar) return;
    bar.querySelectorAll(".docs-top-dl").forEach((el) => el.remove());
    const up = depth() === 1 ? "../" : "";
    const arLink = document.createElement("a");
    arLink.className = "docs-top-dl";
    arLink.href = `${up}BerryStudio-Arabic-Guide.pdf`;
    arLink.download = "BerryStudio-Arabic-Guide.pdf";
    arLink.hreflang = "ar";
    arLink.type = "application/pdf";
    arLink.textContent = lang === "ar" ? "⬇ تحميل الكتالوج العربي PDF" : "⬇ Arabic Guide PDF";

    const enLink = document.createElement("a");
    enLink.className = "docs-top-dl";
    enLink.href = `${up}BerryStudio-English-Guide.pdf`;
    enLink.download = "BerryStudio-English-Guide.pdf";
    enLink.hreflang = "en";
    enLink.type = "application/pdf";
    enLink.textContent = lang === "ar" ? "⬇ الدليل الإنجليزي PDF" : "⬇ English Guide PDF";

    bar.insertBefore(enLink, bar.firstChild);
    bar.insertBefore(arLink, bar.firstChild);
  }

  function apply(lang) {
    const html = document.documentElement;
    html.setAttribute("data-doclang", lang);
    html.setAttribute("lang", lang);
    html.setAttribute("dir", lang === "ar" ? "rtl" : "ltr");
    const btn = document.getElementById("docsLangBtn");
    if (btn) btn.textContent = lang === "ar" ? "English" : "العربية";
    renderNav(lang);
    renderTopDownloads(lang);
  }

  function toggle() {
    const next = currentLang() === "ar" ? "en" : "ar";
    localStorage.setItem(KEY, next);
    apply(next);
  }

  document.addEventListener("DOMContentLoaded", () => {
    apply(currentLang());
    const btn = document.getElementById("docsLangBtn");
    if (btn) btn.addEventListener("click", toggle);
  });
})();
