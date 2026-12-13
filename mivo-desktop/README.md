# Mivo Desktop — نسخة الويندوز

نسخة كمبيوتر (ويندوز) من ميفو مبنية بـ **Tauri 2**: قلب التطبيق بلغة **Rust**
والواجهة ويب خفيفة، عربي أولًا (RTL) وداكنة دائمًا بهوية ميفو.

A Windows desktop version of Mivo built with **Tauri 2**: a **Rust** core with a
lightweight web frontend, Arabic-first (RTL), dark-only, in Mivo's identity
(Obsidian `#101012`, Graphite `#202024`, Ivory `#F2EEEE`, red `#F04452` accent).

## التشغيل أثناء التطوير / Run in dev

المتطلبات: Node.js و Rust (stable) وأدوات بناء ويندوز (MSVC) على ويندوز،
أو نفس المتطلبات على أي نظام للتجربة المحلية.

```bash
cd mivo-desktop
npm install
npm run dev
```

## بناء مثبّت ويندوز / Build the Windows installer

```bash
cd mivo-desktop
npm install
npm run build
```

الناتج مثبّتات NSIS (`.exe`) و MSI (`.msi`) في
`src-tauri/target/release/bundle/`. أو شغّل workflow
**Mivo desktop (Windows)** من GitHub Actions وهتلاقي المثبّتات في الـ artifact.

## البنية / Architecture

- `src/` — الواجهة (HTML/CSS/JS بدون إطار): شريط علوي، هيرو سينمائي، ورفوف بوسترات.
- `src-tauri/src/lib.rs` — قلب Rust وأوامر Tauri اللي الواجهة بتناديها:
  - `get_catalog` — بيرجع قائمة العناوين (فاضية حاليًا لحد ما تتوصل المصادر).
  - `app_info` — اسم وإصدار ونظام التشغيل.
- `src-tauri/tauri.conf.json` — إعدادات التطبيق والنافذة (1280×800) والمثبّتات.

المراحل الجاية: توصيل المصادر والمحتوى الحقيقي، البحث، المكتبة، ثم المشغّل.
لا أسماء مصادر/مزودين على السطح أبدًا، ولا بيانات وهمية.

Next phases: providers and real catalog, search, library, then the player.
No source/provider names on the surface, ever; no fake data.

## الترخيص / License

GPL v3، زي باقي مشروع ميفو. شوف ملف `LICENSE` في جذر الريبو.

GPL v3, same as the rest of Mivo. See `LICENSE` in the repo root.
