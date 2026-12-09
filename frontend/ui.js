// Bütün sayfaların ortak parçaları: logo ve menü, Türkçe sayı biçimi, kısa bildirimler.
const UI = (() => {
  // ── Sayılar: her yerde Türkçe biçim (virgül, yüzde işareti başta) ──
  const formatters = {};
  function num(v, digits = 1) {
    if (v === null || v === undefined || Number.isNaN(v)) return "—";
    formatters[digits] ??= new Intl.NumberFormat("tr-TR", { maximumFractionDigits: digits });
    return formatters[digits].format(v);
  }
  const pct = (v, digits = 1) => (v === null || v === undefined ? "—" : `%${num(v, digits)}`);

  // ── Logo: Android uygulamasının simgesiyle aynı (hilal + nabız) ──
  const LOGO = `<svg viewBox="18 18 72 72" aria-hidden="true"><rect x="18" y="18" width="72" height="72" rx="16" fill="#17375E"/>
    <path fill="#fff" d="M58,25 A17,17 0 1,0 72,51 A13,13 0 1,1 58,25 Z"/>
    <path fill="none" stroke="#F6B26B" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" d="M32,70 L44,70 L48,62 L53,77 L57,66 L60,70 L76,70"/></svg>`;

  const ICONS = {
    gece: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
    geceler: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    profil: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    nasil: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
    cikis: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    auto: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor"/>',
    light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    dark: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

  const TABS = [
    ["gece", "/", "Bu gece"],
    ["geceler", "geceler.html", "Geceler"],
    ["profil", "profil.html", "Profil"],
    ["nasil", "nasil.html", "Nasıl çalışır"],
  ];

  /** Sayfanın başına marka çubuğu ve menü ekler. Dar ekranda menü altta sabit sekmelere dönüşür. */
  function nav(active, { tabs = true } = {}) {
    const bar = document.createElement("header");
    bar.className = "topbar no-print";
    // Aynı menü iki yerde: geniş ekranda üst çubukta, dar ekranda altta sabit sekmeler. Alttaki çubuk üst çubuğun
    // dışında durmalı: üst çubuktaki backdrop-filter, içindeki position:fixed öğeyi kendisine bağlar.
    const menu = (where) => `<nav class="tabs-nav ${where}" aria-label="Menü">${TABS.map(([key, href, label]) =>
      `<a href="${href}" class="${key === active ? "on" : ""}"${key === active ? ' aria-current="page"' : ""}>${icon(key)}<span>${label}</span></a>`).join("")}</nav>`;
    const links = tabs
      ? `${menu("top")}${prefButtons()}<button class="icon-btn" id="ui-logout" title="Çıkış" aria-label="Çıkış">${icon("cikis")}</button>`
      : prefButtons();
    bar.innerHTML = `<div class="in"><a class="brand" href="/">${LOGO}<span>Uyku Tarama</span></a>${links}</div>`;
    document.body.prepend(bar);
    wirePrefs(bar);
    if (tabs) {
      document.body.insertAdjacentHTML("beforeend", menu("bottom no-print"));
      document.body.classList.add("has-tabs");
      bar.querySelector("#ui-logout").addEventListener("click", async () => {
        if (!confirm("Çıkış yapılsın mı?")) return;
        await fetch("/api/logout", { method: "POST" }).catch(() => {});
        location.href = "giris.html";
      });
    }
  }

  /** Ekranın altında birkaç saniye görünen kısa bildirim. kind: "ok" | "bad" | "" */
  function toast(message, kind = "") {
    let box = document.getElementById("ui-toast");
    if (!box) {
      box = Object.assign(document.createElement("div"), { id: "ui-toast", className: "toast", role: "status" });
      document.body.append(box);
    }
    box.textContent = message;
    box.className = `toast show ${kind}`;
    clearTimeout(box.timer);
    box.timer = setTimeout(() => { box.className = "toast"; }, 3500);
  }

  /** Ağ hatasında kullanıcıya anlaşılır bir cümle göster. */
  function netError(err) {
    toast(err && err.message && !/fetch|network/i.test(err.message)
      ? err.message : "Sunucuya ulaşılamadı. Bilgisayar açık mı, aynı Wi-Fi'de misin?", "bad");
  }

  // Tarayıcı depolaması gizli modda ya da kapalıyken hata atabilir: sessizce geç
  const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* yok say */ } },
    del(key) { try { localStorage.removeItem(key); } catch { /* yok say */ } },
  };

  // ── Görünüm tercihleri (bu cihazda saklanır): tema ve yazı boyu ──
  const THEMES = { auto: "Tema: telefonun ayarı", light: "Tema: gündüz", dark: "Tema: gece" };
  const root = document.documentElement;
  function applyPrefs() {
    const theme = store.get("tema") || "auto", size = store.get("yazi") || "normal";
    if (theme === "auto") delete root.dataset.theme; else root.dataset.theme = theme;
    if (size === "lg") root.dataset.size = "lg"; else delete root.dataset.size;
    return { theme, size };
  }
  applyPrefs();  // ui.js <head>'de yüklenir: sayfa yanlış temayla bir an bile görünmesin
  function prefButtons() {
    const { theme, size } = applyPrefs();
    return `<button class="icon-btn text" id="ui-size" title="Yazı boyu" aria-label="Yazı boyunu değiştir" aria-pressed="${size === "lg"}">${size === "lg" ? "A−" : "A+"}</button>`
      + `<button class="icon-btn" id="ui-theme" title="${THEMES[theme]}" aria-label="${THEMES[theme]}">${icon(theme)}</button>`;
  }
  function wirePrefs(bar) {
    const size = bar.querySelector("#ui-size"), theme = bar.querySelector("#ui-theme");
    if (!size) return;
    size.addEventListener("click", () => {
      const lg = (store.get("yazi") || "normal") !== "lg";
      store.set("yazi", lg ? "lg" : "normal");
      applyPrefs();
      size.textContent = lg ? "A−" : "A+";
      size.setAttribute("aria-pressed", lg);
      window.dispatchEvent(new Event("resize"));  // grafikler yeni boya göre yeniden çizilsin
    });
    theme.addEventListener("click", () => {
      const order = ["auto", "light", "dark"], cur = store.get("tema") || "auto";
      const next = order[(order.indexOf(cur) + 1) % order.length];
      store.set("tema", next);
      applyPrefs();
      theme.innerHTML = icon(next);
      theme.title = theme.ariaLabel = THEMES[next];
      toast(THEMES[next]);
      window.dispatchEvent(new Event("resize"));
    });
  }

  // ── ODI rozeti: her sayfada aynı kural. Tarama eşiği (ODI3 ≥ 10) raporun "önemli" sonucu ile aynıdır. ──
  const REFER_ODI = 10;
  function odiBadge(summary, risk) {
    const odi = summary && summary.odi3;
    if (odi === null || odi === undefined || !risk) return { cls: "", text: "rapor yok" };
    const refer = odi >= REFER_ODI;
    return {
      cls: refer && risk.level === "hafif" ? "orta" : risk.level,
      text: `${risk.level} · ODI ${num(odi)}${refer ? " · doktora görün" : ""}`,
    };
  }
  function setBadge(el, summary, risk) {
    const b = odiBadge(summary, risk);
    el.className = `badge ${b.cls}`;
    el.textContent = b.text;
  }

  return { num, pct, nav, toast, netError, store, LOGO, REFER_ODI, odiBadge, setBadge };
})();
