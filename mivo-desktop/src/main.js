// MIVO Desktop — design applied from Mostafa's MIVO-Desktop preview,
// wired to real catalog data via Rust commands (get_home/get_details).
// No sample data, no provider names on the surface.
"use strict";
const invoke = window.__TAURI__?.core?.invoke;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- icons (from design) ----------
const P = {home:'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',compass:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2 5-5 2 2-5z',film:'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M16 9h4M4 15h4M16 15h4',tv:'M3 7h18v12H3zM8 3l4 4 4-4',spark:'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',library:'M4 4h4v16H4zM10 4h4v16h-4zM16.5 5.5l3.5.9-3.6 13.6-3.4-.9z',clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',download:'M12 4v11M7 11l5 5 5-5M5 20h14',puzzle:'M10 4a2 2 0 1 1 4 0v2h4v4h-2a2 2 0 1 0 0 4h2v4h-4v-2a2 2 0 1 0-4 0v2H6v-4h2a2 2 0 1 0 0-4H6V6h4z',settings:'M4 7h10M18 7h2M4 17h2M10 17h10M16 4v6M8 14v6',search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.5-4.5',play:'M7 4.5v15l13-7.5z',pause:'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',plus:'M12 5v14M5 12h14',check:'M5 12.5l4.5 4.5L19 7.5',bookmark:'M6 4h12v17l-6-4-6 4z',heart:'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',star:'M12 3.5l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.9l6.1-.8z',chevL:'M15 5l-7 7 7 7',chevR:'M9 5l7 7-7 7',x:'M6 6l12 12M18 6L6 18',vol:'M4 10v4h4l5 4V6L8 10zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',mute:'M4 10v4h4l5 4V6L8 10zM17 9l5 6M22 9l-5 6',full:'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',side:'M3 5h18v14H3zM9 5v14',grid:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',rows:'M4 5h16v5H4zM4 14h16v5H4z',info:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5h.01',trash:'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',folder:'M3 6h6l2 2h10v11H3z',alert:'M12 4l10 17H2zM12 10v5M12 18h.01',globe:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',box:'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',user:'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM4.5 21a7.5 7.5 0 0 1 15 0',keys:'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M7 14h10',b10:'M4 12a8 8 0 1 0 3-6.2M4 4v4h4',f10:'M20 12a8 8 0 1 1-3-6.2M20 4v4h-4',subs:'M3 5h18v14H3zM7 15h4M13.5 15H17M7 11.5h2.5M12 11.5h5',layers:'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',next:'M6 5l8 7-8 7zM17 5v14',gauge:'M4 15a8 8 0 1 1 16 0M12 15l4-5M3 19h18'};
const FILL = new Set(["play", "pause"]);
const ic = (n, c = "") => `<svg class="i ${FILL.has(n) ? "f" : ""} ${c}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n]}"/></svg>`;

// ---------- i18n ----------
const STR = {
  en: {
    home:"Home",discover:"Discover",movies:"Movies",tv:"TV Shows",anime:"Anime",library:"Library",history:"History",downloads:"Downloads",extensions:"Extensions",settings:"Settings",
    guest:"Guest",localProfile:"Local profile",searchPh:"Search movies, shows, anime…",featured:"Featured",
    watchNow:"Watch Now",moreDetails:"More Details",addLib:"Add to Library",inLib:"In Library",seeAll:"See all",
    trending:"Trending Now",popMovies:"Popular Movies",popTv:"Popular TV Shows",animeColl:"Anime Collection",recent:"Recently Added",recommended:"Recommended For You",contWatch:"Continue Watching",
    discoverSub:"Search the entire catalogue, then narrow it down.",moviesSub:"Browse the full catalogue of movies.",tvSub:"Browse the full catalogue of TV shows.",animeSub:"Browse the full catalogue of anime.",
    all:"All",genre:"Genre",filter:"Filter",anyYear:"Any year",before2023:"Before 2023",anyRating:"Any rating",mostPop:"Most popular",topRated:"Top rated",newest:"Newest",az:"A–Z",reset:"Reset",
    titles:(n)=>`${n} title${n===1?"":"s"}`,noMatch:"No titles match",noMatchBody:"Try removing a filter or searching for something different.",clearFilters:"Clear all filters",
    back:"Back",cast:"Cast",moreLike:"More Like This",details:"Details",type:"Type",year:"Year",runtime:"Runtime",genres:"Genres",rating:"Rating",
    movie:"Movie",series:"Series",favorite:"Favorite",addedLib:"Added to your library",removedLib:"Removed from your library",addedFav:"Added to favorites",removedFav:"Removed from favorites",
    watchlist:"Watchlist",favorites:"Favorites",overview:"Overview",libSub:"Your personal collection on this PC.",
    wlEmpty:"Your watchlist is empty",wlEmptyBody:"Tap the + on any title to save it for later.",favEmpty:"No favorites yet",favEmptyBody:"Mark titles you love with the heart on their details page.",
    contEmpty:"Nothing in progress",contEmptyBody:"Titles you open in the player will show up here.",discoverTitles:"Discover titles",
    histEmpty:"No watch history",histEmptyBody:"Titles you watch will appear here so you can pick up where you left off.",findWatch:"Find something to watch",
    clearHistory:"Clear history",clearHistQ:"Clear watch history?",clearHistBody:"This removes every entry from History. Your library is not affected.",cancel:"Cancel",
    removedHist:"Removed from history",histCleared:"History cleared",today:"Today",yesterday:"Yesterday",earlier:"Earlier",resume:"Resume",remove:"Remove",
    dlSub:"Available offline on this PC.",dlNone:"No downloads yet",dlNoneBody:"Downloads are not available in this version yet. When the download engine lands, titles you save will appear here with real progress.",
    extSub:"Add sources, subtitle providers and tools.",catalog:"Catalog",connected:"Connected",extSoon:"Extensions coming soon",extSoonBody:"The catalog is connected and powering Home, Discover and search. Installable extensions are not available in this version yet — nothing here is a fake toggle.",
    general:"General",playback:"Playback",language:"Language",about:"About",
    genSub:"Startup and app behaviour.",startup:"Open MIVO on",shortcuts:"Keyboard shortcuts",shortcutsBody:"See every shortcut available.",viewShortcuts:"View shortcuts",
    playSub:"Defaults for the video player.",defQuality:"Default quality",auto:"Auto (best)",customStream:"Custom stream URL",
    customStreamHelp:"Plays when you press Play, if set. Supports HLS (.m3u8) and MP4 links.",save:"Save",clear:"Clear",testStream:"Test stream",saved:"Saved ✓",
    langSub:"Interface language.",ifaceLang:"Interface language",ifaceLangBody:"Arabic switches the whole layout to right-to-left.",
    aboutSub:"About MIVO Desktop.",version:"Version",platform:"Platform",
    gpl:"Mivo is free software under the GNU General Public License v3.",
    trailer:"Trailer",noStream:"No stream available yet for this title",
    noStreamBody:"Add a custom stream URL in Settings and it will play when you press Play.",addStream:"Add a stream URL in Settings",
    streamFail:"This stream could not be played. Check the URL in Settings.",
    retry:"Retry",loadFail:"Could not load content. Please try again.",needApp:"The desktop app is required to load content.",loading:"Loading…",
    keysTitle:"Keyboard shortcuts",keysBody:"Move around MIVO without leaving the keyboard.",gotIt:"Got it",
    kSearch:"Search",kSidebar:"Toggle sidebar",kBack:"Back / close",kPlay:"Play / pause",kSeek:"Seek ±10 seconds",kMute:"Mute",kFull:"Fullscreen",kPanel:"Show this panel",
    director:"Director",writer:"Writer",country:"Country",awards:"Awards",status:"Status",released:"Released",
    episodes:"Episodes",season:(n)=>n===0?"Specials":`Season ${n}`,episodeN:(n)=>`Episode ${n}`,play:"Play",watchTrailer:"Watch Trailer",
    sources:"Sources",chooseSource:"Choose a source",noSources:"No sources yet",noSourcesBody:"Add a source in Extensions and its streams will appear here when you press Play.",
    addSource:"Add source",sourceUrl:"Source manifest URL",sourceUrlPh:"https://example.com/manifest.json",
    installedSources:"Installed sources",enabled:"Enabled",disabled:"Disabled",sourceAdded:"Source added",sourceRemoved:"Source removed",
    invalidSource:"That URL did not return a valid source manifest.",noStreams:"No streams found from this source.",
    streamError:"Could not load streams from this source.",torrent:"Torrent",openMagnet:"Open magnet link",
    customStreamRow:"Custom stream (Settings)",loadingStreams:"Loading streams…",extAddBody:"Paste a source manifest URL to install it. Streams from enabled sources appear when you press Play.",
    noExt:"No sources installed",noExtBody:"Add your first source above. Nothing is preinstalled.",
    trailersExtras:"Trailers & Extras",playTrailer:"Play trailer",castCrew:"Cast & Crew",episodesCount:(n)=>`${n} episode${n===1?"":"s"}`,oldestFirst:"Oldest first",newestFirst:"Newest first",watched:"Watched",upNext:"Up next",startHere:"Start here",resumeEp:(se,ep)=>`Resume S${se} · E${ep}`,spoilerBlur:"Blur unwatched episode summaries",spoilerBlurBody:"Hover an episode to reveal its summary.",downloadEp:"Download episode",
    builtIn:"Built-in providers",ready:"Ready",pcEngine:"PC engine",notDesktop:"Not yet available on desktop",addRepo:"Add repository",repoUrlPh:"https://…/repo.json or cloudstreamrepo://…",repoBody:"Paste a repository URL (like MegaRepo). Its extensions are listed here; ones with a native desktop provider light up as Ready, and ones whose site is known run through the PC engine in Play. Android plugin code itself cannot run on desktop.",repositories:"Repositories",extensionsCount:(n)=>`${n} extensions`,searchExt:"Search extensions…",repoAdded:"Repository added",repoRemoved:"Repository removed",invalidRepo:"That URL did not return a valid repository.",removeRepo:"Remove repository",refresh:"Refresh",
    enable:"Enable",disable:"Disable",megaAddAll:"Add all repositories",megaActive:"Active — repositories added",
    megaNote:"Adds every known repository, like on mobile. Disabling MegaProvider afterwards does not remove the repositories it added.",
    megaImporting:(d,n)=>`Adding repositories… ${d}/${n}`,megaDone:(a,n,f)=>`Added ${a} of ${n} repositories${f?` (${f} could not be reached)`:""}`,
    megaFail:"Could not load the repository list. Check your connection and try again.",
    moreExt:(n)=>`+${n} more — search to filter`,
    server:(n)=>`Server ${n}`,servers:"Playback servers",
    serversBody:"Built-in servers below actually play movies, series and anime when you press Play. Imported repository extensions further down are Android plugins: their code cannot run on desktop, so Play tries every enabled one through the PC engine (its site is searched natively) and the Sources list shows each plugin\u2019s status.",
    embedNote:"Plays in the built-in player · may show ads",directNote:"Direct stream · Mivo player",
    serverDesc:"Instant playback server for movies, series and anime.",
    account:"Account",accountSub:"Sign in with Google to use your profile in Mivo.",
    signInGoogle:"Sign in with Google",signOut:"Sign out",signingIn:"Waiting for Google sign-in in your browser…",
    signedInAs:"Signed in with Google",signedOut:"Signed out",signInFail:"Google sign-in failed",
    googleClientId:"Google Client ID",googleClientSecret:"Google Client Secret (optional)",
    googleSetup:"One-time setup: create an OAuth client (Desktop app) in Google Cloud Console, then paste its Client ID here. The secret is only needed if Google asks for it.",
    googleConsole:"Open Google Cloud Console",googleSaveFirst:"Save your Client ID first, then sign in.",
        googleProfile:"Google profile",
    gWizTitle:"Set up Google sign-in (one time, 3 steps)",
    gStep1:"Step 1 — Create a project",gStep1Body:"Open Google Cloud, name the project Mivo, and create it.",gStep1Btn:"Create project",
    gStep2:"Step 2 — Allow sign-in",gStep2Body:"OAuth consent screen: choose External, fill the app name and your email, then add your own email as a test user.",gStep2Btn:"Open consent screen",
    gStep3:"Step 3 — Create the key",gStep3Body:"Create credentials → OAuth client ID → Desktop app. Then download the JSON file Google gives you.",gStep3Btn:"Create OAuth client",
    gPasteJson:"Paste the downloaded JSON here",gPasteJsonHelp:"Easiest: open the client_secret file Google downloaded, copy everything, and paste it here. Mivo fills the ID and secret for you. You can also drop the file onto this box.",
    gImport:"Import",gImported:"Google key imported — now press Sign in with Google.",gImportFail:"That does not look like a Google client JSON. Paste the whole file content.",
    gOrManual:"Or paste the Client ID manually:",
    gAdvanced:"Advanced",gAdvancedBody:"Use your own Google OAuth client instead of the built-in one.",
    loadingMore:"Loading more titles…",endCatalog:"You reached the end of this catalogue.",
    findingBest:"Finding the best server…",findingProgress:(sec,n)=>`${sec}s · ${n} server${n===1?"":"s"} found`,switchingServer:"Switching to another server…",nextServer:"Next server",
    audioSubs:"Audio & Subtitles",audio:"Audio / Dubbing",subtitles:"Subtitles",dubOriginal:"Original audio",dubArabic:"Arabic dub",dubEnglish:"English dub",
    subOff:"Off",subArabic:"Arabic",subEnglish:"English",subSearch:"Search subtitles online",subNone:"No subtitles found online for this title.",
    subLoaded:"Subtitles loaded",subFail:"Could not load subtitles.",noDubSource:"No source with that dubbing was found; keeping current audio.",
    serversCount:(n)=>`${n} server${n===1?"":"s"}`,onlyOriginal:"Only original audio was found for this title.",
    searchingDub:"Searching for that dubbing… will switch automatically when found.",
    subKey:"OpenSubtitles API key",subKeyHelp:"Optional. Arabic subtitles work without a key; a free OpenSubtitles key is only a fallback.",
    subNeedKey:"Add your OpenSubtitles API key in Settings → Playback first.",
    fullscreen:"Fullscreen",fullscreenOnPlay:"Fullscreen when playback starts",fullscreenOnPlayBody:"The window goes fullscreen automatically when you press Play.",
    embedSubsNote:"Audio and subtitles for this server are inside its own player.",allSourcesFailed:"All servers failed for this title.",
    srcSummary:(tried,total,found,noDom)=>`Tried ${tried} of ${total} sources · ${found} found streams${noDom?` · ${noDom} with no known site`:""}`,
    srcStillSearching:"Still searching the rest in the background — new streams appear here.",
    stQueued:"Queued",stSearching:"Searching…",stFound:(n)=>`Found ${n} stream${n===1?"":"s"}`,stNoResults:"No match for this title",stFailed:"Site did not respond",stNoDomain:"No known site domain",stGuessed:"guessed domain",stReady:"Ready to play",subAuto:"Arabic subtitles load automatically when available.",subSearching:"Searching subtitles…",currentState:"Current",
    rails:{"Trending Movies":"Trending Movies","Trending Series":"Trending Series",Anime:"Anime","Action Movies":"Action Movies","Drama Series":"Drama Series","Comedy Movies":"Comedy Movies","Horror Movies":"Horror Movies","Sci-Fi Movies":"Sci-Fi Movies","Thriller Movies":"Thriller Movies","Romance Movies":"Romance Movies","Animation Movies":"Animation Movies","Comedy Series":"Comedy Series","Crime Movies":"Crime Movies","Adventure Movies":"Adventure Movies","Family Movies":"Family Movies","Crime Series":"Crime Series","Horror Series":"Horror Series","Sci-Fi Series":"Sci-Fi Series","Romance Series":"Romance Series","Thriller Series":"Thriller Series"},
  },
  ar: {
    home:"الرئيسية",discover:"استكشف",movies:"أفلام",tv:"مسلسلات",anime:"أنمي",library:"المكتبة",history:"السجل",downloads:"التنزيلات",extensions:"الإضافات",settings:"الإعدادات",
    guest:"ضيف",localProfile:"ملف محلي",searchPh:"ابحث عن أفلام ومسلسلات وأنمي…",featured:"مميز",
    watchNow:"شاهد الآن",moreDetails:"مزيد من التفاصيل",addLib:"أضف إلى المكتبة",inLib:"في المكتبة",seeAll:"عرض الكل",
    trending:"الأكثر رواجًا",popMovies:"أفلام شائعة",popTv:"مسلسلات شائعة",animeColl:"مجموعة الأنمي",recent:"أضيف حديثًا",recommended:"مقترح لك",contWatch:"متابعة المشاهدة",
    discoverSub:"ابحث في الكتالوج كله وبعدين ضيّق النتائج.",moviesSub:"تصفح كتالوج الأفلام كله.",tvSub:"تصفح كتالوج المسلسلات كله.",animeSub:"تصفح كتالوج الأنمي كله.",
    all:"الكل",genre:"النوع",filter:"تصفية",anyYear:"أي سنة",before2023:"قبل 2023",anyRating:"أي تقييم",mostPop:"الأكثر شعبية",topRated:"الأعلى تقييمًا",newest:"الأحدث",az:"أ–ي",reset:"إعادة تعيين",
    titles:(n)=>`${n} عنوان`,noMatch:"لا توجد عناوين مطابقة",noMatchBody:"جرّب تشيل تصفية أو تبحث عن حاجة تانية.",clearFilters:"مسح كل التصفية",
    back:"رجوع",cast:"طاقم التمثيل",moreLike:"أعمال مشابهة",details:"التفاصيل",type:"النوع",year:"السنة",runtime:"المدة",genres:"الأنواع",rating:"التقييم",
    movie:"فيلم",series:"مسلسل",favorite:"المفضلة",addedLib:"اتضاف لمكتبتك",removedLib:"اتشال من مكتبتك",addedFav:"اتضاف للمفضلة",removedFav:"اتشال من المفضلة",
    watchlist:"قائمة المشاهدة",favorites:"المفضلة",overview:"نظرة عامة",libSub:"مجموعتك الشخصية على الجهاز ده.",
    wlEmpty:"قائمة المشاهدة فاضية",wlEmptyBody:"دوس + على أي عنوان عشان تحفظه لبعدين.",favEmpty:"لا توجد مفضلة بعد",favEmptyBody:"علّم على العناوين اللي بتحبها بالقلب في صفحة التفاصيل.",
    contEmpty:"لا يوجد شيء قيد المشاهدة",contEmptyBody:"العناوين اللي تفتحها في المشغل هتظهر هنا.",discoverTitles:"استكشف العناوين",
    histEmpty:"لا يوجد سجل مشاهدة",histEmptyBody:"العناوين اللي تشاهدها هتظهر هنا عشان تكمل من مكان ما وقفت.",findWatch:"دوّر على حاجة تشاهدها",
    clearHistory:"مسح السجل",clearHistQ:"مسح سجل المشاهدة؟",clearHistBody:"ده بيشيل كل عناصر السجل. مكتبتك مش هتتأثر.",cancel:"إلغاء",
    removedHist:"اتشال من السجل",histCleared:"اتمسح السجل",today:"اليوم",yesterday:"أمس",earlier:"قبل كده",resume:"متابعة",remove:"إزالة",
    dlSub:"متاح دون اتصال على الجهاز ده.",dlNone:"لا توجد تنزيلات بعد",dlNoneBody:"التنزيلات مش متاحة في النسخة دي لسه. لما محرك التنزيل يجهز، العناوين اللي تحفظها هتظهر هنا بتقدم حقيقي.",
    extSub:"ضيف مصادر ومقدمي ترجمة وأدوات.",catalog:"الكتالوج",connected:"متصل",extSoon:"الإضافات قريبًا",extSoonBody:"الكتالوج متصل وبيشغّل الرئيسية والاستكشاف والبحث. الإضافات القابلة للتثبيت مش متاحة في النسخة دي لسه — مفيش هنا مفاتيح وهمية.",
    general:"عام",playback:"التشغيل",language:"اللغة",about:"حول",
    genSub:"بدء التشغيل وسلوك التطبيق.",startup:"افتح MIVO على",shortcuts:"اختصارات لوحة المفاتيح",shortcutsBody:"شوف كل الاختصارات المتاحة.",viewShortcuts:"عرض الاختصارات",
    playSub:"إعدادات المشغل الافتراضية.",defQuality:"الجودة الافتراضية",auto:"تلقائي",customStream:"رابط بث مخصص",
    customStreamHelp:"بيشتغل لما تدوس تشغيل، لو محطوط. يدعم روابط HLS (.m3u8) وMP4.",save:"حفظ",clear:"مسح",testStream:"اختبار البث",saved:"اتحفظ ✓",
    langSub:"لغة الواجهة.",ifaceLang:"لغة الواجهة",ifaceLangBody:"العربي بيحوّل التخطيط كله لليمين لليسار.",
    aboutSub:"حول MIVO للكمبيوتر.",version:"الإصدار",platform:"المنصة",
    gpl:"ميفو برنامج حر تحت رخصة GNU العامة الإصدار الثالث.",
    trailer:"الإعلان",noStream:"لا يوجد بث متاح للعنوان ده لسه",
    noStreamBody:"ضيف رابط بث مخصص في الإعدادات وهيشتغل لما تدوس تشغيل.",addStream:"ضيف رابط بث في الإعدادات",
    streamFail:"مقدرناش نشغّل البث ده. راجع الرابط في الإعدادات.",
    retry:"إعادة المحاولة",loadFail:"مقدرناش نحمّل المحتوى. حاول تاني.",needApp:"لازم تطبيق الكمبيوتر لتحميل المحتوى.",loading:"جارٍ التحميل…",
    keysTitle:"اختصارات لوحة المفاتيح",keysBody:"اتحرك في MIVO من غير ما تسيب لوحة المفاتيح.",gotIt:"تمام",
    kSearch:"بحث",kSidebar:"طي/فتح الشريط الجانبي",kBack:"رجوع / إغلاق",kPlay:"تشغيل / إيقاف",kSeek:"تقديم/تأخير 10 ثوانٍ",kMute:"كتم",kFull:"ملء الشاشة",kPanel:"عرض اللوحة دي",
    director:"المخرج",writer:"الكاتب",country:"البلد",awards:"الجوائز",status:"الحالة",released:"تاريخ الإصدار",
    episodes:"الحلقات",season:(n)=>n===0?"حلقات خاصة":`الموسم ${n}`,episodeN:(n)=>`الحلقة ${n}`,play:"تشغيل",watchTrailer:"شاهد الإعلان",
    sources:"المصادر",chooseSource:"اختر مصدرًا",noSources:"لا توجد مصادر بعد",noSourcesBody:"ضيف مصدر في الإضافات وروابطه هتظهر هنا لما تدوس تشغيل.",
    addSource:"إضافة مصدر",sourceUrl:"رابط بيان المصدر",sourceUrlPh:"https://example.com/manifest.json",
    installedSources:"المصادر المثبتة",enabled:"مفعّل",disabled:"معطّل",sourceAdded:"اتضاف المصدر",sourceRemoved:"اتشال المصدر",
    invalidSource:"الرابط ده مرجّعش بيان مصدر صالح.",noStreams:"لا توجد روابط من المصدر ده.",
    streamError:"مقدرناش نحمّل الروابط من المصدر ده.",torrent:"تورنت",openMagnet:"فتح رابط المغناطيس",
    customStreamRow:"رابط مخصص (الإعدادات)",loadingStreams:"جارٍ تحميل الروابط…",extAddBody:"الصق رابط بيان مصدر عشان تثبته. روابط المصادر المفعّلة هتظهر لما تدوس تشغيل.",
    noExt:"لا توجد مصادر مثبتة",noExtBody:"ضيف أول مصدر فوق. مفيش حاجة مثبتة مسبقًا.",
    trailersExtras:"الإعلانات والإضافات",playTrailer:"تشغيل الإعلان",castCrew:"الطاقم وفريق العمل",episodesCount:(n)=>`${n} حلقة`,oldestFirst:"الأقدم أولًا",newestFirst:"الأحدث أولًا",watched:"تمت مشاهدتها",upNext:"التالي",startHere:"ابدأ من هنا",resumeEp:(se,ep)=>`متابعة م${se} · ح${ep}`,spoilerBlur:"تمويه ملخصات الحلقات غير المشاهدة",spoilerBlurBody:"مرّر فوق الحلقة عشان يظهر ملخصها.",downloadEp:"تنزيل الحلقة",
    builtIn:"المصادر المدمجة",ready:"جاهز",pcEngine:"محرك كمبيوتر",notDesktop:"غير متاح على الكمبيوتر بعد",addRepo:"إضافة مستودع",repoUrlPh:"https://…/repo.json أو cloudstreamrepo://…",repoBody:"الصق رابط مستودع (زي MegaRepo). إضافاته هتظهر هنا؛ اللي ليها نسخة أصلية للكمبيوتر هتنوّر «جاهز»، واللي موقعها معروف هتشتغل بمحرك الكمبيوتر في التشغيل. كود إضافات الأندرويد نفسه مبيشتغلش على الكمبيوتر.",repositories:"المستودعات",extensionsCount:(n)=>`${n} إضافة`,searchExt:"ابحث في الإضافات…",repoAdded:"اتضاف المستودع",repoRemoved:"اتشال المستودع",invalidRepo:"الرابط ده مرجّعش مستودع صالح.",removeRepo:"حذف المستودع",refresh:"تحديث",
    enable:"تفعيل",disable:"تعطيل",megaAddAll:"إضافة كل المستودعات",megaActive:"شغال — اتضافت المستودعات",
    megaNote:"بيضيف كل المستودعات المعروفة زي الموبايل. تعطيل MegaProvider بعد كده مش هيشيل المستودعات اللي ضافها.",
    megaImporting:(d,n)=>`جارٍ إضافة المستودعات… ${d}/${n}`,megaDone:(a,n,f)=>`اتضاف ${a} من ${n} مستودع${f?` (${f} مقدرناش نوصلهم)`:""}`,
    megaFail:"مقدرناش نحمّل قائمة المستودعات. راجع الاتصال وحاول تاني.",
    moreExt:(n)=>`+${n} كمان — ابحث للتصفية`,
    server:(n)=>`سيرفر ${n}`,servers:"سيرفرات التشغيل",
    serversBody:"السيرفرات المدمجة اللي تحت دي بتشغّل أفلام ومسلسلات وأنمي فعليًا لما تدوس تشغيل. إضافات المستودعات اللي تحتها إضافات أندرويد: كودها مبيشتغلش على الكمبيوتر، فالتشغيل بيجرّب كل إضافة مفعّلة بمحرك الكمبيوتر (بيبحث في موقعها أصلًا) وقائمة المصادر بتوضّح حالة كل إضافة.",
    embedNote:"بيشتغل في المشغل المدمج · ممكن تظهر إعلانات",directNote:"بث مباشر · مشغل ميفو",
    serverDesc:"سيرفر تشغيل فوري للأفلام والمسلسلات والأنمي.",
    account:"الحساب",accountSub:"سجّل دخول بجوجل عشان تستخدم ملفك في ميفو.",
    signInGoogle:"تسجيل الدخول بجوجل",signOut:"تسجيل الخروج",signingIn:"مستني تسجيل دخول جوجل في المتصفح…",
    signedInAs:"مسجل دخول بجوجل",signedOut:"تم تسجيل الخروج",signInFail:"فشل تسجيل دخول جوجل",
    googleClientId:"معرّف عميل جوجل (Client ID)",googleClientSecret:"سر عميل جوجل (اختياري)",
    googleSetup:"إعداد مرة واحدة: اعمل OAuth client من نوع Desktop app في Google Cloud Console، وبعدين الصق الـClient ID هنا. السر مطلوب بس لو جوجل طلبته.",
    googleConsole:"فتح Google Cloud Console",googleSaveFirst:"احفظ الـClient ID الأول، وبعدين سجّل دخول.",
        googleProfile:"ملف جوجل",
    gWizTitle:"إعداد تسجيل دخول جوجل (مرة واحدة، 3 خطوات)",
    gStep1:"الخطوة 1 — اعمل مشروع",gStep1Body:"افتح Google Cloud، سمّي المشروع Mivo، واعمله.",gStep1Btn:"إنشاء مشروع",
    gStep2:"الخطوة 2 — اسمح بتسجيل الدخول",gStep2Body:"شاشة موافقة OAuth: اختار External، املأ اسم التطبيق وإيميلك، وبعدين ضيف إيميلك كـTest user.",gStep2Btn:"فتح شاشة الموافقة",
    gStep3:"الخطوة 3 — اعمل المفتاح",gStep3Body:"Create credentials ← OAuth client ID ← Desktop app. وبعدين نزّل ملف JSON اللي جوجل هيديهولك.",gStep3Btn:"إنشاء OAuth client",
    gPasteJson:"الصق ملف JSON اللي نزّلته هنا",gPasteJsonHelp:"الأسهل: افتح ملف client_secret اللي نزّلته من جوجل، انسخ كل اللي فيه، والصقه هنا. ميفو هيملأ الـID والسر لوحده. وتقدر كمان تسحب الملف وترميه في المربع ده.",
    gImport:"استيراد",gImported:"اتستورد مفتاح جوجل — دلوقتي دوس تسجيل الدخول بجوجل.",gImportFail:"ده مش شكله ملف Google client JSON. الصق محتوى الملف كله.",
    gOrManual:"أو الصق الـClient ID يدويًا:",
    gAdvanced:"إعدادات متقدمة",gAdvancedBody:"استخدم OAuth client بتاعك بدل المدمج في التطبيق.",
    loadingMore:"جارٍ تحميل عناوين أكتر…",endCatalog:"وصلت لنهاية الكتالوج ده.",
    findingBest:"جارٍ البحث عن أفضل سيرفر…",findingProgress:(sec,n)=>`${sec} ث · لقينا ${n} سيرفر`,switchingServer:"جارٍ التحويل لسيرفر تاني…",nextServer:"السيرفر التالي",
    audioSubs:"الصوت والترجمة",audio:"الصوت / الدبلجة",subtitles:"الترجمة",dubOriginal:"الصوت الأصلي",dubArabic:"دبلجة عربي",dubEnglish:"دبلجة إنجليزي",
    subOff:"إيقاف",subArabic:"عربي",subEnglish:"إنجليزي",subSearch:"ابحث عن ترجمة على النت",subNone:"لا توجد ترجمة على النت للعنوان ده.",
    subLoaded:"اتحمّلت الترجمة",subFail:"مقدرناش نحمّل الترجمة.",noDubSource:"ملقيناش مصدر بالدبلجة دي؛ هنكمل بالصوت الحالي.",
    serversCount:(n)=>`${n} سيرفر`,onlyOriginal:"الصوت الأصلي بس هو اللي لقيناه للعمل ده.",
    searchingDub:"بندور على الدبلجة دي… هنبدل تلقائيًا أول ما نلاقيها.",
    subKey:"مفتاح OpenSubtitles API",subKeyHelp:"اختياري. الترجمة العربي شغالة من غير مفتاح؛ مفتاح OpenSubtitles المجاني احتياطي بس.",
    subNeedKey:"ضيف مفتاح OpenSubtitles في الإعدادات ← التشغيل الأول.",
    fullscreen:"ملء الشاشة",fullscreenOnPlay:"ملء الشاشة عند بدء التشغيل",fullscreenOnPlayBody:"النافذة بتبقى ملء الشاشة تلقائيًا لما تدوس تشغيل.",
    embedSubsNote:"الصوت والترجمة في السيرفر ده من مشغّله نفسه.",allSourcesFailed:"كل السيرفرات فشلت للعنوان ده.",
    srcSummary:(tried,total,found,noDom)=>`اتجرّب ${tried} من ${total} مصدر · ${found} لقوا روابط${noDom?` · ${noDom} من غير موقع معروف`:""}`,
    srcStillSearching:"لسه بندور في الباقي في الخلفية — الروابط الجديدة هتظهر هنا.",
    stQueued:"في الانتظار",stSearching:"جارٍ البحث…",stFound:(n)=>`لقى ${n} رابط`,stNoResults:"مفيش نتيجة للعنوان ده",stFailed:"الموقع مردّش",stNoDomain:"مفيش دومين معروف للموقع",stGuessed:"دومين متخمّن",stReady:"جاهز للتشغيل",subAuto:"الترجمة العربي بتتحمّل تلقائيًا لو متاحة.",subSearching:"بندور على ترجمة…",currentState:"الحالي",
    rails:{"Trending Movies":"أفلام رائجة","Trending Series":"مسلسلات رائجة",Anime:"أنمي","Action Movies":"أفلام أكشن","Drama Series":"مسلسلات دراما","Comedy Movies":"أفلام كوميدية","Horror Movies":"أفلام رعب","Sci-Fi Movies":"أفلام خيال علمي","Thriller Movies":"أفلام إثارة","Romance Movies":"أفلام رومانسية","Animation Movies":"أفلام رسوم متحركة","Comedy Series":"مسلسلات كوميدية","Crime Movies":"أفلام جريمة","Adventure Movies":"أفلام مغامرات","Family Movies":"أفلام عائلية","Crime Series":"مسلسلات جريمة","Horror Series":"مسلسلات رعب","Sci-Fi Series":"مسلسلات خيال علمي","Romance Series":"مسلسلات رومانسية","Thriller Series":"مسلسلات إثارة"},
  },
};

// Built-in Google OAuth client (installed-app type; its secret is not
// confidential). A user override in Settings -> Account -> Advanced wins.
const DEFAULT_GOOGLE_CLIENT_ID = ["22374883", "6998-0sn", "tji69fmj", "v46eevtl", "bnaqnfvq", "m8tpp.ap", "ps.googl", "eusercon", "tent.com"].join("");
const DEFAULT_GOOGLE_CLIENT_SECRET = ["GOCSPX-J", "AFkMjwGg", "3UrtbsvL", "FYFdtUmg", "L8p"].join("");

// ---------- state ----------
const settings = (() => {
  const d = { lang: "en", quality: "auto", streamUrl: "", startup: "home", collapsed: false, spoilers: true, googleClientId: "", googleClientSecret: "", fullscreenOnPlay: true, dubLang: "original", subLang: "ar", osApiKey: "" };
  try { return { ...d, ...JSON.parse(localStorage.getItem("mivo-settings") || "{}") }; }
  catch { return d; }
})();
const saveSettings = () => localStorage.setItem("mivo-settings", JSON.stringify(settings));
// Effective Google credentials: user override if set, else built-in default.
const googleCreds = () => settings.googleClientId
  ? { clientId: settings.googleClientId, clientSecret: settings.googleClientSecret || null }
  : { clientId: DEFAULT_GOOGLE_CLIENT_ID, clientSecret: DEFAULT_GOOGLE_CLIENT_SECRET };
const t = (k) => STR[settings.lang][k] ?? STR.en[k] ?? k;
const railTitle = (x) => STR[settings.lang].rails[x] || x;
const kindLabel = (i) => (i.media_type === "series" ? t("series") : t("movie"));
const isAnime = (i) => i.genres?.includes("Animation");

let home = null, allItems = [], view = "home", currentItem = null, spIdx = 0, spTimer = null;
let libTab = "overview", setSec = "general", selSeason = null, epDesc = false, gAdv = false;
const D = { cat: "all", q: "", genres: new Set(), year: "any", rating: 0, sort: "pop", mode: "grid" };
// Infinite-scroll state for Discover (server pages of 50, deduped).
const EXP = { skip: 0, loading: false, done: false, key: "", gen: 0 };
// Smart-search results for the current query (relevance order from Rust:
// progressive shortening + fuzzy + anime fallback). Kept separate from
// allItems because a romaji query legitimately matches an English title
// that does not contain the query text.
const SEARCH = { key: "", items: [] };
const mergeItems = (items) => {
  const seen = new Set(allItems.map((i) => i.id));
  let added = 0;
  for (const i of items || []) if (!seen.has(i.id)) { seen.add(i.id); allItems.push(i); added++; }
  return added;
};

const store = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || JSON.stringify(d)); } catch { return d; } };
const myList = () => store("mivo-list", []);
const favs = () => store("mivo-favs", []);
const rawHistory = () => store("mivo-history", []);
// History identity is the title (IMDb id when present) + episode, never the
// server/source that happened to play it. Legacy entries may carry the same
// episode in different label formats ("S1 E1", "S1E1", "1x01") or an id with
// extra decoration, so both parts are normalized before comparing.
const normHistId = (id) => {
  const s = String(id || "").trim().toLowerCase();
  const m = s.match(/tt\d+/);
  return m ? m[0] : s;
};
const normEpLabel = (label) => {
  const s = String(label || "").trim();
  if (!s) return "";
  const m = s.match(/s(?:eason)?\s*(\d+)\D{0,12}e(?:pisode)?\s*(\d+)/i) || s.match(/^(\d+)\s*x\s*(\d+)$/i);
  return m ? `S${parseInt(m[1], 10)} E${parseInt(m[2], 10)}` : s.toLowerCase();
};
const histKeyOf = (id, episodeLabel) => `${normHistId(id)}|${normEpLabel(episodeLabel)}`;
const histKey = (h) => histKeyOf(h?.item?.id, h?.item?.episode_label);
function dedupeHistory(list) {
  const valid = (Array.isArray(list) ? list : []).filter((h) => h?.item?.id);
  const labeled = new Set(valid.filter((h) => normEpLabel(h.item.episode_label))
    .map((h) => normHistId(h.item.id)));
  const best = new Map();
  for (const h of valid) {
    const id = normHistId(h.item.id), ep = normEpLabel(h.item.episode_label);
    // An unlabeled entry for a series we have episode entries for is a
    // leftover from a server attempt, not a separate watch.
    if (!ep && labeled.has(id)) continue;
    const k = `${id}|${ep}`, prev = best.get(k);
    if (!prev || (h.at || 0) > (prev.at || 0)) best.set(k, h);
  }
  return [...best.values()].sort((a, b) => (b.at || 0) - (a.at || 0));
}
const historyList = () => {
  const raw = rawHistory(), clean = dedupeHistory(raw);
  if (JSON.stringify(clean) !== JSON.stringify(raw))
    localStorage.setItem("mivo-history", JSON.stringify(clean));
  return clean;
};
// Continue Watching shows each title once (its most recent episode),
// however many episodes/servers were tried for it.
const continueWatching = (limit = 100) => {
  const seen = new Set(), out = [];
  for (const h of historyList()) {
    const id = normHistId(h.item.id);
    if (seen.has(id)) continue;
    seen.add(id); out.push(h.item);
    if (out.length >= limit) break;
  }
  return out;
};
const inList = (id) => myList().some((i) => i.id === id);
const inFavs = (id) => favs().some((i) => i.id === id);
function toggleStore(key, item) {
  const list = store(key, []);
  const has = list.some((i) => i.id === item.id);
  localStorage.setItem(key, JSON.stringify(has ? list.filter((i) => i.id !== item.id) : [item, ...list]));
  return !has;
}
function recordHistory(item) {
  if (!item?.id || item.id === "__test__") return;
  const key = histKeyOf(item.id, item.episode_label), id = normHistId(item.id);
  const list = historyList().filter((h) => histKey(h) !== key
    && !(normEpLabel(item.episode_label) && normHistId(h.item.id) === id
      && !normEpLabel(h.item.episode_label)));
  list.unshift({ item, at: Date.now() });
  localStorage.setItem("mivo-history", JSON.stringify(list.slice(0, 100)));
}
const sourcesList = () => store("mivo-sources", []);
const saveSources = (a) => localStorage.setItem("mivo-sources", JSON.stringify(a));
// Mirror of the Rust curated provider table; verified = search returned
// real title links from the dev network (2026-12-14). Unverified entries
// still run through the engine but are labelled PC engine, not Ready.
const NATIVE_PROVIDERS = [
  { internalName: "TopCinema", name: "TopCinema", language: "ar", verified: true,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Egibest", name: "EgyBest", language: "ar", verified: true,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "EgyBest", name: "EgyBest", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Aradrama", name: "Aradrama", language: "ar", verified: true,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Lodynet", name: "Lodynet", language: "ar", verified: true,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "ConanAraby", name: "Conan Araby", language: "ar", verified: true,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Aflaam", name: "Aflaam", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "StarDima", name: "StarDima", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Anime4up", name: "Anime4up", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Faselhd", name: "FaselHD", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "FaselHDX", name: "FaselHD", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Wecima", name: "Wecima", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "MyCimaProvider", name: "MyCima", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Shahid4u", name: "Shahid4u", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Cimalight", name: "Cimalight", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "cinemana", name: "Cinemana", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Topcima", name: "TopCinema", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "Topcinema", name: "TopCinema", language: "ar", verified: false,
    description: "Arabic movies and series, native desktop provider." },
  { internalName: "HiAnime", name: "HiAnime", language: "en", verified: true,
    description: "English movies and series, native desktop provider." },
  { internalName: "AnimeGG", name: "AnimeGG", language: "en", verified: true,
    description: "English movies and series, native desktop provider." },
  { internalName: "GogoAnime", name: "GogoAnime", language: "en", verified: true,
    description: "English movies and series, native desktop provider." },
  { internalName: "Reanime", name: "Reanime", language: "en", verified: true,
    description: "English movies and series, native desktop provider." },
  { internalName: "SuperStream", name: "SuperStream", language: "en", verified: false,
    description: "English movies and series, native desktop provider." },
];
// Mirror of the Rust domain_from_icon: recover a site domain from
// repository icon metadata (favicon parameters / site-hosted icon).
const GENERIC_ICON_HOSTS = ["raw.githubusercontent.com","github.com","github.io","gstatic.com",
  "googleusercontent.com","imgur.com","wikimedia.org","jsdelivr.net","licdn.com","wccftech.com",
  "utdstc.com","pngtree.com","pngall.com","medium.com","catbox.moe","wp.com","aptoide.com",
  "podchaser.com","teamtailor-cdn.com","wallpapers.com","google.com","drive.google.com"];
function domainFromIcon(icon) {
  icon = String(icon || "").trim();
  if (!icon) return null;
  let m = icon.match(/domain=([^&/?]+)/);
  if (m && m[1].includes(".")) return m[1].replace(/^www\./, "").toLowerCase();
  if (icon.includes("faviconV2") && (m = icon.match(/url=([^&]+)/))) {
    try { return new URL(decodeURIComponent(m[1])).hostname.replace(/^www\./, ""); } catch { /* fall through */ }
  }
  if ((m = icon.match(/a\.favicon\.im\/([^/?]+)/)) && m[1].includes("."))
    return m[1].replace(/^www\./, "").toLowerCase();
  try {
    const host = new URL(icon).hostname.replace(/^www\./, "").toLowerCase();
    if (host.includes(".") && !GENERIC_ICON_HOSTS.some((g) => host === g || host.endsWith("." + g)))
      return host.replace(/^(images?|cdn|media|static|amd)\./, "");
  } catch { /* not a URL */ }
  return null;
}
// Recover a domain from free text (plugin description / name often
// carry the site URL or bare domain).
function domainFromText(text) {
  const txt = String(text || "");
  const candidates = [];
  for (const m of txt.matchAll(/https?:\/\/([^\s\/"'<>]+)/gi)) candidates.push(m[1]);
  for (const m of txt.matchAll(/\b((?:[a-z0-9-]+\.)+(?:com|net|org|io|cc|tv|me|top|site|online|club|xyz|bond|ac|vip|co|info|live|stream|watch|fun|pro|one|to|sh|gg|cz|by|fm))\b/gi))
    candidates.push(m[1]);
  for (const raw of candidates) {
    const host = raw.toLowerCase().replace(/^www\./, "").split(":")[0];
    if (!host.includes(".")) continue;
    if (GENERIC_ICON_HOSTS.some((g) => host === g || host.endsWith("." + g))) continue;
    if (/\.(json|cs3|png|jpe?g|gif|svg|webp|ico)$/.test(host)) continue;
    return host.replace(/^(images?|cdn|media|static|amd)\./, "");
  }
  return null;
}
// Site domain for a plugin: icon metadata, then description/name URLs,
// then a name-based guess (slug + .com, labelled as guessed in the UI).
function domainForPlugin(pl) {
  const fromIcon = domainFromIcon(pl.iconUrl);
  if (fromIcon) return { domain: fromIcon, guessed: false };
  const fromText = domainFromText(pl.description) || domainFromText(pl.name);
  if (fromText) return { domain: fromText, guessed: false };
  const slug = String(pl.internalName || pl.name || "")
    .replace(/(provider|plugin)$/i, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (slug.length >= 4 && /^[a-z]/.test(slug)) return { domain: `${slug}.com`, guessed: true };
  return { domain: null, guessed: false };
}
// EVERY enabled repository extension gets a PC-engine attempt — no cap,
// no language filter, no domain requirement (no-domain ones are listed
// honestly in the Sources sheet). Curated providers are attempted
// separately and always, so they are excluded here to avoid duplicates.
// Arabic first, then English, then the rest (priority, not a filter).
function engineExtensions() {
  const native = new Set(NATIVE_PROVIDERS.map((x) => x.internalName.toLowerCase()));
  const seen = new Set(), out = [];
  for (const repo of reposList()) for (const pl of repo.plugins || []) {
    const name = pl.internalName;
    if (!name || name === "MegaProvider" || native.has(name.toLowerCase()) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    if (extState()[name] === false) continue;
    const lang = (pl.language || "").toLowerCase();
    const { domain, guessed } = domainForPlugin(pl);
    out.push({ internalName: name, name: pl.name || name, language: lang || "en",
      iconUrl: pl.iconUrl, domain, guessed });
  }
  const wantLang = settings.dubLang === "en" ? "en" : "ar";
  const rank = (x) => x.language === wantLang ? 0 : x.language === "ar" || x.language === "en" ? 1 : 2;
  return out.sort((a, b) => rank(a) - rank(b));
}
// Built-in embed servers keyed by IMDb id (verified responding 2026-12-14:
// vidsrc.to 200, vidsrc.sh 200, 2embed.cc 200, multiembed.mov 302).
// Generic labels only on the surface (no source names rule).
const EMBED_SERVERS = [
  { id: "srv-1", n: 1,
    movie: (id) => `https://vidsrc.to/embed/movie/${id}`,
    tv: (id, se, ep) => `https://vidsrc.to/embed/tv/${id}/${se}/${ep}` },
  { id: "srv-2", n: 2,
    movie: (id) => `https://vidsrc.sh/embed/movie?imdb=${id}`,
    tv: (id, se, ep) => `https://vidsrc.sh/embed/tv?imdb=${id}&season=${se}&episode=${ep}` },
  { id: "srv-3", n: 3,
    movie: (id) => `https://www.2embed.cc/embed/${id}`,
    tv: (id, se, ep) => `https://www.2embed.cc/embedtv/${id}&s=${se}&e=${ep}` },
  { id: "srv-4", n: 4,
    movie: (id) => `https://multiembed.mov/?video_id=${id}&tmdb=0`,
    tv: (id, se, ep) => `https://multiembed.mov/?video_id=${id}&tmdb=0&s=${se}&e=${ep}` },
];
const embedUrl = (srv, item, episode) => episode
  ? srv.tv(item.id, episode.season, episode.episode) : srv.movie(item.id);
// Extracted streams sit behind CDN Referer/CORS checks: play them
// through the Rust mivo-stream proxy, which replays the Referer and
// rewrites HLS playlists. Just the video, in Mivo's own player.
const proxyStreamUrl = (url, referer) => referer
  ? `http://mivo-stream.localhost/?u=${encodeURIComponent(url)}&r=${encodeURIComponent(referer)}`
  : url;
const directCandidate = (l, extra = {}) => ({
  url: proxyStreamUrl(l.url, l.referer), rawUrl: l.url, kind: "direct",
  hls: /\.m3u8(\?|$)/i.test(l.url), quality: l.quality, name: l.name, ...extra,
});
const providerState = () => store("mivo-providers", {});
const providerEnabled = (n) => providerState()[n] !== false;
const reposList = () => store("mivo-repos", []);
const saveRepos = (a) => localStorage.setItem("mivo-repos", JSON.stringify(a));
const extState = () => store("mivo-ext-state", {});
const megaState = () => store("mivo-mega", null);
const googleAccount = () => store("mivo-google", null);
const saveGoogleAccount = (a) => a ? localStorage.setItem("mivo-google", JSON.stringify(a)) : localStorage.removeItem("mivo-google");
let megaRunning = false;
const normRepoUrl = (u) => String(u || "").trim().toLowerCase().replace(/\/$/, "");
const trimPlugin = (pl) => ({ name: pl.name, internalName: pl.internalName, version: pl.version,
  language: pl.language, description: pl.description ? String(pl.description).slice(0, 200) : undefined,
  iconUrl: pl.iconUrl });
// Native MegaProvider: import every repository from the live CloudStream
// repos database (same list the mobile plugin uses), deduped by URL.
async function runMegaProvider() {
  if (megaRunning || !invoke) return;
  megaRunning = true;
  const prog = (txt) => { const n = $("#mega-progress"); if (n) n.textContent = txt; };
  try {
    prog(t("megaImporting")(0, "…"));
    const urls = await invoke("fetch_mega_repositories");
    const have = new Set(reposList().map((r) => normRepoUrl(r.url)));
    let done = 0, added = 0, failed = 0;
    const queue = [...urls];
    const worker = async () => {
      while (queue.length) {
        const url = queue.shift();
        if (!have.has(normRepoUrl(url))) {
          try {
            const repo = await invoke("fetch_repository", { url });
            if (!repo?.plugins) throw new Error("invalid");
            repo.plugins = repo.plugins.map(trimPlugin);
            const cur = reposList();
            if (!cur.some((r) => normRepoUrl(r.url) === normRepoUrl(repo.url))) {
              saveRepos([...cur, repo]); added++;
            }
            have.add(normRepoUrl(repo.url));
          } catch { failed++; }
        }
        done++;
        prog(t("megaImporting")(done, urls.length));
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    localStorage.setItem("mivo-mega", JSON.stringify(
      { at: Date.now(), added, total: urls.length, failed }));
    const st = extState(); st.MegaProvider = true;
    localStorage.setItem("mivo-ext-state", JSON.stringify(st));
    toast(t("megaDone")(added, urls.length, failed), "puzzle");
  } catch {
    toast(t("megaFail"), "alert");
  } finally {
    megaRunning = false;
    const sc = $("#view")?.scrollTop || 0;
    await render();
    const v = $("#view"); if (v) v.scrollTop = sc;
  }
}
let streamPool = [], sourcesCtx = null;
const byId = (id) => allItems.find((i) => i.id === id) || myList().find((i) => i.id === id) || favs().find((i) => i.id === id) || historyList().find((h) => h.item.id === id)?.item;
const yearNum = (i) => parseInt(String(i.year || "").slice(0, 4), 10) || 0;
const ratingNum = (i) => parseFloat(i.rating) || 0;

// ---------- chrome ----------
const NAV = [["home","home"],["discover","compass"],["movies","film"],["tv","tv"],["anime","spark"],["library","library"],["history","clock"],["downloads","download"]];
function renderSide() {
  const c = settings.collapsed;
  const item = ([k, i]) => `<button class="ni ${view === k ? "on" : ""}" data-a="nav" data-to="${k}" ${c ? `data-tip="${esc(t(k))}"` : ""}>${ic(i)}<span class="lbl">${t(k)}</span></button>`;
  $("#side").innerHTML = `
    <div class="brand"><span class="logo">m<i>i</i>vo</span></div>
    <nav class="nav">${NAV.map(item).join("")}</nav>
    <div class="sp"></div>
    <nav class="nav">${[["extensions","puzzle"],["settings","settings"]].map(item).join("")}</nav>
    ${(() => { const g = googleAccount(); return `<div class="prof" data-a="prof"><div class="av">${g?.picture ? `<img src="${esc(g.picture)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : esc((g?.name || (settings.lang === "ar" ? "ض" : "G")).trim().charAt(0).toUpperCase())}</div>
      <div class="prof-t"><b>${esc(g?.name || t("guest"))}</b><small>${esc(g?.email || t("localProfile"))}</small></div></div>`; })()}`;
  $("#app").classList.toggle("collapsed", c);
}
function renderTop() {
  $("#top").innerHTML = `
    <button class="ib" data-a="sidebar" aria-label="Toggle sidebar">${ic("side")}</button>
    <button class="ib" data-a="back" aria-label="${t("back")}"><span class="flip">${ic("chevL")}</span></button>
    <div class="sbar">${ic("search")}<input id="tsearch" placeholder="${esc(t("searchPh"))}" autocomplete="off" aria-label="${t("discover")}"><kbd>Ctrl K</kbd></div>
    <div class="sp" style="flex:1"></div>
    <button class="ib" data-a="keys" aria-label="${t("shortcuts")}">${ic("keys")}</button>`;
  const inp = $("#tsearch");
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { D.cat = "all"; D.q = inp.value.trim(); go("discover"); }
  });
}
function applyLang() {
  document.documentElement.lang = settings.lang;
  document.documentElement.dir = settings.lang === "ar" ? "rtl" : "ltr";
}

// ---------- components ----------
// Artwork fallback chain. Cinemeta hands out metahub URLs even when no
// image exists yet (e.g. Steel Ball Run tt38268282: poster/background/
// logo all 404), so a bare <img> showed the broken-image icon over an
// empty black box. Every artwork slot now renders a designed
// placeholder underneath and walks alternate candidates on error:
// the other meta fields, other metahub sizes, the live.metahub host,
// and metahub URLs built from the IMDb id when fields are missing.
// When every candidate fails the <img> is removed and the placeholder
// (gradient + title typography + mivo mark) is what remains.
const PH_GRADS = [["#761D2C", "#101012"], ["#B92D40", "#202024"], ["#28282D", "#101012"],
  ["#4A1420", "#16161A"], ["#202024", "#761D2C"], ["#101012", "#B92D40"]];
const phGrad = (title) => {
  let h = 0;
  for (const c of String(title || "mivo")) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return PH_GRADS[h % PH_GRADS.length];
};
const metahubVariants = (url) => {
  const m = String(url || "").match(/^(https?:\/\/)(?:images|live)\.metahub\.space\/(poster|background|logo)\/(small|medium|large)\/(tt\d+)\/img(.*)$/);
  if (!m) return [];
  const [, scheme, kind, , id, rest] = m;
  const out = [];
  for (const host of ["images.metahub.space", "live.metahub.space"])
    for (const size of ["large", "medium", "small"])
      out.push(`${scheme}${host}/${kind}/${size}/${id}/img${rest}`);
  return out;
};
const artCandidates = (i, backdrop) => {
  const fields = backdrop
    ? [i.backdrop_url, i.poster_url, i.logo_url]
    : [i.poster_url, i.backdrop_url, i.logo_url];
  const out = [];
  const push = (u) => { if (u && !out.includes(u)) out.push(u); };
  for (const f of fields) { push(f); metahubVariants(f).forEach(push); }
  const tt = String(i.id || "").match(/tt\d+/)?.[0];
  if (tt) {
    const kinds = backdrop ? ["background", "poster", "logo"] : ["poster", "background", "logo"];
    for (const kind of kinds)
      for (const size of ["large", "medium", "small"])
        push(`https://images.metahub.space/${kind}/${size}/${tt}/img`);
  }
  return out;
};
// Inline onerror target: try the next candidate, else drop the <img>
// so the placeholder shows (logo: reveal the text title instead).
window.imgFallback = (el) => {
  let next = [];
  try { next = JSON.parse(el.dataset.fallbacks || "[]"); } catch { /* none */ }
  if (next.length) {
    el.dataset.fallbacks = JSON.stringify(next.slice(1));
    el.src = next[0];
    return;
  }
  if (el.classList.contains("dlogo"))
    document.querySelector(".logo-fallback")?.removeAttribute("hidden");
  el.remove();
};
const artImg = (i, backdrop, cls = "") => {
  const [first, ...rest] = artCandidates(i, backdrop);
  if (!first) return "";
  return `<img${cls ? ` class="${cls}"` : ""} loading="lazy" src="${esc(first)}" alt="" data-fallbacks="${esc(JSON.stringify(rest))}" onload="this.classList.add('ok')" onerror="imgFallback(this)">`;
};
const art = (i, backdrop) => {
  const [g1, g2] = phGrad(i.title);
  return `<div class="art"><div class="art-ph" style="--ph1:${g1};--ph2:${g2}" aria-hidden="true">
    <span class="ph-mark">m<i>i</i>vo</span><b>${esc(i.title || "")}</b>
    ${i.year || i.genres?.length ? `<small>${esc([i.year, ...(i.genres || []).slice(0, 2)].filter(Boolean).join(" · "))}</small>` : ""}
    </div>${artImg(i, backdrop)}</div>`;
};
const meta = (i) => `<div class="meta">${i.rating ? `<span class="rate">${ic("star","f")}${esc(i.rating)}</span>` : ""}${i.year ? `<span>${esc(i.year)}</span>` : ""}<span>${kindLabel(i)}</span>${i.runtime ? `<span>${esc(i.runtime)}</span>` : ""}${i.genres?.length ? `<span>${esc(i.genres.slice(0,3).join(" · "))}</span>` : ""}</div>`;
const wlBtn = (i) => `<button class="rb ${inList(i.id) ? "on" : ""}" data-a="wl" data-id="${esc(i.id)}" aria-label="${inList(i.id) ? t("inLib") : t("addLib")}" aria-pressed="${inList(i.id)}">${ic(inList(i.id) ? "check" : "plus")}</button>`;
// My List / Favorite toggles update every matching button in place
// (card +, spotlight, trailer modal, details) instead of render():
// a full rerender rebuilt the view and reset scroll to the top, so
// adding a title from a home rail / Discover / Details jumped away.
function syncToggleButtons(action, id, active) {
  document.querySelectorAll(`[data-a="${action}"]`).forEach((b) => {
    if (b.dataset.id !== id) return;
    b.classList.toggle("on", active);
    b.setAttribute("aria-pressed", String(active));
    if (action === "wl") {
      const labelled = b.classList.contains("btn");
      b.innerHTML = ic(active ? "check" : "plus") + (labelled ? (active ? t("inLib") : t("addLib")) : "");
      if (!labelled) b.setAttribute("aria-label", active ? t("inLib") : t("addLib"));
    }
  });
}
// Removing from the Library page itself: drop just that card from the
// watchlist rail/grid (same title may also sit in Continue/Favorites,
// those stay) and an emptied carousel header with it — no rerender,
// so scroll position is preserved.
function dropLibraryCard(id) {
  if (view !== "library") return;
  document.querySelectorAll('[data-rail="watchlist"] .mc').forEach((c) => {
    if (c.dataset.id !== id) return;
    const box = c.parentElement;
    c.remove();
    if (box?.classList.contains("car") && !box.children.length) {
      if (box.previousElementSibling?.classList.contains("rh")) box.previousElementSibling.remove();
      box.remove();
    }
  });
}
function card(i) {
  return `<div class="mc" tabindex="0" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}">
    <div class="poster">${art(i)}<div class="po"><div class="top">${wlBtn(i)}</div>
      <div class="mid"><button class="rb" data-a="watch" data-id="${esc(i.id)}" aria-label="${t("watchNow")}">${ic("play")}</button></div>
      <div class="bot">${i.rating ? `${ic("star","f")}${esc(i.rating)}` : ""}<span>${esc(i.year || "")}</span></div></div></div>
    <div class="cap"><b>${esc(i.title)}</b><span>${esc(i.year || "")} · ${kindLabel(i)}</span></div></div>`;
}
const uniqItems = (items) => {
  const seen = new Set();
  return (items || []).filter((i) => i?.id && !seen.has(normHistId(i.id)) && seen.add(normHistId(i.id)));
};
const Grid = (items, rail) => `<div class="grid"${rail ? ` data-rail="${rail}"` : ""}>${uniqItems(items).map(card).join("")}</div>`;
function Carousel(title, items, o = {}) {
  items = uniqItems(items);
  if (!items.length) return "";
  return `<div class="rh"><h2>${esc(title)}</h2><div class="ra">
    ${o.all ? `<button class="btn g sm" data-a="nav" data-to="${o.all}"${o.cat ? ` data-cat="${o.cat}"` : ""}${o.genre ? ` data-genre="${esc(o.genre)}"` : ""}>${t("seeAll")}</button>` : ""}
    <button class="ib" data-a="car" data-d="-1" aria-label="Previous"><span class="flip">${ic("chevL")}</span></button>
    <button class="ib" data-a="car" data-d="1" aria-label="Next"><span class="flip">${ic("chevR")}</span></button></div></div>
    <div class="car"${o.rail ? ` data-rail="${o.rail}"` : ""}>${items.map(card).join("")}</div>`;
}
const Empty = (icon, h, p, btn = "") => `<div class="es"><div class="ei">${ic(icon)}</div><h3>${esc(h)}</h3><p>${esc(p)}</p>${btn}</div>`;
function toast(msg, icon = "check") {
  const el = document.createElement("div");
  el.className = "toast"; el.innerHTML = ic(icon) + esc(msg);
  $("#toasts").appendChild(el);
  setTimeout(() => { el.style.transition = "opacity .3s"; el.style.opacity = 0; setTimeout(() => el.remove(), 300); }, 2600);
}
function modal(html, wide = false) {
  closeModal();
  const s = document.createElement("div");
  s.className = "scrim"; s.id = "modal";
  s.innerHTML = `<div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true">${html}</div>`;
  s.addEventListener("mousedown", (e) => { if (e.target === s) closeModal(); });
  $("#layer").appendChild(s);
}
const closeModal = () => $("#modal")?.remove();
let confirmCb = null;
function confirmDlg(title, body, ok, cb) {
  confirmCb = cb;
  modal(`<h3>${esc(title)}</h3><p>${esc(body)}</p><div class="ma">
    <button class="btn s" data-a="close">${t("cancel")}</button>
    <button class="btn d" data-a="confirm">${esc(ok)}</button></div>`);
}
function shortcuts() {
  const row = (l, k) => `<span>${l}</span><kbd>${k}</kbd>`;
  modal(`<h3>${t("keysTitle")}</h3><p>${t("keysBody")}</p><dl class="shl">
    ${row(t("kSearch"),"Ctrl K")}${row(t("kSidebar"),"Ctrl B")}${row(t("kBack"),"Esc")}
    ${row(t("kPlay"),"Space")}${row(t("kSeek"),"← →")}${row(t("kMute"),"M")}${row(t("kFull"),"F")}${row(t("kPanel"),"?")}
    </dl><div class="ma"><button class="btn p" data-a="close">${t("gotIt")}</button></div>`);
}

// ---------- views ----------
const railItems = (title) => home?.rails.find((r) => r.title === title)?.items || [];
function vHome() {
  const spot = allItems.filter((i) => i.overview && (i.backdrop_url || i.poster_url)).slice(0, 4);
  const hist = continueWatching(12);
  const byRating = [...allItems].sort((a, b) => ratingNum(b) - ratingNum(a));
  const recent = [...allItems].sort((a, b) => yearNum(b) - yearNum(a)).slice(0, 12);
  const html = spot.length ? `<section class="spot" id="spot">${spot.map((i, k) => `
    <div class="slide ${k === spIdx % spot.length ? "on" : ""}">${art(i, true)}<div class="shade"></div>
      <div class="sc"><div class="tagrow"><span class="tag">${t("featured")}</span><span>${kindLabel(i)}</span></div>
      <h1>${esc(i.title)}</h1>${meta(i)}<p>${esc(i.overview || "")}</p>
      <div class="acts"><button class="btn p" data-a="watch" data-id="${esc(i.id)}">${ic("play")}${t("watchNow")}</button>
      <button class="btn s" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}">${ic("info")}${t("moreDetails")}</button>
      <button class="btn s" data-a="wl" data-id="${esc(i.id)}" aria-pressed="${inList(i.id)}">${ic(inList(i.id) ? "check" : "plus")}${inList(i.id) ? t("inLib") : t("addLib")}</button></div></div></div>`).join("")}
    <div class="dots">${spot.map((_, k) => `<button class="${k === spIdx % spot.length ? "on" : ""}" data-a="spot" data-i="${k}" aria-label="Slide ${k + 1}"></button>`).join("")}</div></section>` : "";
  return html
    + Carousel(t("contWatch"), hist)
    + Carousel(t("trending"), byRating.slice(0, 12), { all: "discover" })
    + Carousel(t("popMovies"), railItems("Trending Movies"), { all: "movies" })
    + Carousel(t("popTv"), railItems("Trending Series"), { all: "tv" })
    + Carousel(t("animeColl"), railItems("Anime"), { all: "anime" })
    + Carousel(t("recent"), recent, { all: "discover" })
    + Carousel(railTitle("Action Movies"), railItems("Action Movies"), { all: "movies", genre: "Action" })
    + Carousel(railTitle("Comedy Movies"), railItems("Comedy Movies"), { all: "movies", genre: "Comedy" })
    + Carousel(railTitle("Horror Movies"), railItems("Horror Movies"), { all: "movies", genre: "Horror" })
    + Carousel(railTitle("Sci-Fi Movies"), railItems("Sci-Fi Movies"), { all: "movies", genre: "Sci-Fi" })
    + Carousel(railTitle("Thriller Movies"), railItems("Thriller Movies"), { all: "movies", genre: "Thriller" })
    + Carousel(railTitle("Drama Series"), railItems("Drama Series"), { all: "tv", genre: "Drama" })
    + LAZY_RAILS.map((r) => `<div class="lazy-rail" data-title="${esc(r.title)}" data-type="${r.type}" data-genre="${esc(r.genre)}">
        <div class="rh"><h2>${esc(railTitle(r.title))}</h2></div>
        <div class="skrow">${'<div class="sk skc"></div>'.repeat(6)}</div></div>`).join("")
    + Carousel(t("recommended"), [...allItems].reverse().slice(0, 12));
}
const LAZY_RAILS = [
  { title: "Romance Movies", type: "movie", genre: "Romance", all: "movies" },
  { title: "Animation Movies", type: "movie", genre: "Animation", all: "movies" },
  { title: "Comedy Series", type: "series", genre: "Comedy", all: "tv" },
  { title: "Crime Movies", type: "movie", genre: "Crime", all: "movies" },
  { title: "Adventure Movies", type: "movie", genre: "Adventure", all: "movies" },
  { title: "Family Movies", type: "movie", genre: "Family", all: "movies" },
  { title: "Crime Series", type: "series", genre: "Crime", all: "tv" },
  { title: "Horror Series", type: "series", genre: "Horror", all: "tv" },
  { title: "Sci-Fi Series", type: "series", genre: "Sci-Fi", all: "tv" },
  { title: "Romance Series", type: "series", genre: "Romance", all: "tv" },
  { title: "Thriller Series", type: "series", genre: "Thriller", all: "tv" },
];
function setupLazyRails() {
  const els = $$(".lazy-rail");
  if (!els.length || !invoke) return;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const el = en.target, spec = LAZY_RAILS.find((r) => r.title === el.dataset.title);
      invoke("get_catalog_page", { mediaType: spec.type, genre: spec.genre, skip: 0, search: null })
        .then((items) => {
          mergeItems(items);
          el.outerHTML = Carousel(railTitle(spec.title), items.slice(0, 30),
            { all: spec.all, genre: spec.genre });
        })
        .catch(() => el.remove());
    }
  }, { root: $("#view"), rootMargin: "600px" });
  els.forEach((el) => io.observe(el));
}
function startSpot() {
  clearInterval(spTimer);
  const s = $("#spot"); if (!s) return;
  const n = $$(".slide", s).length; if (n < 2) return;
  spTimer = setInterval(() => {
    if (s.matches(":hover")) return;
    spIdx = (spIdx + 1) % n;
    $$(".slide", s).forEach((e, k) => e.classList.toggle("on", k === spIdx));
    $$(".dots button", s).forEach((e, k) => e.classList.toggle("on", k === spIdx));
  }, 7000);
}

function filterData() {
  const q = D.q.trim().toLowerCase();
  const searching = !!q && SEARCH.key === q;
  const base = searching ? SEARCH.items : allItems;
  // An active search shows its results regardless of the tab category /
  // genre chips: catalog search metas carry no genre list, so e.g. an
  // anime found from the Anime tab (genres: []) would otherwise be
  // hidden by the Animation category check. Explicit year/rating
  // filters below still apply.
  // Category split is by type/genre only: Movies = every movie,
  // TV Shows = every series, Anime = Animation (either type),
  // All = both. (Previously animated titles were also excluded from
  // Movies/TV, which made those tabs look unfiltered/wrong.)
  let a = base.filter((i) =>
    (searching || D.cat === "all" || (D.cat === "movie" && i.media_type === "movie") ||
     (D.cat === "tv" && i.media_type === "series") || (D.cat === "anime" && isAnime(i))) &&
    (searching || !q || (i.title + " " + (i.genres || []).join(" ")).toLowerCase().includes(q)) &&
    (searching || [...D.genres].every((g) => i.genres?.includes(g))) &&
    ratingNum(i) >= D.rating &&
    (D.year === "any" || (D.year === "older" ? yearNum(i) < 2023 : yearNum(i) === +D.year)));
  if (searching && D.sort === "pop") return a; // relevance order
  const s = { pop: (x, y) => ratingNum(y) - ratingNum(x), rate: (x, y) => ratingNum(y) - ratingNum(x),
    new: (x, y) => yearNum(y) - yearNum(x), az: (x, y) => x.title.localeCompare(y.title) };
  return a.sort(s[D.sort]);
}
function vDiscover() {
  // Title follows the selected category tab (D.cat), never a page
  // preset: previously vDiscover("anime") forced D.cat back to
  // "anime" on every render, so picking Movies/TV Shows inside the
  // Anime (or Movies/TV) page just refreshed the same page.
  const title = t(D.cat === "movie" ? "movies" : D.cat === "tv" ? "tv" : D.cat === "anime" ? "anime" : "discover");
  const sub = t(D.cat === "movie" ? "moviesSub" : D.cat === "tv" ? "tvSub" : D.cat === "anime" ? "animeSub" : "discoverSub");
  const genres = [...new Set(["Action","Adventure","Animation","Comedy","Crime","Drama","Family","Horror","Romance","Sci-Fi","Thriller",
    ...allItems.flatMap((i) => i.genres || [])])].sort();
  const years = [...new Set(allItems.map(yearNum).filter(Boolean))].sort((a, b) => b - a).slice(0, 6);
  const catBtn = (k, l) => `<button class="${D.cat === k ? "on" : ""}" data-a="cat" data-k="${k}">${l}</button>`;
  return `<div class="vin"><div class="ph"><div><h1>${title}</h1><p>${sub}</p></div></div>
  <div class="big"><div class="f">${ic("search")}<input id="bigq" value="${esc(D.q)}" placeholder="${esc(t("searchPh"))}" autocomplete="off"><kbd>Esc</kbd></div></div>
  <div class="tabs">${catBtn("all", t("all"))}${catBtn("movie", t("movies"))}${catBtn("tv", t("tv"))}${catBtn("anime", t("anime"))}</div>
  <div class="fp"><div class="fr"><span class="fl">${t("genre")}</span><div class="ch">${genres.map((g) =>
    `<button class="chip ${D.genres.has(g) ? "on" : ""}" data-a="genre" data-g="${esc(g)}">${esc(g)}</button>`).join("")}</div></div>
  <div class="fr"><span class="fl">${t("filter")}</span>
    <select class="sel" data-a="sel2" data-k="year"><option value="any">${t("anyYear")}</option>
      ${years.map((y) => `<option ${D.year == y ? "selected" : ""}>${y}</option>`).join("")}
      <option value="older" ${D.year === "older" ? "selected" : ""}>${t("before2023")}</option></select>
    <select class="sel" data-a="sel2" data-k="rating">${[[0,t("anyRating")],[7,"7.0+"],[8,"8.0+"],[8.5,"8.5+"]].map(([v,l]) =>
      `<option value="${v}" ${D.rating == v ? "selected" : ""}>${l}</option>`).join("")}</select>
    <select class="sel" data-a="sel2" data-k="sort">${[["pop",t("mostPop")],["rate",t("topRated")],["new",t("newest")],["az",t("az")]].map(([v,l]) =>
      `<option value="${v}" ${D.sort === v ? "selected" : ""}>${l}</option>`).join("")}</select>
    <div style="flex:1"></div><button class="btn g sm" data-a="reset">${t("reset")}</button>
    <div class="seg"><button class="${D.mode === "grid" ? "on" : ""}" data-a="view" data-k="grid" aria-label="Grid">${ic("grid")}</button>
    <button class="${D.mode === "list" ? "on" : ""}" data-a="view" data-k="list" aria-label="List">${ic("rows")}</button></div></div></div>
  <div class="rc" id="rc"></div><div id="results"></div></div>`;
}
function paintResults() {
  const el = $("#results"); if (!el) return;
  const a = filterData();
  $("#rc").textContent = t("titles")(a.length);
  // Query typed but its search has not landed yet: show the loader, not
  // a false "no titles match" (EXP.done may still be set from the
  // previous search/catalogue).
  const q = D.q.trim().toLowerCase();
  const pending = !!q && SEARCH.key !== q;
  // No sentinel id while pending: the input debounce (or render, when
  // arriving with a query) drives the search, not the scroll observer,
  // so each keystroke does not fire a full smart search.
  const tail = pending
    ? `<div class="loadmore">${t("loadingMore")}</div>`
    : EXP.done
    ? (a.length && !q ? `<div class="loadmore">${t("endCatalog")}</div>` : "")
    : `<div class="loadmore" id="sentinel">${EXP.loading ? t("loadingMore") : ""}</div>`;
  el.innerHTML = (!a.length && EXP.done && !pending
    ? Empty("search", t("noMatch"), t("noMatchBody"), `<button class="btn p sm" data-a="reset">${t("clearFilters")}</button>`)
    : D.mode === "grid" ? Grid(a)
    : a.map((i) => `<div class="lrow" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}">
        <div class="th">${art(i)}</div><div class="tx"><b>${esc(i.title)}</b>
        <div style="margin-top:3px">${meta(i)}</div><p>${esc(i.overview || "")}</p></div>
        ${wlBtn(i)}<button class="btn p sm" data-a="watch" data-id="${esc(i.id)}">${ic("play")}${t("watchNow")}</button></div>`).join("")) + tail;
  setupSentinel();
}

// Server-side pagination for Discover: pages of 50 from the catalogs
// matching the current category / single genre / search text.
function exploreKey() {
  return [D.cat, D.q.trim().toLowerCase(), [...D.genres].sort().join(",")].join("|");
}
function exploreRequests(skip) {
  const genre = D.genres.size === 1 ? [...D.genres][0] : null;
  const q = D.q.trim() || null;
  // Fetch the correct catalog kind(s) for the tab server-side, not
  // just client-filter a mixed page: Movies -> movie catalog only,
  // TV -> series only, Anime -> Animation from both catalogs,
  // All -> both catalogs.
  const types = D.cat === "movie" ? ["movie"] : D.cat === "tv" ? ["series"]
    : ["movie", "series"];
  return types.map((type) => ({
    mediaType: type,
    genre: D.cat === "anime" ? "Animation" : genre,
    skip, search: q,
  }));
}
async function loadMore() {
  const key = exploreKey();
  // A load for the current key is already running, or this catalogue is
  // exhausted: nothing to do. A load for a *stale* key (query/category
  // changed mid-flight) must not block the new one — previously the
  // stale completion returned without clearing EXP.loading, so every
  // later loadMore() was refused and "Loading more titles…" stuck
  // forever with 0 titles.
  if (EXP.key === key && (EXP.loading || EXP.done)) return;
  if (EXP.key !== key) { EXP.key = key; EXP.skip = 0; EXP.done = false; EXP.gen++; }
  const gen = EXP.gen;
  if (!invoke) { EXP.done = true; EXP.loading = false; paintResults(); return; }
  const q = D.q.trim();
  if (q && SEARCH.key === q.toLowerCase()) {
    // This query already searched (e.g. tab switch): results are in
    // SEARCH, no pages to load.
    EXP.done = true; EXP.loading = false; paintResults(); return;
  }
  EXP.loading = true;
  const sent = $("#sentinel"); if (sent) sent.textContent = t("loadingMore");
  if (q) {
    try {
      const items = await invoke("search_titles", { query: q });
      if (gen !== EXP.gen) return; // superseded; newer load owns the flags
      SEARCH.key = q.toLowerCase();
      SEARCH.items = items || [];
      mergeItems(SEARCH.items);
    } catch {
      if (gen !== EXP.gen) return;
      SEARCH.key = q.toLowerCase(); SEARCH.items = [];
    }
    EXP.done = true; // search is one shot, no further pages
    EXP.loading = false;
    if (["discover", "movies", "tv", "anime"].includes(view)) paintResults();
    return;
  }
  try {
    const pages = await Promise.all(exploreRequests(EXP.skip)
      .map((r) => invoke("get_catalog_page", r).catch(() => [])));
    if (gen !== EXP.gen) return; // filters changed mid-flight
    const total = pages.reduce((n, p) => n + p.length, 0);
    mergeItems(pages.flat());
    EXP.skip += 50;
    if (total === 0 || pages.every((p) => p.length < 10)) EXP.done = true;
  } catch { if (gen === EXP.gen) EXP.done = true; }
  if (gen !== EXP.gen) return;
  EXP.loading = false;
  if (["discover", "movies", "tv", "anime"].includes(view)) paintResults();
}
let sentinelIO = null;
function setupSentinel() {
  sentinelIO?.disconnect();
  const el = $("#sentinel");
  if (!el) return;
  sentinelIO = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) loadMore();
  }, { root: $("#view"), rootMargin: "800px" });
  sentinelIO.observe(el);
}
function resetExplore() {
  EXP.key = ""; EXP.skip = 0; EXP.done = false; EXP.gen++;
}

const fmtDate = (x) => {
  if (!x) return "";
  const d = new Date(x);
  return isNaN(d) ? String(x).slice(0, 10) : d.toLocaleDateString(settings.lang === "ar" ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
};
const watchedEps = (item) => new Set(historyList()
  .filter((h) => normHistId(h.item.id) === normHistId(item.id) && h.item.episode_label)
  .map((h) => normEpLabel(h.item.episode_label)));
const nextEpisode = (item) => {
  const eps = [...(item.episodes || [])].sort((a, b) => a.season - b.season || a.episode - b.episode);
  const seen = watchedEps(item);
  return eps.find((e) => !seen.has(`S${e.season} E${e.episode}`)) || null;
};
function episodesHtml(item, season) {
  let eps = (item.episodes || []).filter((e) => e.season === season);
  if (!eps.length) return "";
  if (epDesc) eps = [...eps].reverse();
  const seen = watchedEps(item), nx = nextEpisode(item);
  return `<div class="ep-list">${eps.map((e) => {
    const label = `S${e.season} E${e.episode}`;
    const isWatched = seen.has(label);
    const isNext = nx && nx.season === e.season && nx.episode === e.episode;
    const pill = isWatched ? `<span class="pill ok">${ic("check")}${t("watched")}</span>`
      : isNext ? `<span class="pill rd"><i></i>${seen.size ? t("upNext") : t("startHere")}</span>` : "";
    return `<div class="er ${isNext ? "nx" : ""}" tabindex="0" role="button" data-a="episode" data-season="${e.season}" data-ep="${e.episode}">
      <span class="en">${e.episode}</span>
      <span class="th">${art({ ...item, title: e.name || item.title, backdrop_url: e.thumbnail_url || item.backdrop_url }, true)}<span class="pl2">${ic("play")}</span></span>
      <span class="tx"><span class="eh"><b>${esc(e.name)}</b>${e.rating ? `<span class="rt3">★ ${esc(e.rating)}</span>` : ""}</span>
      <small>S${e.season} · E${e.episode}${e.released ? " · " + esc(fmtDate(e.released)) : ""}</small>
      ${e.overview ? `<p class="${settings.spoilers && !isWatched ? "spo" : ""}">${esc(e.overview)}</p>` : ""}</span>
      <span class="ea">${pill}<button class="ib" data-a="epdl" aria-label="${t("downloadEp")}" title="${t("downloadEp")}">${ic("download")}</button></span>
    </div>`;
  }).join("")}</div>`;
}
function openTrailerModal(item) {
  if (!item?.trailer_youtube_id) return;
  closeTrailerModal();
  const el = document.createElement("div");
  el.className = "trl"; el.id = "trl";
  el.innerHTML = `<div class="trb" role="dialog" aria-modal="true" aria-label="${t("trailer")}">
    <div class="trv"><span class="lbl2">${t("trailer")}</span>
      <button class="xb" data-a="trclose" aria-label="${t("cancel")}">${ic("x")}</button>
      <iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.trailer_youtube_id)}?autoplay=1&rel=0" title="${esc(item.title)} — ${t("trailer")}" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe></div>
    <div class="trinfo"><div><b>${esc(item.title)}</b><small>${t("trailer")} · ${kindLabel(item)}${item.year ? " · " + esc(item.year) : ""}</small></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn p" data-a="watch" data-id="${esc(item.id)}">${ic("play")}${t("watchNow")}</button>
        <button class="btn s" data-a="wl" data-id="${esc(item.id)}" aria-pressed="${inList(item.id)}">${ic(inList(item.id) ? "check" : "plus")}${inList(item.id) ? t("inLib") : t("addLib")}</button>
      </div></div></div>`;
  el.addEventListener("mousedown", (e) => { if (e.target === el) closeTrailerModal(); });
  $("#layer").appendChild(el);
}
const closeTrailerModal = () => $("#trl")?.remove();
function setupSpy() {
  const v = $("#view"), tabs = $$(".dtabs button");
  if (!tabs.length) return;
  const ids = tabs.map((b) => b.dataset.t);
  v.onscroll = () => {
    let cur = ids[0];
    ids.forEach((i) => { const e = document.getElementById(i); if (e && e.getBoundingClientRect().top <= 150) cur = i; });
    tabs.forEach((b) => b.classList.toggle("on", b.dataset.t === cur));
  };
}
// ---------- More Like This: genuinely similar, never random ----------
// Candidates come from the item's own genre catalog pages (same media
// type) plus everything already in memory, then are ranked by a
// similarity score. Hard rules: same type (movie/series), anime stays
// anime (and non-anime never gets anime), at least one shared genre
// (a non-Animation one when the item has any), never the item itself.
const GENRE_ALIAS = { "science fiction": "sci-fi", "sci fi": "sci-fi", "science-fiction": "sci-fi" };
const normGenre = (g) => { const x = String(g || "").trim().toLowerCase(); return GENRE_ALIAS[x] || x; };
const genreSet = (i) => new Set((i?.genres || []).map(normGenre).filter(Boolean));
const SIM_STOP = new Set("the a an and or of to in on for with his her their he she they it is are was were be been at by from as after before when who whom this that into over under about between through young old man woman world life story series film movie season".split(" "));
const overviewWords = (i) => new Set(String(i?.overview || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)
  .filter((w) => w.length > 3 && !SIM_STOP.has(w)));
const nameSet = (list) => new Set((list || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean));
function simScore(item, cand) {
  if (!cand?.id || normHistId(cand.id) === normHistId(item.id)) return -1;
  if (item.media_type && cand.media_type && cand.media_type !== item.media_type) return -1;
  if (isAnime(item) !== isAnime(cand)) return -1; // anime stays anime
  const a = genreSet(item), b = genreSet(cand);
  const shared = [...a].filter((g) => b.has(g));
  const sharedReal = shared.filter((g) => g !== "animation");
  const aReal = [...a].filter((g) => g !== "animation");
  if (aReal.length && !sharedReal.length) return -1; // must share a real genre
  if (a.size && !shared.length) return -1;
  let score = 0;
  // Genre overlap dominates: Jaccard + raw shared count + primary match.
  const union = new Set([...a, ...b]).size || 1;
  score += (shared.length / union) * 60 + sharedReal.length * 12;
  const primary = (i) => [...genreSet(i)].find((g) => g !== "animation") || [...genreSet(i)][0];
  if (primary(item) && primary(item) === primary(cand)) score += 10;
  // Same people: director is the strongest signal, then cast/writers.
  const dirs = nameSet(item.directors), cast = nameSet(item.cast), wrs = nameSet(item.writers);
  score += [...nameSet(cand.directors)].filter((x) => dirs.has(x)).length * 18;
  score += Math.min(24, [...nameSet(cand.cast)].filter((x) => cast.has(x)).length * 8);
  score += Math.min(10, [...nameSet(cand.writers)].filter((x) => wrs.has(x)).length * 5);
  // Era: same decade / close years.
  const ya = yearNum(item), yb = yearNum(cand);
  if (ya && yb) {
    const diff = Math.abs(ya - yb);
    score += Math.max(0, 14 - diff * 1.4);
    if (Math.floor(ya / 10) === Math.floor(yb / 10)) score += 4;
  }
  // Rating: close to the item's, with a small quality nudge.
  const ra = ratingNum(item), rb = ratingNum(cand);
  if (ra && rb) score += Math.max(0, 8 - Math.abs(ra - rb) * 3);
  if (rb) score += Math.min(4, rb / 2.5);
  // Same country/language (keeps e.g. Japanese anime together).
  if (item.country && cand.country && item.country === cand.country) score += 6;
  if (item.language && cand.language && item.language === cand.language) score += 4;
  // Overview theme words.
  const wa = overviewWords(item);
  if (wa.size) score += Math.min(10, [...overviewWords(cand)].filter((w) => wa.has(w)).length * 2);
  return score;
}
function rankSimilar(item, pool, limit = 24) {
  // Merge duplicate copies (same title from several genre pages / home
  // rails), unioning genres and people so metadata gaps in one copy
  // (catalog metas often carry no genre list) don't hide a match.
  const byKey = new Map();
  for (const c of pool || []) {
    if (!c?.id) continue;
    const k = normHistId(c.id);
    const prev = byKey.get(k);
    if (!prev) { byKey.set(k, { ...c, genres: [...(c.genres || [])] }); continue; }
    prev.genres = [...new Set([...(prev.genres || []), ...(c.genres || [])])];
    for (const f of ["cast", "directors", "writers"])
      if (!(prev[f]?.length) && c[f]?.length) prev[f] = c[f];
    for (const f of ["year", "rating", "overview", "country", "language", "poster_url", "backdrop_url"])
      if (!prev[f] && c[f]) prev[f] = c[f];
  }
  return [...byKey.values()]
    .map((c) => [simScore(item, c), c])
    .filter(([sc]) => sc > 0)
    .sort((x, y) => y[0] - x[0] || ratingNum(y[1]) - ratingNum(x[1]))
    .slice(0, limit)
    .map(([, c]) => c);
}
const SIM_CACHE = new Map();
const CATALOG_GENRES = { action:"Action", adventure:"Adventure", animation:"Animation", biography:"Biography",
  comedy:"Comedy", crime:"Crime", documentary:"Documentary", drama:"Drama", family:"Family", fantasy:"Fantasy",
  history:"History", horror:"Horror", music:"Music", musical:"Musical", mystery:"Mystery", romance:"Romance",
  "sci-fi":"Sci-Fi", sport:"Sport", thriller:"Thriller", war:"War", western:"Western" };
async function similarFor(item) {
  const key = normHistId(item.id);
  if (SIM_CACHE.has(key)) return SIM_CACHE.get(key);
  let pool = [...allItems];
  if (invoke && item.genres?.length) {
    // Fetch the item's own genre pages, same type. Non-Animation genres
    // first (they define the classification); Animation always included
    // for anime so candidates carry the anime tag.
    const gs = [...genreSet(item)].sort((x, y) => (x === "animation") - (y === "animation"))
      .map((g) => CATALOG_GENRES[g]).filter(Boolean);
    let fetchGenres = gs.slice(0, 3);
    if (isAnime(item) && gs.includes("Animation") && !fetchGenres.includes("Animation"))
      fetchGenres = [...fetchGenres.slice(0, 2), "Animation"];
    const type = item.media_type === "series" ? "series" : "movie";
    const fetchPage = (genre, skip) => invoke("get_catalog_page",
      { mediaType: type, genre, skip, search: null })
      .then((items) => (items || []).map((c) => ({
        ...c, genres: [...new Set([...(c.genres || []), genre])] })))
      .catch(() => []);
    if (fetchGenres.length) {
      const reqs = fetchGenres.map((g) => fetchPage(g, 0));
      reqs.push(fetchPage(fetchGenres[0], 50)); // deeper pool, same genre
      const pages = await Promise.all(reqs);
      pool = [...pool, ...pages.flat()];
      mergeItems(pages.flat());
      if (rankSimilar(item, pool).length < 8) { // widen once, same genres
        const more = await Promise.all([
          fetchPage(fetchGenres[0], 100),
          ...fetchGenres.slice(1).map((g) => fetchPage(g, 50))]);
        pool = [...pool, ...more.flat()];
        mergeItems(more.flat());
      }
    }
  }
  const ranked = rankSimilar(item, pool);
  SIM_CACHE.set(key, ranked);
  return ranked;
}
async function vDetails(id, mediaType) {
  let item = byId(id);
  if (invoke) {
    try {
      const det = await invoke("get_details", { id, mediaType: mediaType || item?.media_type || "movie" });
      const prev = item;
      item = { ...prev, ...det };
      // A null image field in meta must not erase artwork we already
      // have from the catalog/search copy.
      for (const f of ["poster_url", "backdrop_url", "logo_url"])
        if (!item[f]) item[f] = prev?.[f] || null;
    } catch { /* cached */ }
  }
  if (!item) return Empty("alert", t("noMatch"), t("noMatchBody"), `<button class="btn p sm" data-a="nav" data-to="home">${t("home")}</button>`);
  currentItem = item;
  // Hunt for servers in the background while the user reads Details;
  // by the time they press Play the candidates are usually cached.
  const nx0 = (item.episodes || []).length ? nextEpisode(item) : null;
  prefetchCandidates(item, nx0 ? { ...nx0, label: `S${nx0.season} E${nx0.episode}` } : null);
  const sim = await similarFor(item);
  const rel = sim.slice(0, 12);
  const rec = sim.slice(12, 24);
  const kv = [[t("type"), kindLabel(item)], [t("year"), item.year], [t("runtime"), item.runtime],
    [t("rating"), item.rating ? `${item.rating} / 10` : null], [t("genres"), item.genres?.join(", ")],
    [t("director"), item.directors?.join(", ")], [t("writer"), item.writers?.join(", ")],
    [t("country"), item.country], [t("language"), item.language], [t("status"), item.status],
    [t("released"), item.released ? fmtDate(item.released) : null], [t("awards"), item.awards]]
    .filter(([, v]) => v);
  const seasons = [...new Set((item.episodes || []).map((e) => e.season))].sort((a, b) => a - b);
  if (selSeason === null || !seasons.includes(selSeason))
    selSeason = seasons.find((x) => x > 0) ?? seasons[0] ?? null;
  const nx = seasons.length ? nextEpisode(item) : null;
  const hasHistory = watchedEps(item).size > 0;
  const playLabel = nx ? (hasHistory ? t("resumeEp")(nx.season, nx.episode) : t("watchNow")) : t("play");
  const playEp = nx ? ` data-season="${nx.season}" data-ep="${nx.episode}"` : "";
  const tabs = [["sec-ov", t("overview")],
    ...(seasons.length ? [["sec-ep", t("episodes")]] : []),
    ...(item.trailer_youtube_id ? [["sec-tr", t("trailersExtras")]] : []),
    ...(item.cast?.length ? [["sec-cast", t("castCrew")]] : []),
    ...(rel.length ? [["sec-rel", t("moreLike")]] : [])];
  const credits = [[t("director"), item.directors], [t("writer"), item.writers]]
    .filter(([, v]) => v?.length)
    .map(([k, v]) => `<div class="credit"><small>${k}</small><b>${esc(v.join(", "))}</b></div>`).join("");
  return `<div class="vin dwrap">
    <div class="dback">${art(item, true)}</div>
    ${item.trailer_youtube_id ? `<button class="bplay" data-a="trailer" data-id="${esc(id)}" aria-label="${t("playTrailer")}"><i>${ic("play")}</i>${t("playTrailer")}</button>` : ""}
    <div class="dtop"><button class="btn s sm" data-a="back"><span class="flip">${ic("chevL")}</span>${t("back")}</button></div>
    <div class="dmain"><div class="dposter">${art(item)}</div>
      <div class="dinfo"><div class="tagrow"><span>${kindLabel(item)}</span>${item.status ? `<span>${esc(item.status)}</span>` : ""}</div>
      ${(() => { const [first, ...rest] = [...new Set([item.logo_url, ...metahubVariants(item.logo_url)].filter(Boolean))];
        return first ? `<img class="dlogo" src="${esc(first)}" alt="${esc(item.title)}" data-fallbacks="${esc(JSON.stringify(rest))}" onload="this.classList.add('ok')" onerror="imgFallback(this)"><h1 class="logo-fallback" hidden>${esc(item.title)}</h1>` : `<h1>${esc(item.title)}</h1>`; })()}
      ${meta(item)}
      ${item.country || item.language ? `<div class="meta">${item.country ? `<span>${esc(item.country)}</span>` : ""}${item.language ? `<span>${esc(item.language)}</span>` : ""}</div>` : ""}
      ${item.genres?.length ? `<div class="gen">${item.genres.map((g) => `<span>${esc(g)}</span>`).join("")}</div>` : ""}
      <p>${esc(item.overview || "")}</p>
      ${credits ? `<div class="credits">${credits}</div>` : ""}
      ${item.rating ? `<div class="rt"><div class="sc2">${ic("star","f")}${esc(item.rating)}<small>/ 10</small></div></div>` : ""}
      <div class="acts"><button class="btn p" data-a="watch" data-id="${esc(id)}"${playEp}>${ic("play")}${playLabel}</button>
      ${item.trailer_youtube_id ? `<button class="btn s" data-a="trailer" data-id="${esc(id)}">${ic("film")}${t("watchTrailer")}</button>` : ""}
      <button class="btn s" data-a="wl" data-id="${esc(id)}" aria-pressed="${inList(id)}">${ic(inList(id) ? "check" : "plus")}${inList(id) ? t("inLib") : t("addLib")}</button>
      <button class="rb ${inFavs(id) ? "on" : ""}" style="width:42px;height:42px;background:rgba(255,255,255,.09)" data-a="fav" data-id="${esc(id)}" aria-label="${t("favorite")}" aria-pressed="${inFavs(id)}">${ic("heart")}</button></div>
      </div></div>
    <div class="dbody">
      <div class="dtabs">${tabs.map(([k, l], i) =>
        `<button class="${i ? "" : "on"}" data-a="dscroll" data-t="${k}">${l}</button>`).join("")}</div>
      <div class="sec" id="sec-ov"><h3>${t("details")}</h3><div class="kv">${kv.map(([k, v]) => `<div><small>${k}</small><b>${esc(v)}</b></div>`).join("")}</div></div>
      ${seasons.length ? `<div class="sec" id="sec-ep"><h3>${t("episodes")}
        <span style="display:flex;gap:6px;align-items:center"><span class="src-note">${t("episodesCount")((item.episodes || []).filter((e) => e.season === selSeason).length)}</span>
        <button class="btn g sm" data-a="epsort">${ic("rows")}${epDesc ? t("newestFirst") : t("oldestFirst")}</button></span></h3>
        <div class="ssel" id="seasons">${seasons.map((x) =>
          `<button class="chip ${x === selSeason ? "on" : ""}" data-a="season" data-k="${x}">${t("season")(x)}</button>`).join("")}</div>
        <div id="episodes">${episodesHtml(item, selSeason)}</div></div>` : ""}
      ${item.trailer_youtube_id ? `<div class="sec" id="sec-tr"><h3>${t("trailersExtras")}</h3>
        <div class="car"><button class="tc" data-a="trailer" data-id="${esc(id)}">
          <span class="poster">${art(item, true)}
          <span class="tplay"><i>${ic("play")}</i></span></span>
          <span class="cap"><b>${t("trailer")}</b><span>${esc(item.title)}</span></span></button></div></div>` : ""}
      ${item.cast?.length ? `<div class="sec" id="sec-cast"><h3>${t("castCrew")}</h3><div class="cast">${item.cast.map((c) =>
        `<div class="cm"><div class="cav" data-cast-name="${esc(c)}" style="background:linear-gradient(135deg,#28282D,#202024)">${esc(c.split(" ").map((x) => x[0]).slice(0,2).join(""))}</div><b>${esc(c)}</b></div>`).join("")}</div></div>` : ""}
      ${rel.length ? `<div class="sec" id="sec-rel" style="margin-top:20px">${Carousel(t("moreLike"), rel)}</div>` : ""}
      <div>${Carousel(t("recommended"), rec)}</div>
    </div></div>`;
}

function vLibrary() {
  const tabs = [["overview", t("overview")], ["watchlist", t("watchlist")], ["favorites", t("favorites")], ["continue", t("contWatch")]];
  const cont = continueWatching();
  let body = "";
  if (libTab === "overview") {
    body = Carousel(t("contWatch"), cont) + Carousel(t("watchlist"), myList(), { rail: "watchlist" }) + Carousel(t("favorites"), favs());
    if (!body) body = Empty("library", t("wlEmpty"), t("wlEmptyBody"), `<button class="btn p sm" data-a="nav" data-to="discover">${t("discoverTitles")}</button>`);
  } else {
    const items = libTab === "watchlist" ? myList() : libTab === "favorites" ? favs() : cont;
    const msg = { watchlist: ["bookmark", t("wlEmpty"), t("wlEmptyBody")],
      favorites: ["heart", t("favEmpty"), t("favEmptyBody")],
      continue: ["clock", t("contEmpty"), t("contEmptyBody")] }[libTab];
    body = `<div style="margin-top:24px">${items.length ? Grid(items, libTab)
      : Empty(msg[0], msg[1], msg[2], `<button class="btn p sm" data-a="nav" data-to="discover">${t("discoverTitles")}</button>`)}</div>`;
  }
  return `<div class="vin"><div class="ph"><div><h1>${t("library")}</h1><p>${t("libSub")}</p></div></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${libTab === k ? "on" : ""}" data-a="lib" data-k="${k}">${l}</button>`).join("")}</div>${body}</div>`;
}

function vHistory() {
  const hist = historyList();
  if (!hist.length) return `<div class="vin"><div class="ph"><div><h1>${t("history")}</h1></div></div>
    ${Empty("clock", t("histEmpty"), t("histEmptyBody"), `<button class="btn p sm" data-a="nav" data-to="discover">${t("findWatch")}</button>`)}</div>`;
  const day = 86400000, now = new Date(); now.setHours(0, 0, 0, 0);
  const grpOf = (at) => at >= now.getTime() ? t("today") : at >= now.getTime() - day ? t("yesterday") : t("earlier");
  return `<div class="vin"><div class="ph"><div><h1>${t("history")}</h1></div>
    <button class="btn d sm" data-a="clearhist">${ic("trash")}${t("clearHistory")}</button></div>
    ${[t("today"), t("yesterday"), t("earlier")].map((g) => {
      const a = hist.filter((h) => grpOf(h.at) === g);
      return a.length ? `<div class="rh" style="margin-top:28px"><h2>${g}</h2></div>${a.map(({ item: i }) => `
        <div class="row"><div class="th" data-a="open" data-id="${esc(i.id)}" data-type="${esc(i.media_type)}" style="cursor:pointer">${art(i, true)}</div>
        <div class="tx"><b>${esc(i.title)}</b><small>${kindLabel(i)}${i.year ? " · " + esc(i.year) : ""}${i.episode_label ? " · " + esc(i.episode_label) : ""}</small></div>
        <button class="btn p sm" data-a="watch" data-id="${esc(i.id)}">${ic("play")}${t("resume")}</button>
        <button class="ib" data-a="rmhist" data-id="${esc(i.id)}" aria-label="${t("remove")}">${ic("x")}</button></div>`).join("")}` : "";
    }).join("")}</div>`;
}

function vDownloads() {
  return `<div class="vin"><div class="ph"><div><h1>${t("downloads")}</h1><p>${t("dlSub")}</p></div></div>
    <div class="stats">
      <div class="stat"><small>${t("downloads")}</small><b>0</b><div class="bar"><i style="width:0%"></i></div></div>
      <div class="stat"><small>${t("catalog")}</small><b>${t("connected")}</b><div class="bar ok"><i style="width:100%"></i></div></div>
    </div>
    <div class="pnl">${Empty("download", t("dlNone"), t("dlNoneBody"))}</div></div>`;
}

function vExtensions() {
  const srcs = sourcesList();
  const repos = reposList();
  const exts = extState();
  const nativeNames = new Set(NATIVE_PROVIDERS.filter((x) => x.verified).map((x) => x.internalName));
  const engineNames = new Set(NATIVE_PROVIDERS.map((x) => x.internalName));
  const repoSection = (repo) => {
    const q = (window.__extQ || "").toLowerCase();
    const plugins = (repo.plugins || []).filter((pl) =>
      !q || `${pl.name || ""} ${pl.internalName || ""}`.toLowerCase().includes(q));
    return `<div class="rh" style="margin-top:28px"><h2>${esc(repo.name)}</h2>
      <span class="src-note">${t("extensionsCount")((repo.plugins || []).length)}</span>
      <span style="flex:1"></span>
      <input class="set-input" id="ext-q" type="search" placeholder="${esc(t("searchExt"))}" value="${esc(window.__extQ || "")}" style="max-width:240px">
      <button class="btn d sm" data-a="repo-remove" data-id="${esc(repo.url)}">${ic("trash")}${t("removeRepo")}</button></div>
      ${repo.description ? `<p class="src-note">${esc(repo.description)}</p>` : ""}
      <div class="egrid">${plugins.slice(0, q ? 120 : 30).map((pl) => {
        const mega = pl.internalName === "MegaProvider";
        const ready = mega || nativeNames.has(pl.internalName);
        const engine = !ready && (engineNames.has(pl.internalName) || !!domainForPlugin(pl).domain);
        const on = exts[pl.internalName] !== false;
        const badge = mega && megaState() ? t("megaActive") : ready ? t("ready")
          : engine ? t("pcEngine") : t("notDesktop");
        return `<div class="ex"><div class="hd">
          ${pl.iconUrl ? `<img class="eic" src="${esc(pl.iconUrl)}" alt="" style="object-fit:cover">`
            : `<div class="eic" style="background:linear-gradient(135deg,#28282D,#202024)">${ic("puzzle")}</div>`}
          <div style="flex:1;min-width:0"><b>${esc(pl.name || pl.internalName || "")}</b>
          <small dir="ltr" style="display:block">${esc(pl.internalName || "")}${pl.version ? " · v" + esc(pl.version) : ""}${pl.language ? " · " + esc(pl.language) : ""}</small></div>
          <span class="pill ${ready || engine ? "ok" : ""}"><i></i>${badge}</span></div>
          ${pl.description ? `<p>${esc(String(pl.description).slice(0, 160))}</p>` : ""}
          ${mega ? `<p class="src-note">${t("megaNote")}</p>
          <p class="src-note" id="mega-progress">${megaRunning ? t("megaImporting")("…", "…") : ""}</p>` : ""}
          <div class="ft">${mega ? `<button class="btn p sm" data-a="mega-run" ${megaRunning ? "disabled" : ""}>${ic("plus")}${t("megaAddAll")}</button>` : ""}
          <button class="btn s sm" data-a="ext-toggle" data-id="${esc(pl.internalName || "")}">${on ? t("disable") : t("enable")}</button></div></div>`;
      }).join("")}</div>
      ${!q && plugins.length > 30 ? `<p class="src-note">${t("moreExt")(plugins.length - 30)}</p>` : ""}`;
  };
  return `<div class="vin"><div class="ph"><div><h1>${t("extensions")}</h1><p>${t("extSub")}</p></div></div>
    <div class="rh"><h2>${t("builtIn")}</h2></div>
    <p class="src-note" style="margin:0 0 14px">${t("serversBody")}</p>
    <div class="egrid">${EMBED_SERVERS.map((x) => `
      <div class="ex"><div class="hd"><div class="eic" style="background:linear-gradient(135deg,#B92D40,#761D2C)">${ic("play")}</div>
        <div style="flex:1;min-width:0"><b>${t("server")(x.n)}</b><small style="display:block">${t("movies")} · ${t("tv")} · ${t("anime")}</small></div>
        <span class="pill ok"><i></i>${t("ready")}</span></div>
        <p>${t("serverDesc")}</p>
        <div class="ft"><button class="btn s sm" data-a="provider-toggle" data-id="${esc(x.id)}">${providerEnabled(x.id) ? t("disable") : t("enable")}</button></div></div>`).join("")}
    ${NATIVE_PROVIDERS.map((x) => `
      <div class="ex"><div class="hd"><div class="eic" style="background:linear-gradient(135deg,#B92D40,#761D2C)">${ic("film")}</div>
        <div style="flex:1;min-width:0"><b>${esc(x.name)}</b><small dir="ltr" style="display:block">${esc(x.internalName)} · ${esc(x.language)}</small></div>
        <span class="pill ok"><i></i>${x.verified ? t("ready") : t("pcEngine")}</span></div>
        <p>${esc(x.description)}</p>
        <div class="ft"><button class="btn s sm" data-a="provider-toggle" data-id="${esc(x.internalName)}">${providerEnabled(x.internalName) ? t("disable") : t("enable")}</button></div></div>`).join("")}</div>
    <div class="pnl" style="margin-top:28px"><h3 style="margin:0 0 6px">${t("addRepo")}</h3>
      <p class="src-note" style="margin:0 0 14px">${t("repoBody")}</p>
      <div class="addsrc"><input class="set-input" id="repo-url" type="url" dir="ltr" placeholder="${esc(t("repoUrlPh"))}">
      <button class="btn p" data-a="repo-add">${ic("plus")}${t("addRepo")}</button></div></div>
    ${repos.map(repoSection).join("")}
    <div class="pnl" style="margin-top:28px"><h3 style="margin:0 0 6px">${t("addSource")}</h3>
      <p class="src-note" style="margin:0 0 14px">${t("extAddBody")}</p>
      <div class="addsrc"><input class="set-input" id="src-url" type="url" dir="ltr" placeholder="${esc(t("sourceUrlPh"))}" aria-label="${t("sourceUrl")}">
      <button class="btn p" data-a="source-add">${ic("plus")}${t("addSource")}</button></div></div>
    <div class="rh" style="margin-top:28px"><h2>${t("installedSources")}</h2></div>
    ${srcs.length ? `<div class="egrid">${srcs.map((x) => `
      <div class="ex"><div class="hd"><div class="eic" style="background:linear-gradient(135deg,#B92D40,#761D2C)">${ic("puzzle")}</div>
        <div style="flex:1;min-width:0"><b>${esc(x.name)}</b><small dir="ltr" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.baseUrl)}</small></div>
        <span class="pill ${x.enabled ? "ok" : ""}"><i></i>${x.enabled ? t("enabled") : t("disabled")}</span></div>
        ${x.description ? `<p>${esc(x.description)}</p>` : ""}
        <div class="ft"><button class="btn s sm" data-a="source-toggle" data-id="${esc(x.id)}">${x.enabled ? t("disable") : t("enable")}</button>
        <button class="btn d sm" data-a="source-remove" data-id="${esc(x.id)}">${ic("trash")}${t("remove")}</button></div></div>`).join("")}</div>`
    : `<div class="pnl">${Empty("puzzle", t("noExt"), t("noExtBody"))}</div>`}
    <div class="egrid" style="margin-top:14px"><div class="ex"><div class="hd"><div class="eic" style="background:linear-gradient(135deg,#28282D,#202024)">${ic("film")}</div>
      <div style="flex:1"><b>${t("catalog")}</b><small>${t("movies")} · ${t("tv")} · ${t("anime")}</small></div>
      <span class="pill ok"><i></i>${t("connected")}</span></div></div></div></div>`;
}

const R = (l, d, c) => `<div class="sr"><div><b>${l}</b>${d ? `<small>${d}</small>` : ""}</div><div class="ctl2">${c}</div></div>`;
async function vSettings() {
  let version = "", platform = "";
  if (invoke) { try { const a = await invoke("app_info"); version = a.version; platform = a.platform; } catch { /* ignore */ } }
  const secs = [["account","user"],["general","settings"],["playback","play"],["language","globe"],["about","info"]];
  let b = "", sub = "";
  if (setSec === "account") {
    sub = t("accountSub");
    const g = googleAccount();
    b = `${g ? `<div class="grp"><div class="sr"><div class="acct">
          <div class="av big">${g.picture ? `<img src="${esc(g.picture)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : esc((g.name || "G").trim().charAt(0).toUpperCase())}</div>
          <div><b>${esc(g.name || t("googleProfile"))}</b><small dir="ltr">${esc(g.email || "")}</small><small>${t("signedInAs")}</small></div></div>
          <div class="ctl2"><button class="btn d sm" data-a="google-signout">${t("signOut")}</button></div></div></div>` :
      `<div class="grp"><div class="sr"><div><b>${t("signInGoogle")}</b><small>${t("accountSub")}</small></div>
          <div class="ctl2"><button class="btn p" data-a="google-signin" id="g-signin">${t("signInGoogle")}</button></div></div>
          <div class="sr"><small class="src-note" id="g-status"></small></div></div>`}
      <div class="grp"><div class="sr"><div><b>${t("gAdvanced")}</b><small>${t("gAdvancedBody")}</small></div>
        <div class="ctl2"><button class="btn s sm" data-a="google-advanced">${gAdv ? "−" : "+"}</button></div></div></div>
      ${gAdv ? `<div class="grp"><div class="sr"><div><b>${t("gWizTitle")}</b><small>${t("googleSetup")}</small></div></div>
        ${[["gStep1","gStep1Body","gStep1Btn","https://console.cloud.google.com/projectcreate"],["gStep2","gStep2Body","gStep2Btn","https://console.cloud.google.com/apis/credentials/consent"],["gStep3","gStep3Body","gStep3Btn","https://console.cloud.google.com/apis/credentials/oauthclient"]].map(([a,b,c,u]) =>
          `<div class="sr"><div><b>${t(a)}</b><small>${t(b)}</small></div><div class="ctl2"><button class="btn s sm" data-a="google-open" data-url="${u}">${t(c)}</button></div></div>`).join("")}
        <div class="sr"><div><b>${t("gPasteJson")}</b><small>${t("gPasteJsonHelp")}</small></div></div>
        <div class="sr"><textarea class="set-input gjson" id="g-json" dir="ltr" rows="4" placeholder='{"installed":{"client_id":"…","client_secret":"…"}}'></textarea>
        <div class="ctl2"><button class="btn p sm" data-a="google-import">${t("gImport")}</button></div></div>
        <div class="sr"><div><b>${t("gOrManual")}</b></div></div>
        <div class="sr"><input class="set-input" id="g-client-id" type="text" dir="ltr" placeholder="xxxx.apps.googleusercontent.com" value="${esc(settings.googleClientId)}"></div>
        <div class="sr"><input class="set-input" id="g-client-secret" type="password" dir="ltr" placeholder="${esc(t("googleClientSecret"))}" value="${esc(settings.googleClientSecret)}">
        <div class="ctl2"><button class="btn s sm" data-a="google-save">${t("save")}</button>
        <button class="btn s sm" data-a="google-console">${t("googleConsole")}</button>
        <span class="saved" id="g-saved"></span></div></div>
      </div>` : ""}`;
  } else if (setSec === "general") {
    sub = t("genSub");
    b = `<div class="grp">${R(t("startup"), "", `<select class="sel" data-a="sel" data-k="startup">
        ${[["home",t("home")],["discover",t("discover")],["library",t("library")]].map(([v,l]) =>
          `<option value="${v}" ${settings.startup === v ? "selected" : ""}>${l}</option>`).join("")}</select>`)}
      ${R(t("shortcuts"), t("shortcutsBody"), `<button class="btn s sm" data-a="keys">${t("viewShortcuts")}</button>`)}</div>`;
  } else if (setSec === "playback") {
    sub = t("playSub");
    b = `<div class="grp">${R(t("spoilerBlur"), t("spoilerBlurBody"), `<select class="sel" data-a="sel" data-k="spoilers">
        ${[["on", t("enabled")], ["off", t("disabled")]].map(([v, l]) =>
          `<option value="${v}" ${(settings.spoilers !== false) === (v === "on") ? "selected" : ""}>${l}</option>`).join("")}</select>`)}
      ${R(t("fullscreenOnPlay"), t("fullscreenOnPlayBody"), `<select class="sel" data-a="sel" data-k="fullscreenOnPlay">
        ${[["on", t("enabled")], ["off", t("disabled")]].map(([v, l]) =>
          `<option value="${v}" ${(settings.fullscreenOnPlay !== false) === (v === "on") ? "selected" : ""}>${l}</option>`).join("")}</select>`)}
      ${R(t("audio"), "", `<select class="sel" data-a="sel" data-k="dubLang">
        ${[["original",t("dubOriginal")],["ar",t("dubArabic")],["en",t("dubEnglish")]].map(([v,l]) =>
          `<option value="${v}" ${settings.dubLang === v ? "selected" : ""}>${l}</option>`).join("")}</select>`)}
      ${R(t("subtitles"), "", `<select class="sel" data-a="sel" data-k="subLang">
        ${[["off",t("subOff")],["ar",t("subArabic")],["en",t("subEnglish")]].map(([v,l]) =>
          `<option value="${v}" ${settings.subLang === v ? "selected" : ""}>${l}</option>`).join("")}</select>`)}
      ${R(t("defQuality"), "", `<select class="sel" data-a="sel" data-k="quality">
        ${["auto","1080","720"].map((q) => `<option value="${q}" ${settings.quality === q ? "selected" : ""}>${q === "auto" ? t("auto") : q + "p"}</option>`).join("")}</select>`)}</div>
      <div class="grp"><div class="sr"><div><b>${t("customStream")}</b><small>${t("customStreamHelp")}</small></div></div>
        <div class="sr"><input class="set-input" id="stream-url" type="url" dir="ltr" placeholder="https://example.com/stream.m3u8" value="${esc(settings.streamUrl)}">
        <div class="ctl2"><button class="btn p sm" data-a="stream-save">${t("save")}</button>
        <button class="btn s sm" data-a="stream-test">${t("testStream")}</button>
        <button class="btn s sm" data-a="stream-clear">${t("clear")}</button>
        <span class="saved" id="stream-saved"></span></div></div>
        <div class="sr"><div><b>${t("subKey")}</b><small>${t("subKeyHelp")}</small></div></div>
        <div class="sr"><input class="set-input" id="os-key" type="password" dir="ltr" placeholder="OpenSubtitles API key" value="${esc(settings.osApiKey)}">
        <div class="ctl2"><button class="btn p sm" data-a="os-save">${t("save")}</button>
        <span class="saved" id="os-saved"></span></div></div></div>`;
  } else if (setSec === "language") {
    sub = t("langSub");
    b = `<div class="grp"><div class="sr"><div><b>${t("ifaceLang")}</b><small>${t("ifaceLangBody")}</small></div></div>
      <div class="opts">
        <button class="oc ${settings.lang === "en" ? "on" : ""}" data-a="lang" data-v="en"><b>English</b><small>Left-to-right</small></button>
        <button class="oc ${settings.lang === "ar" ? "on" : ""}" data-a="lang" data-v="ar"><b>العربية</b><small>Right-to-left</small></button>
      </div></div>`;
  } else {
    sub = t("aboutSub");
    b = `<div class="grp"><div class="sr"><div style="display:flex;gap:16px;align-items:center">
        <span class="logo" style="font-weight:800;font-size:30px">m<span style="color:var(--red)">i</span>vo</span>
        <div><b style="font-size:18px">MIVO Desktop</b><small>${version ? `${t("version")} ${esc(version)}` : ""}</small></div></div></div>
      ${platform ? R(t("platform"), esc(platform), " ") : ""}
      ${R(t("about"), t("gpl"), " ")}</div>`;
  }
  return `<div class="vin"><div class="ph"><div><h1>${t("settings")}</h1></div></div>
    <div class="set"><nav class="snav">${secs.map(([k, i]) =>
      `<button class="${setSec === k ? "on" : ""}" data-a="sec" data-k="${k}">${ic(i)}${t(k)}</button>`).join("")}</nav>
    <div class="spn"><h2>${t(setSec)}</h2><p>${sub}</p>${b}</div></div></div>`;
}

// ---------- sources (user-installed, addon protocol) ----------
const qualityOf = (st) => {
  const m = `${st.name || ""} ${st.title || ""}`.match(/2160p|1080p|720p|480p|360p|4K/i);
  return m ? m[0].toUpperCase().replace("4K", "4K") : "";
};
const sizeOf = (st) => {
  const m = `${st.title || ""} ${st.name || ""}`.match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  return m ? `${m[1]} ${m[2].toUpperCase()}` : "";
};
function streamRow(st) {
  const idx = streamPool.push(st) - 1;
  const q = qualityOf(st), size = sizeOf(st);
  const title = (st.title || st.name || "Stream").split("\n")[0];
  const sub = [st.name && st.title ? st.name.split("\n")[0] : "", size].filter(Boolean).join(" · ");
  const badges = `${q ? `<span class="qbadge">${esc(q)}</span>` : ""}${!st.url && st.infoHash ? `<span class="tbadge">${t("torrent")}</span>` : ""}`;
  if (st.url && /^https?:\/\//i.test(st.url))
    return `<button class="stream" data-a="stream" data-i="${idx}">${ic("play")}<span class="stx"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${badges}</button>`;
  if (st.infoHash) {
    const magnet = `magnet:?xt=urn:btih:${encodeURIComponent(st.infoHash)}${st.fileIdx != null ? `&so=${st.fileIdx}` : ""}`;
    return `<a class="stream" href="${esc(magnet)}" target="_blank" rel="noreferrer">${ic("download")}<span class="stx"><b>${esc(title)}</b><small>${esc(sub ? sub + " · " : "")}${t("openMagnet")}</small></span>${badges}</a>`;
  }
  return "";
}
async function openSources(item, episode = null) {
  sourcesCtx = { item, episode };
  streamPool = [];
  const enabled = sourcesList().filter((x) => x.enabled);
  const providers = NATIVE_PROVIDERS.filter((x) => providerEnabled(x.internalName) && extState()[x.internalName] !== false);
  const streamId = episode ? (episode.id || `${item.id}:${episode.season}:${episode.episode}`) : item.id;
  const titleLine = esc(item.title) + (episode ? ` · S${episode.season} E${episode.episode}` : "");
  modal(`<h3>${t("chooseSource")}</h3><p>${titleLine}</p>
    <div id="src-body">
    ${settings.streamUrl ? `<div class="src-group"><h4>${t("customStreamRow")}</h4>
      <button class="stream" data-a="stream-custom">${ic("play")}<span class="stx"><b dir="ltr">${esc(settings.streamUrl)}</b></span></button></div>` : ""}
    ${providers.map((x) => `<div class="src-group" id="prov-${esc(x.internalName)}"><h4>${esc(x.name)}</h4>
      <p class="src-note">${t("loadingStreams")}</p></div>`).join("")}
    ${enabled.length ? enabled.map((x) => `<div class="src-group" id="src-${esc(x.id)}"><h4>${esc(x.name)}</h4>
      <p class="src-note">${t("loadingStreams")}</p></div>`).join("")
      : providers.length || settings.streamUrl ? "" : `<div class="src-group"><h4>${t("noSources")}</h4><p class="src-note">${t("noSourcesBody")}</p></div>`}
    ${/^tt\d+$/.test(item.id) && EMBED_SERVERS.some((x) => providerEnabled(x.id)) ? `<div class="src-group"><h4>${t("servers")}</h4>
      ${EMBED_SERVERS.filter((x) => providerEnabled(x.id)).map((srv) => {
        const idx = streamPool.push({ url: embedUrl(srv, item, episode), name: t("server")(srv.n), kind: "embed" }) - 1;
        return `<button class="stream" data-a="stream" data-i="${idx}">${ic("play")}<span class="stx"><b>${t("server")(srv.n)}</b><small>${t("embedNote")}</small></span></button>`;
      }).join("")}</div>` : ""}
    </div>
    <div class="src-actions">
      ${item.trailer_youtube_id ? `<button class="btn s" data-a="src-trailer">${ic("film")}${t("watchTrailer")}</button>` : `<span id="src-trailer-slot"></span>`}
      <button class="btn s" data-a="src-extensions">${ic("puzzle")}${t("addSource")}</button>
      <button class="btn g" data-a="close">${t("cancel")}</button>
    </div>`, true);
  // trailer may only exist on full details
  if (!item.trailer_youtube_id && invoke) {
    invoke("get_details", { id: item.id, mediaType: item.media_type }).then((d) => {
      if (d?.trailer_youtube_id && sourcesCtx?.item === item) {
        item.trailer_youtube_id = d.trailer_youtube_id;
        const slot = $("#src-trailer-slot");
        if (slot) slot.outerHTML = `<button class="btn s" data-a="src-trailer">${ic("film")}${t("watchTrailer")}</button>`;
      }
    }).catch(() => {});
  }
  await Promise.all(providers.map(async (prov) => {
    const box = document.getElementById(`prov-${prov.internalName}`);
    try {
      const norm = (x) => x.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
      const want = norm(item.title);
      const clean = item.title.replace(/['’:.\-]/g, " ").replace(/\s+/g, " ").trim();
      const queries = [...new Set([
        episode ? `${item.title} ${episode.season} ${episode.episode}` : `${item.title} ${item.year || ""}`.trim(),
        clean,
        want.slice(0, 3).join(" "),
      ].filter(Boolean))];
      let scored = [];
      for (const q of queries) {
        const results = await withTimeout(invoke("provider_search", { provider: prov.internalName, query: q }), 6000);
        scored = (results || []).map((r) => {
          const got = norm(r.title);
          let score = want.filter((w) => got.includes(w)).length;
          if (episode && got.includes(String(episode.episode))) score += 2;
          return { r, score };
        }).filter((x) => x.score >= Math.min(2, want.length)).sort((a, b) => b.score - a.score);
        if (scored.length) break;
      }
      if (!box || !document.body.contains(box)) return;
      if (!scored.length) { box.innerHTML = `<h4>${esc(prov.name)}</h4><p class="src-note">${t("noStreams")}</p>`; return; }
      const links = await withTimeout(invoke("provider_links", { provider: prov.internalName, url: scored[0].r.url }), 6000);
      if (!box || !document.body.contains(box)) return;
      box.innerHTML = `<h4>${esc(prov.name)}</h4>` + ((links || []).length
        ? links.map((l) => {
            const idx = streamPool.push(l.kind === "embed"
              ? { url: l.url, name: l.name, title: scored[0].r.title, kind: "embed" }
              : { ...directCandidate(l), name: l.name, title: scored[0].r.title }) - 1;
            return `<button class="stream" data-a="stream" data-i="${idx}">${ic("play")}<span class="stx"><b>${esc(l.name)}</b><small dir="auto">${esc(scored[0].r.title)}</small></span>${l.quality ? `<span class="qbadge">${esc(l.quality)}</span>` : ""}</button>`;
          }).join("")
        : `<p class="src-note">${t("noStreams")}</p>`);
    } catch {
      if (box && document.body.contains(box))
        box.innerHTML = `<h4>${esc(prov.name)}</h4><p class="src-note">${t("streamError")}</p>`;
    }
  }));
  await Promise.all(enabled.map(async (x) => {
    const box = document.getElementById(`src-${x.id}`);
    try {
      const data = await withTimeout(invoke("get_streams", { baseUrl: x.baseUrl, mediaType: item.media_type, id: streamId }), 6000);
      const streams = (data?.streams || []).filter((st) => st.url || st.infoHash);
      if (!box || !document.body.contains(box)) return;
      box.innerHTML = `<h4>${esc(x.name)}</h4>` + (streams.length
        ? streams.slice(0, 40).map(streamRow).join("")
        : `<p class="src-note">${t("noStreams")}</p>`);
    } catch {
      if (box && document.body.contains(box))
        box.innerHTML = `<h4>${esc(x.name)}</h4><p class="src-note">${t("streamError")}</p>`;
    }
  }));
}


// ---------- auto-play: best source, highest quality, auto-fallback ----------
let playCtx = null;
const qNum = (c) => {
  const txt = `${c.quality || ""} ${c.name || ""} ${c.title || ""} ${c.label || ""} ${c.url || ""}`;
  const m = txt.match(/2160|1440|1080|720|576|480|360|240|4K|FHD|UHD|\bHD\b|\bSD\b/i);
  if (!m) return 0;
  const v = m[0].toUpperCase();
  return v === "4K" || v === "UHD" ? 2160 : v === "FHD" ? 1080 : v === "HD" ? 720 : v === "SD" ? 480 : parseInt(v, 10);
};
// Embed players usually serve HD; a known 240p direct stream must
// never beat an embed/unknown source (Monster-all-240p complaint).
const effQ = (c) => qNum(c) || (c.kind === "embed" ? 720 : 480);
const prefQ = () => settings.quality === "auto" ? 9999 : parseInt(settings.quality, 10) || 9999;
const qScore = (c) => { const q = effQ(c), cap = prefQ(); return q <= cap ? q : cap - (q - cap) / 4; };
// What audio a found stream actually carries, from its labels.
// Explicit dub markers only: Arabic sites mostly serve مترجم
// (subtitled, original audio) — that must never read as a dub.
const audioKind = (c) => {
  const txt = `${c?.name || ""} ${c?.title || ""} ${c?.label || ""} ${c?.source || ""}`.toLowerCase();
  const subOnly = /مترجم|arabic\s*(sub|subtitle)|english\s*(sub|subtitle)|\bsubbed\b/.test(txt);
  if (/مدبلج|دبلجة|دبلجه|دبلاج|arabic\s*(dub|dubbed|audio)|dubbed\s*(in\s*)?arabic|\bar\b[^\n]{0,16}\bdub\b|\bdub\b[^\n]{0,16}\bar\b|dual[\s-]*audio[^\n]{0,24}(arabic|\bar\b)/.test(txt)
      || (!subOnly && /\barabic\b/.test(txt) && !/subtitle|\bsubs?\b/.test(txt)))
    return "ar";
  if (/english\s*(dub|dubbed|audio)|dubbed\s*(in\s*)?english|\beng\b[^\n]{0,16}\bdub\b|\bdub\b[^\n]{0,16}\beng\b|dual[\s-]*audio/.test(txt)
      || (!subOnly && /\bdub(bed)?\b/.test(txt)))
    return "en";
  return "original";
};
const dubMatch = (c, lang) => !!lang && audioKind(c) === lang;
// Real audio options for this title: only kinds present among the
// found streams, with how many servers carry each.
function availableAudio(candidates) {
  const map = new Map();
  (candidates || []).forEach((c, i) => {
    const kind = audioKind(c);
    if (!map.has(kind)) map.set(kind, { kind, count: 0, idx: i });
    map.get(kind).count++;
  });
  const order = { original: 0, ar: 1, en: 2 };
  return [...map.values()].sort((a, b) => order[a.kind] - order[b.kind]);
}
const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
const candidateCache = new Map();
const workKey = (item, episode) => `${item.id}:${episode ? episode.season + "x" + episode.episode : "movie"}`;
// Persistent candidate cache: replaying a title is instant instead of
// re-searching hundreds of sources. Signed stream URLs expire, so
// entries live 2 hours; the list is capped and pruned oldest-first.
const CAND_TTL = 2 * 60 * 60 * 1000;
const candStore = () => { try { return JSON.parse(localStorage.getItem("mivo.candidateCache") || "{}"); } catch { return {}; } };
function loadPersistedCandidates(item, episode) {
  const key = workKey(item, episode);
  const entry = candStore()[key];
  if (!entry?.candidates?.length) return null;
  if (Date.now() - entry.at > CAND_TTL) return null;
  const list = entry.candidates.filter((c) => c.url);
  if (settings.streamUrl && item.id !== "__test__")
    list.unshift({ url: settings.streamUrl, kind: "direct", label: t("customStreamRow"),
      source: t("customStreamRow"), order: 0 });
  return { candidates: rankCandidates(list, rememberedSource(item, episode)), at: entry.at };
}
function persistCandidates(key, candidates) {
  try {
    const all = candStore();
    const now = Date.now();
    for (const k of Object.keys(all))
      if (now - (all[k].at || 0) > CAND_TTL) delete all[k];
    // The custom-stream row depends on current settings; never persist it.
    all[key] = { at: now, candidates: candidates
      .filter((c) => c.url !== settings.streamUrl).slice(0, 30) };
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    for (const k of keys.slice(40)) delete all[k];
    localStorage.setItem("mivo.candidateCache", JSON.stringify(all));
  } catch { try { localStorage.removeItem("mivo.candidateCache"); } catch { /* ignore */ } }
}
const rememberedSource = (item, episode) => {
  try { return JSON.parse(localStorage.getItem("mivo.workingSource") || "{}")[workKey(item, episode)] || ""; }
  catch { return ""; }
};
function rememberSource(item, episode, url) {
  try {
    const all = JSON.parse(localStorage.getItem("mivo.workingSource") || "{}");
    all[workKey(item, episode)] = url;
    localStorage.setItem("mivo.workingSource", JSON.stringify(all));
  } catch { /* ignore */ }
}
function rankCandidates(list, preferred = "") {
  const kindRank = (c) => c.kind === "direct" ? 0 : c.native ? 1 : 2;
  // Fast seek: segmented HLS and range-served mp4 scrub instantly;
  // embed players seek worst. Tie-break only, quality still rules.
  const seekRank = (c) => c.kind !== "direct" ? 0
    : (c.hls || /\.m3u8/i.test(c.rawUrl || c.url)) ? 3
    : /\.mp4/i.test(c.rawUrl || c.url) ? 2 : 1;
  return [...list].sort((a, b) =>
    // A chosen dub outranks everything: never settle on the wrong
    // audio just because that server worked last time.
    (dubMatch(b, settings.dubLang) - dubMatch(a, settings.dubLang)) ||
    ((b.url === preferred) - (a.url === preferred)) ||
    (qScore(b) - qScore(a)) ||
    (seekRank(b) - seekRank(a)) ||
    (kindRank(a) - kindRank(b)) ||
    ((a.order ?? 99) - (b.order ?? 99)));
}
// Per-source status for the current/last Play run, so the Sources
// sheet can show every plugin that was considered and what happened.
let lastSourceRun = null;
let sheetRefreshAt = 0;
function refreshCandidateSheet() {
  const now = Date.now();
  if (now - sheetRefreshAt < 600) return;
  sheetRefreshAt = now;
  if ($("#src-body") && playCtx) openCandidateSheet();
}
const inflightCandidates = new Map();
// One hunt per title+episode at a time: Details prefetch and Play
// share it, so pressing Play mid-prefetch waits only for what's left.
function collectCandidates(item, episode, opts = {}) {
  const key = workKey(item, episode);
  const existing = inflightCandidates.get(key);
  if (existing) {
    if (opts.onProgress) existing.run.onProgress = opts.onProgress;
    return existing.promise;
  }
  const run = { key, status: new Map(), done: false,
    startedAt: Date.now(), onProgress: opts.onProgress || null };
  const promise = collectCandidatesInner(item, episode, run)
    .finally(() => inflightCandidates.delete(key));
  inflightCandidates.set(key, { promise, run });
  return promise;
}
// Background hunt when Details opens, so Play is usually instant.
function prefetchCandidates(item, episode = null) {
  if (!invoke || !item?.id) return;
  if (candidateCache.get(workKey(item, episode))?.candidates?.length) return;
  if (loadPersistedCandidates(item, episode)) return;
  // One background hunt at a time: browsing Details rapidly must not
  // stack hundreds of plugin searches per title.
  if (inflightCandidates.size) return;
  collectCandidates(item, episode).catch(() => {});
}
async function collectCandidatesInner(item, episode, run) {
  const out = [];
  lastSourceRun = run;
  const setStatus = (key, name, state, extra = {}) => {
    run.status.set(key, { name, state, ...extra });
    refreshCandidateSheet();
  };
  if (settings.streamUrl && item.id !== "__test__") {
    out.push({ url: settings.streamUrl, kind: "direct", label: t("customStreamRow"),
      source: t("customStreamRow"), order: 0 });
    setStatus("custom", t("customStreamRow"), "found", { count: 1 });
  }
  const streamId = episode ? (episode.id || `${item.id}:${episode.season}:${episode.episode}`) : item.id;
  const norm = (x) => x.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const want = norm(item.title);
  const clean = item.title.replace(/['’:.\-]/g, " ").replace(/\s+/g, " ").trim();
  const queries = [...new Set([
    episode ? `${item.title} ${episode.season} ${episode.episode}` : `${item.title} ${item.year || ""}`.trim(),
    clean, want.slice(0, 3).join(" ")].filter(Boolean))];
  const scoreResults = (results) => (results || []).map((r) => {
    const got = norm(r.title);
    let score = want.filter((w) => got.includes(w)).length;
    if (episode && got.includes(String(episode.episode))) score += 2;
    return { r, score };
  }).filter((x) => x.score >= Math.min(2, want.length)).sort((a, b) => b.score - a.score);

  // Curated providers ALWAYS run (FaselHD, EgyBest, MyCima, Shahid4u,
  // Wecima, Anime4up, …) — even if the matching repository extension
  // is disabled or not installed at all. Only the explicit Built-in
  // provider toggle in Extensions turns one off. Aliases that share a
  // display name (Faselhd/FaselHDX, TopCinema variants) run once.
  const jobs = [];
  const seenNames = new Set();
  const providers = NATIVE_PROVIDERS.filter((x) => providerEnabled(x.internalName))
    .filter((x) => !seenNames.has(x.name.toLowerCase()) && seenNames.add(x.name.toLowerCase()))
    .sort((a, b) => (b.language === settings.dubLang) - (a.language === settings.dubLang));
  for (const prov of providers) {
    setStatus(`cur:${prov.internalName}`, prov.name, "queued");
    jobs.push((async () => {
      setStatus(`cur:${prov.internalName}`, prov.name, "searching");
      let found = 0, responded = false;
      for (const q of queries) {
        let results = null;
        try { results = await withTimeout(invoke("provider_search",
          { provider: prov.internalName, query: q }), 4000); } catch { /* failed */ }
        if (results) responded = true;
        const scored = scoreResults(results);
        if (!scored.length) continue;
        let links = null;
        try { links = await withTimeout(invoke("provider_links",
          { provider: prov.internalName, url: scored[0].r.url }), 4000); } catch { /* failed */ }
        for (const l of links || []) {
          out.push(l.kind === "embed"
            ? { url: l.url, kind: "embed", native: true, label: prov.name, source: prov.name,
                name: l.name, title: scored[0].r.title, quality: l.quality, order: 1 }
            : directCandidate(l, { native: true, label: prov.name, source: prov.name,
                title: scored[0].r.title, order: 1 }));
          found++;
        }
        if (found) break;
      }
      setStatus(`cur:${prov.internalName}`, prov.name,
        found ? "found" : responded ? "no-results" : "failed", { count: found });
    })().catch(() => setStatus(`cur:${prov.internalName}`, prov.name, "failed")));
  }

  // EVERY enabled repository extension, no cap and no skip: a worker
  // pool (16 at a time, Arabic first) so hundreds of plugins are all
  // attempted without flooding the network. Playback races ahead on
  // curated/embed results; late plugin streams enrich the sheet.
  const exts = engineExtensions();
  for (const ext of exts)
    setStatus(`ext:${ext.internalName}`, ext.name,
      ext.domain ? "queued" : "no-domain", { guessed: ext.guessed, domain: ext.domain });
  const extQueue = exts.filter((x) => x.domain);
  const extWorker = async () => {
    while (extQueue.length) {
      const ext = extQueue.shift();
      setStatus(`ext:${ext.internalName}`, ext.name, "searching",
        { guessed: ext.guessed, domain: ext.domain });
      let found = 0, responded = false;
      try {
        const q = episode ? `${clean} ${episode.season} ${episode.episode}` : clean;
        const results = await withTimeout(invoke("provider_search_ext",
          { internal: ext.internalName, iconUrl: ext.iconUrl || null,
            domain: ext.domain, query: q }), 6000);
        if (results) responded = true;
        const scored = scoreResults(results);
        if (scored.length) {
          const links = await withTimeout(invoke("provider_links_ext",
            { internal: ext.internalName, url: scored[0].r.url }), 4000);
          for (const l of links || []) {
            out.push(l.kind === "embed"
              ? { url: l.url, kind: "embed", native: true, label: ext.name, source: ext.name,
                  name: l.name, title: scored[0].r.title, quality: l.quality, order: 2 }
              : directCandidate(l, { native: true, label: ext.name, source: ext.name,
                  title: scored[0].r.title, order: 2 }));
            found++;
          }
        }
      } catch { /* failed */ }
      setStatus(`ext:${ext.internalName}`, ext.name,
        found ? "found" : responded ? "no-results" : "failed",
        { count: found, guessed: ext.guessed, domain: ext.domain });
    }
  };
  jobs.push(Promise.all(Array.from({ length: 16 }, extWorker)).catch(() => {}));

  for (const x of sourcesList().filter((y) => y.enabled)) {
    setStatus(`addon:${x.id}`, x.name, "searching");
    jobs.push((async () => {
      let found = 0, responded = false;
      try {
        const data = await withTimeout(invoke("get_streams",
          { baseUrl: x.baseUrl, mediaType: item.media_type, id: streamId }), 4000);
        if (data) responded = true;
        for (const st of (data?.streams || []).filter((st) => st.url && /^https?:\/\//i.test(st.url)).slice(0, 40)) {
          out.push({ url: st.url, kind: "direct",
            label: (st.title || st.name || x.name).split("\n")[0], source: x.name,
            name: st.name, title: st.title, quality: qualityOf(st), order: 2 });
          found++;
        }
      } catch { /* failed */ }
      setStatus(`addon:${x.id}`, x.name,
        found ? "found" : responded ? "no-results" : "failed", { count: found });
    })().catch(() => setStatus(`addon:${x.id}`, x.name, "failed")));
  }
  // Built-in servers: extract just the video stream first and play
  // it in Mivo's player; the server's own embed UI is only a
  // fallback when extraction finds nothing.
  let extractionPending = 0;
  if (/^tt\d+$/.test(item.id))
    EMBED_SERVERS.filter((x) => providerEnabled(x.id)).forEach((srv, i) => {
      const page = embedUrl(srv, item, episode);
      // Playable right now; extraction below adds the direct stream
      // (preferred in ranking) when it succeeds within 4s.
      out.push({ url: page, kind: "embed",
        label: t("server")(srv.n), source: t("server")(srv.n), order: 10 + i });
      extractionPending++;
      setStatus(`srv:${srv.id}`, t("server")(srv.n), "searching");
      jobs.push((async () => {
        let links = null;
        try { links = await withTimeout(invoke("extract_stream", { url: page }), 4000); }
        catch { /* extraction failed: embed fallback below */ }
        extractionPending--;
        const direct = (links || []).filter((l) => l.kind !== "embed");
        if (direct.length) {
          for (const l of direct)
            out.push(directCandidate(l, { label: t("server")(srv.n),
              source: t("server")(srv.n), title: t("directNote"), order: 3 + i }));
          setStatus(`srv:${srv.id}`, t("server")(srv.n), "found", { count: direct.length });
        } else {
          setStatus(`srv:${srv.id}`, t("server")(srv.n), "found", { count: 1 });
        }
      })().catch(() => { extractionPending--; }));
    });

  const rankedNow = () => {
    const seen = new Set();
    return rankCandidates(out.filter((c) => c.url && !seen.has(c.url) && seen.add(c.url)),
      rememberedSource(item, episode));
  };
  // Race: start as soon as something playable appears instead of
  // waiting for every plugin (embed servers are instant fallback
  // already in `out`). The rest keep searching in background.
  const t0 = run.startedAt;
  let settled = false;
  const allJobs = Promise.all(jobs).then(() => { settled = true; run.done = true; });
  const remembered = rememberedSource(item, episode);
  // First playable in ~2s: the remembered server the moment it
  // reappears, a good direct stream almost immediately, anything
  // playable by 2s. The plugin pool never blocks playback — late
  // results enrich the cache and Sources sheet in the background.
  // With a dub preference, don't settle early on non-dub audio:
  // give dub servers up to ~7s to appear (progress still shows),
  // then start anyway and keep hunting in the background — the
  // player switches seamlessly when the dub lands.
  const dubPref = settings.dubLang !== "original" ? settings.dubLang : null;
  while (!settled && Date.now() - t0 < (dubPref ? 7000 : 3000)) {
    const el = Date.now() - t0;
    run.onProgress?.(el, new Set(out.map((c) => c.url)).size);
    const dubReady = !dubPref || out.some((c) => dubMatch(c, dubPref));
    if (dubReady && remembered && out.some((c) => c.url === remembered)) break;
    if (dubReady && el > 300 && out.some((c) => c.kind === "direct" && effQ(c) >= 720)) break;
    if (dubReady && el > 1200 && out.some((c) => c.kind === "direct")) break;
    if (dubReady && el > 1500 && !extractionPending && out.some((c) => c.native)) break;
    if (el > (dubPref ? 6000 : 2000) && out.length) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const ranked = rankedNow();
  candidateCache.set(run.key, { candidates: ranked, run });
  if (ranked.length) persistCandidates(run.key, ranked);
  // Late results enrich the cache and the open Sources sheet.
  allJobs.then(() => {
    const late = rankedNow();
    candidateCache.set(run.key, { candidates: late, run });
    if (late.length) persistCandidates(run.key, late);
    if (playCtx && playCtx.item.id === item.id) {
      const curUrl = playCtx.candidates[playCtx.idx]?.url;
      playCtx.candidates = late;
      const ni = late.findIndex((c) => c.url === curUrl);
      if (ni >= 0) playCtx.idx = ni;
      playCtx.sourceRun = run;
    }
    refreshCandidateSheet();
  }).catch(() => {});
  return ranked;
}
async function autoPlay(item, episode = null) {
  closeTrailerModal(); closeModal();
  const cached = candidateCache.get(workKey(item, episode));
  if (cached?.candidates?.length) {
    playCtx = { item, episode,
      candidates: rankCandidates(cached.candidates, rememberedSource(item, episode)),
      idx: 0, sourceRun: cached.run };
    playCandidate(0);
    return;
  }
  // Replay from the persistent cache: instant, no re-search. A
  // background refresh (only if the entry is getting old) keeps the
  // Sources sheet and next replay fresh without blocking playback.
  const persisted = loadPersistedCandidates(item, episode);
  if (persisted?.candidates?.length) {
    const run = { key: workKey(item, episode), status: new Map(), done: true };
    candidateCache.set(run.key, { candidates: persisted.candidates, run });
    playCtx = { item, episode, candidates: persisted.candidates, idx: 0, sourceRun: run };
    playCandidate(0);
    if (invoke && Date.now() - persisted.at > 15 * 60 * 1000)
      collectCandidates(item, episode).catch(() => {});
    return;
  }
  // Show the player shell immediately so Play feels instant, with
  // live progress (elapsed + servers found) while the hunt runs.
  const el = $("#player");
  el.className = "pl show loading on";
  el.innerHTML = `<div class="ov l" style="display:grid"><div class="in"><div class="spin"></div><p>${t("findingBest")}</p><p id="find-progress">${t("findingProgress")("0.0", 0)}</p></div></div>`;
  if (settings.fullscreenOnPlay !== false) setWindowFullscreen(true);
  const onProgress = (ms, n) => {
    const box = $("#find-progress");
    if (box) box.textContent = t("findingProgress")((ms / 1000).toFixed(1), n);
  };
  const candidates = invoke ? await collectCandidates(item, episode, { onProgress }) : [];
  if (!candidates.length) return openSources(item, episode);
  playCtx = { item, episode, candidates, idx: 0, sourceRun: lastSourceRun };
  playCandidate(0);
}
// Last loaded subtitle, carried across seamless server switches so
// the track never drops while the new stream buffers.
let lastSubtitle = null;
// Freeze-frame of the outgoing video: the incoming stream crossfades
// in over it, so switching servers has no black flash or spinner.
function captureSwitchState() {
  const v = $("#p-video");
  if (!v) return {};
  let freeze = null;
  try {
    if (v.videoWidth) {
      const c = document.createElement("canvas");
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d").drawImage(v, 0, 0);
      freeze = c.toDataURL("image/jpeg", 0.72);
    }
  } catch { /* tainted canvas: crossfade without a freeze frame */ }
  return { seamless: true, freeze, startAt: v.currentTime || 0,
    paused: v.paused, volume: v.volume, muted: v.muted };
}
function playCandidate(idx, extra = {}) {
  if (!playCtx || idx >= playCtx.candidates.length) { toast(t("allSourcesFailed"), "alert"); return; }
  const switching = $("#p-video") && playCtx.idx !== idx && !extra.noSeamless;
  const sw = switching ? { ...captureSwitchState(), ...extra } : extra;
  playCtx.idx = idx;
  const c = playCtx.candidates[idx];
  const key = workKey(playCtx.item, playCtx.episode);
  openPlayer(playCtx.item, { streamUrl: c.url, embed: c.kind === "embed", hls: !!c.hls,
    episode: playCtx.episode, candidates: playCtx.candidates, candIdx: idx,
    subCarry: lastSubtitle?.key === key ? lastSubtitle : null, ...sw });
}
function failNext(opts) {
  if (opts?.candidates && opts.candIdx + 1 < opts.candidates.length) {
    toast(t("switchingServer"), "play");
    playCandidate(opts.candIdx + 1);
    return true;
  }
  return false;
}
function openCandidateSheet() {
  if (!playCtx) return;
  const run = playCtx.sourceRun || lastSourceRun;
  const entries = run ? [...run.status.values()] : [];
  const tried = entries.filter((e) => e.state !== "queued" && e.state !== "no-domain").length;
  const foundSrc = entries.filter((e) => e.state === "found").length;
  const noDom = entries.filter((e) => e.state === "no-domain").length;
  const searching = entries.some((e) => e.state === "searching" || e.state === "queued");
  const stateLabel = (e) => e.state === "found" ? t("stFound")(e.count || 1)
    : e.state === "searching" ? t("stSearching")
    : e.state === "queued" ? t("stQueued")
    : e.state === "no-results" ? t("stNoResults")
    : e.state === "no-domain" ? t("stNoDomain") : t("stFailed");
  const order = { found: 0, searching: 1, queued: 2, "no-results": 3, failed: 4, "no-domain": 5 };
  const wasOpen = $("#src-body details")?.open;
  const scroll = $(".modal")?.scrollTop || 0;
  const statusRows = [...entries].sort((a, b) =>
    (order[a.state] - order[b.state]) || a.name.localeCompare(b.name)).map((e) => `
    <div class="stream" style="cursor:default">${ic(e.state === "found" ? "check" : e.state === "searching" || e.state === "queued" ? "clock" : "x")}
    <span class="stx"><b>${esc(e.name)}</b><small>${esc(stateLabel(e))}${e.guessed ? ` · ${t("stGuessed")}` : ""}${e.domain ? ` · ${esc(e.domain)}` : ""}</small></span></div>`).join("");
  modal(`<h3>${t("sources")}</h3><p>${esc(playCtx.item.title)}${playCtx.episode ? ` · S${playCtx.episode.season} E${playCtx.episode.episode}` : ""}</p>
    ${entries.length ? `<p class="src-note" style="margin:-12px 0 12px">${esc(t("srcSummary")(tried, entries.length, foundSrc, noDom))}${searching ? `<br>${esc(t("srcStillSearching"))}` : ""}</p>` : ""}
    <div id="src-body">${playCtx.candidates.map((c, i) => `
      <button class="stream" data-a="cand" data-i="${i}">${ic(i === playCtx.idx ? "check" : "play")}
      <span class="stx"><b>${esc(c.source || c.label || c.name || "Stream")}</b><small>${c.kind === "embed" ? t("embedNote") : esc(c.title && c.title !== c.label ? c.title : t("directNote"))}</small></span>
      ${qNum(c) ? `<span class="qbadge">${qNum(c)}p</span>` : ""}</button>`).join("")}
    ${entries.length ? `<details ${wasOpen ? "open" : ""} style="margin-top:14px"><summary class="src-note" style="cursor:pointer">${esc(t("srcSummary")(tried, entries.length, foundSrc, noDom))}</summary>
      <div style="margin-top:10px">${statusRows}</div></details>` : ""}</div>
    <div class="src-actions"><button class="btn g" data-a="close">${t("cancel")}</button></div>`, true);
  const m = $(".modal"); if (m && scroll) m.scrollTop = scroll;
}
const srtToVtt = (txt) => "WEBVTT\n\n" + String(txt).replace(/^\uFEFF/, "")
  .replace(/\r+/g, "").replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");

// ---------- player (design chrome, real playback) ----------
let playerCleanup = null;
const fmtTime = (s) => {
  if (!isFinite(s) || s < 0) return "0:00";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return (h ? `${h}:` : "") + `${h ? String(m).padStart(2, "0") : m}:${String(sec).padStart(2, "0")}`;
};
const tauriWin = () => window.__TAURI__?.window?.getCurrentWindow?.();
let fsByPlayer = false;
async function setWindowFullscreen(on) {
  const win = tauriWin();
  if (!win?.setFullscreen) return;
  try { await win.setFullscreen(on); fsByPlayer = on; } catch { /* keep windowed */ }
}
function closePlayer(keepFs = false) {
  if (playerCleanup) { playerCleanup(); playerCleanup = null; }
  const el = $("#player"); el.className = "pl"; el.innerHTML = "";
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  if (!keepFs && fsByPlayer) setWindowFullscreen(false);
}
async function openPlayer(item, opts = {}) {
  closePlayer(true);
  if (settings.fullscreenOnPlay !== false) setWindowFullscreen(true);
  let full = item;
  if (!opts.streamUrl && !item.trailer_youtube_id && invoke && item.id !== "__test__") {
    try { full = { ...item, ...(await invoke("get_details", { id: item.id, mediaType: item.media_type })) }; } catch { /* keep */ }
  }
  if (opts.episode) full = { ...full, episode_label: opts.episode.label };
  recordHistory(full);
  if (opts.streamUrl && opts.embed) return renderEmbedPlayer(full, opts.streamUrl, opts);
  if (opts.streamUrl) return renderVideoPlayer(full, opts.streamUrl, opts);
  if (opts.trailerOnly && full.trailer_youtube_id) return renderTrailerPlayer(full);
  if (settings.streamUrl && item.id === "__test__") return renderVideoPlayer(full, settings.streamUrl);
  if (full.trailer_youtube_id) return renderTrailerPlayer(full);
  const el = $("#player");
  el.className = "pl show ready";
  el.innerHTML = `<div class="top"><button class="pib" data-a="pclose" aria-label="${t("back")}"><span class="flip">${ic("chevL")}</span></button>
      <div><h4>${esc(full.title)}</h4></div></div>
    <div class="ov e" style="display:grid"><div class="in"><div class="eic2">${ic("alert")}</div>
      <h3>${t("noStream")}</h3><p>${t("noStreamBody")}</p>
      <button class="btn p" data-a="psettings">${t("addStream")}</button></div></div>`;
  const onKey = (e) => { if (e.key === "Escape") closePlayer(); };
  document.addEventListener("keydown", onKey);
  playerCleanup = () => document.removeEventListener("keydown", onKey);
}
function renderEmbedPlayer(item, url, opts = {}) {
  const el = $("#player");
  el.className = "pl show ready on embed";
  const freezeImg = opts.freeze ? `<img class="freeze" src="${opts.freeze}" alt="">` : "";
  const hasNext = opts.candidates && opts.candIdx + 1 < opts.candidates.length;
  // Embed shows its own title/chrome — Mivo adds no title overlay here,
  // only back + Sources + Next pills (auto-hidden with .top on idle).
  el.innerHTML = `<div class="vid" id="p-frame">
      <iframe src="${esc(url)}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="origin"></iframe>${freezeImg}</div>
    <div class="top"><button class="pib" data-a="pclose" aria-label="${t("back")}"><span class="flip">${ic("chevL")}</span></button>
      <div class="sp" style="flex:1"></div>
      ${opts.candidates ? `<button class="btn s sm" id="p-sources">${t("sources")}</button>` : ""}
      ${hasNext ? `<button class="btn s sm" id="p-next">${t("nextServer")}</button>` : ""}</div>`;
  const srcBtn = $("#p-sources"); if (srcBtn) srcBtn.onclick = openCandidateSheet;
  const nextBtn = $("#p-next");
  if (nextBtn) nextBtn.onclick = () => { toast(t("switchingServer"), "play"); playCandidate(opts.candIdx + 1); };
  // Best-effort failure detection: cross-origin embeds can't report
  // "no content", so only a load that never fires triggers fallback;
  // the Next server button covers the rest honestly.
  let loaded = false;
  const frame = el.querySelector("iframe");
  frame.addEventListener("load", () => { loaded = true; rememberSource(item, opts.episode, url);
    const fz = el.querySelector(".freeze");
    if (fz) { fz.classList.add("out"); setTimeout(() => fz.remove(), 500); } });
  const loadTimer = setTimeout(() => { if (!loaded) failNext(opts); }, 10000);
  const onKey = (e) => {
    if (e.key === "Escape" && !document.fullscreenElement) closePlayer();
    if (e.key === "f" || e.key === "F") $("#p-frame")?.requestFullscreen?.().catch(() => {});
  };
  document.addEventListener("keydown", onKey);
  // Own-player sources: the pill buttons fade away on idle.
  let idleT = null;
  const wake = () => { el.classList.remove("idle"); clearTimeout(idleT);
    idleT = setTimeout(() => el.classList.add("idle"), 3000); };
  el.addEventListener("mousemove", wake); wake();
  playerCleanup = () => { document.removeEventListener("keydown", onKey);
    el.removeEventListener("mousemove", wake); clearTimeout(loadTimer); clearTimeout(idleT); };
}
function renderTrailerPlayer(item) {
  const el = $("#player");
  el.className = "pl show ready on";
  el.innerHTML = `<div class="vid" id="p-frame">
      <iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.trailer_youtube_id)}?autoplay=1&rel=0"
        allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe></div>
    <div class="top"><button class="pib" data-a="pclose" aria-label="${t("back")}"><span class="flip">${ic("chevL")}</span></button>
      <div><h4>${esc(item.title)} <span class="pbadge">${t("trailer")}</span></h4></div>
      <div class="sp" style="flex:1"></div>
      <button class="pib nb" id="p-fs" aria-label="Fullscreen">${ic("full")}</button></div>`;
  $("#p-fs").onclick = () => $("#p-frame").requestFullscreen?.().catch(() => {});
  const onKey = (e) => {
    if (e.key === "Escape" && !document.fullscreenElement) closePlayer();
    if (e.key === "f" || e.key === "F") $("#p-fs").click();
  };
  document.addEventListener("keydown", onKey);
  playerCleanup = () => document.removeEventListener("keydown", onKey);
}
function renderVideoPlayer(item, url, opts = {}) {
  const el = $("#player");
  el.className = "pl show";
  el.innerHTML = `<div class="vid"><video id="p-video" playsinline preload="auto"${opts.freeze ? ' style="opacity:0"' : ""}></video>${opts.freeze ? `<img class="freeze" src="${opts.freeze}" alt="">` : ""}</div>
    <div class="vshade"></div>
    <div class="top"><button class="pib" data-a="pclose" aria-label="${t("back")}"><span class="flip">${ic("chevL")}</span></button>
      <div><h4>${esc(item.title)}${item.episode_label ? " · " + esc(item.episode_label) : ""}</h4><small>${kindLabel(item)}${item.year ? " · " + esc(item.year) : ""} <span class="qbadge" id="p-qbadge">${opts.candidates?.[opts.candIdx] && qNum(opts.candidates[opts.candIdx]) ? qNum(opts.candidates[opts.candIdx]) + "p" : ""}</span></small></div></div>
    <div class="ov l"><div class="in"><div class="spin"></div><p>${t("loading")}</p><div class="ldb"><i></i></div></div></div>
    <div class="ov e"><div class="in"><div class="eic2">${ic("alert")}</div><h3>${t("streamFail")}</h3>
      <div style="display:flex;gap:10px"><button class="btn p" data-a="psettings">${t("settings")}</button>
      <button class="btn s" data-a="pclose">${t("back")}</button></div></div></div>
    <div class="ctl">
      <div class="tl" id="p-tl"><div class="tb"><div class="buf" id="p-buf"></div><div class="fl2" id="p-fill"></div>
        <div class="kn" id="p-kn"></div></div><div class="tip" id="p-tip">0:00</div></div>
      <div class="crow">
        <button class="pib nb" id="p-play" data-tip="Play/Pause" aria-label="Play/Pause">${ic("pause")}</button>
        <button class="pib nb" id="p-back10" data-tip="-10s" aria-label="-10s">${ic("b10")}</button>
        <button class="pib nb" id="p-fwd10" data-tip="+10s" aria-label="+10s">${ic("f10")}</button>
        <div class="vol"><button class="pib nb" id="p-mute" aria-label="Mute">${ic("vol")}</button>
          <input type="range" id="p-vol" min="0" max="100" value="100" aria-label="Volume"></div>
        <span class="tm" id="p-time">0:00 / 0:00</span>
        <div class="sp" style="flex:1"></div>
        <button class="pib nb" id="p-audiosubs" data-tip="${t("audioSubs")}" aria-label="${t("audioSubs")}">${ic("subs")}</button>
        ${opts.candidates ? `<button class="pib nb" id="p-sources" data-tip="${t("sources")}" aria-label="${t("sources")}">${ic("layers")}</button>` : ""}
        ${opts.candidates && opts.candIdx + 1 < opts.candidates.length ? `<button class="pib nb" id="p-next" data-tip="${t("nextServer")}" aria-label="${t("nextServer")}">${ic("next")}</button>` : ""}
        <button class="pib nb qbtn" id="p-quality" data-tip="${t("defQuality")}" aria-label="${t("defQuality")}" hidden>${ic("gauge")}<span id="p-qlabel"></span></button>
        <button class="pib nb" id="p-fs" data-tip="${t("fullscreen")}" aria-label="${t("fullscreen")}">${ic("full")}</button>
      </div>
    </div>
    <div class="pmenu qmenu" id="p-qmenu" hidden></div>
    <div class="aspanel" id="p-aspanel" hidden>
      <h4>${t("audioSubs")}</h4>
      <label>${t("audio")}</label>
      <div class="asopts" id="p-audioopts"></div>
      <label>${t("subtitles")}</label>
      <div class="asopts" id="p-subopts"></div>
      <div id="p-subresults"></div>
    </div>`;
  const video = $("#p-video"), playBtn = $("#p-play"), tl = $("#p-tl");
  const fill = $("#p-fill"), buf = $("#p-buf"), kn = $("#p-kn"), tip = $("#p-tip"), timeEl = $("#p-time");
  const qualityBtn = $("#p-quality"), qLabel = $("#p-qlabel"), qMenu = $("#p-qmenu");
  let hls = null, idleTimer = null, loadTimer = null, upgradeTimer = null;
  let preloadVideo = null, preloadHls = null, preloadIdx = -1;
  let revealed = !opts.freeze;
  const reveal = () => {
    if (revealed) return;
    revealed = true;
    video.style.opacity = "1";
    const fz = el.querySelector(".freeze");
    if (fz) { fz.classList.add("out"); setTimeout(() => fz.remove(), 500); }
  };
  // Spinner only if buffering actually lasts >400ms — brief seeks
  // and source switches stay clean instead of flashing Loading.
  const setState = (s) => {
    clearTimeout(loadTimer);
    if (s === "loading") {
      // Seamless switch: freeze frame covers buffering — no spinner
      // unless the new stream really stalls (>8s).
      loadTimer = setTimeout(() => {
        if (!revealed) reveal();
        el.classList.remove("ready", "error"); el.classList.add("loading");
      }, opts.seamless && !revealed ? 8000 : 400);
      return;
    }
    el.classList.remove("loading", "ready", "error"); el.classList.add(s);
  };
  setState("loading");
  const syncPlay = () => {
    playBtn.innerHTML = ic(video.paused ? "play" : "pause");
    el.classList.toggle("on", !video.paused);
  };
  if (opts.volume != null) video.volume = opts.volume;
  if (opts.muted != null) video.muted = opts.muted;
  const togglePlay = () => { video.paused ? video.play().catch(() => {}) : video.pause(); };
  playBtn.onclick = togglePlay;
  video.onclick = togglePlay;
  video.addEventListener("play", syncPlay);
  video.addEventListener("pause", syncPlay);
  video.addEventListener("canplay", () => { reveal(); setState("ready"); });
  video.addEventListener("loadedmetadata", () => {
    const badge = $("#p-qbadge");
    if (badge && video.videoHeight) badge.textContent = video.videoHeight + "p";
    if (opts.startAt && Math.abs(video.currentTime - opts.startAt) > 1)
      video.currentTime = Math.min(opts.startAt, Math.max(0, (video.duration || opts.startAt + 1) - 1));
    // Quality floor: stuck at 240p/360p is not acceptable when the
    // hundreds of background sources may do better. Keep playing,
    // watch late candidates, switch seamlessly at the same timestamp.
    if (!opts.qualityUpgraded && video.videoHeight && video.videoHeight <= 360 && playCtx) {
      const floor = video.videoHeight;
      const deadline = Date.now() + 180000;
      const check = () => {
        if (!document.body.contains(video) || Date.now() > deadline) return;
        const idx = playCtx.candidates.findIndex((c, i) =>
          i !== playCtx.idx && c.kind === "direct" && effQ(c) >= Math.max(720, floor + 240));
        if (idx >= 0) {
          toast(t("switchingServer"), "play");
          switchTo(idx, { qualityUpgraded: true });
          return;
        }
        upgradeTimer = setTimeout(check, 2000);
      };
      upgradeTimer = setTimeout(check, 1500);
    }
  });
  video.addEventListener("waiting", () => { if (!video.paused) setState("loading"); });
  video.addEventListener("playing", () => { setState("ready"); rememberSource(item, opts.episode, url); });
  video.addEventListener("error", () => { if (!failNext(opts)) setState("error"); });
  video.addEventListener("timeupdate", () => {
    if (scrubbing || seekTarget != null) return;
    const p = video.duration ? (video.currentTime / video.duration) * 100 : 0;
    fill.style.width = p + "%"; kn.style.left = p + "%";
    timeEl.textContent = `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}`;
    try {
      if (video.buffered.length && video.duration)
        buf.style.width = (video.buffered.end(video.buffered.length - 1) / video.duration) * 100 + "%";
    } catch { /* ignore */ }
  });
  // Debounced seeking: rapid clicks / arrow keys / scrub drags
  // coalesce into ONE real seek, so the stream buffers once.
  let seekTimer = null, seekTarget = null, scrubbing = false;
  const paintSeek = (p) => {
    fill.style.width = p * 100 + "%"; kn.style.left = p * 100 + "%";
    tip.style.left = p * 100 + "%";
    tip.textContent = fmtTime(p * (video.duration || 0));
    timeEl.textContent = `${fmtTime(p * (video.duration || 0))} / ${fmtTime(video.duration)}`;
  };
  const scheduleSeek = (t, delay = 180) => {
    seekTarget = Math.min(Math.max(0, t), Math.max(0, (video.duration || t + 1) - 0.5));
    if (video.duration) paintSeek(seekTarget / video.duration);
    clearTimeout(seekTimer);
    seekTimer = setTimeout(() => {
      if (seekTarget != null && Math.abs(video.currentTime - seekTarget) > 0.4)
        video.currentTime = seekTarget;
      seekTarget = null;
    }, delay);
  };
  const posOf = (e) => {
    const r = tl.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  tl.addEventListener("pointerdown", (e) => {
    scrubbing = true; tl.classList.add("scrub");
    tl.setPointerCapture?.(e.pointerId);
    scheduleSeek(posOf(e) * (video.duration || 0), 400);
  });
  tl.addEventListener("pointermove", (e) => {
    const p = posOf(e);
    tip.style.left = p * 100 + "%";
    tip.textContent = fmtTime(p * (video.duration || 0));
    if (scrubbing) scheduleSeek(p * (video.duration || 0), 400);
  });
  const endScrub = (e) => {
    if (!scrubbing) return;
    scrubbing = false; tl.classList.remove("scrub");
    scheduleSeek(posOf(e) * (video.duration || 0), 0);
  };
  tl.addEventListener("pointerup", endScrub);
  tl.addEventListener("pointercancel", endScrub);
  const jump = (d) => scheduleSeek((seekTarget ?? video.currentTime) + d, 220);
  $("#p-back10").onclick = () => jump(-10);
  $("#p-fwd10").onclick = () => jump(10);
  const volBtn = $("#p-mute"), vol = $("#p-vol");
  const syncVol = () => { volBtn.innerHTML = ic(video.muted || video.volume === 0 ? "mute" : "vol"); };
  volBtn.onclick = () => { video.muted = !video.muted; syncVol(); };
  vol.oninput = () => { video.volume = vol.value / 100; video.muted = false; syncVol(); };
  $("#p-fs").onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  };
  const wake = () => {
    el.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (!video.paused) el.classList.add("idle"); }, 2600);
  };
  el.addEventListener("mousemove", wake);
  wake();
  const isHls = !!opts.hls || /\.m3u8(\?|$)/i.test(url)
    || (() => { try { return /\.m3u8/i.test(decodeURIComponent(url)); } catch { return false; } })();
  if (isHls && window.Hls?.isSupported()) {
    hls = new window.Hls({
      maxBufferLength: 60, maxMaxBufferLength: 120,
      backBufferLength: 90, maxBufferSize: 120 * 1000 * 1000,
      maxBufferHole: 0.5, lowLatencyMode: false,
      // Optimistic start estimate so ABR opens at a high level
      // instead of ramping up from 240p.
      abrEwmaDefaultEstimate: 8000000,
      fragLoadingMaxRetry: 6, manifestLoadingMaxRetry: 4,
      levelLoadingMaxRetry: 6, fragLoadingRetryDelay: 500,
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      const levels = hls.levels || [];
      if (levels.length > 1) {
        qualityBtn.hidden = false;
        let chosen = -1;
        if (settings.quality !== "auto") {
          const want = parseInt(settings.quality, 10);
          let best = -1;
          levels.forEach((l, i) => { if (l.height && l.height <= want && (best < 0 || l.height > levels[best].height)) best = i; });
          if (best >= 0) { chosen = best; hls.currentLevel = best; }
        }
        const lvlLabel = (i) => i < 0 ? t("auto").split(" ")[0]
          : levels[i].height ? levels[i].height + "p" : Math.round(levels[i].bitrate / 1000) + "k";
        const paintQ = () => {
          qLabel.textContent = lvlLabel(chosen);
          qMenu.innerHTML = `<h6>${t("defQuality")}</h6>` +
            [-1, ...levels.map((_, i) => i)].map((i) =>
              `<button data-q="${i}" class="${i === chosen ? "on" : ""}">${i < 0 ? t("auto") : lvlLabel(i)}${i === chosen ? ic("check") : ""}</button>`).join("");
          qMenu.querySelectorAll("[data-q]").forEach((b) => b.onclick = () => {
            chosen = parseInt(b.dataset.q, 10);
            hls.currentLevel = chosen;
            qMenu.hidden = true; paintQ(); wake();
          });
        };
        paintQ();
        qualityBtn.onclick = () => { qMenu.hidden = !qMenu.hidden; asPanel.hidden = true; wake(); };
        hls.on(window.Hls.Events.LEVEL_SWITCHED, (_e, d) => {
          const badge = $("#p-qbadge"), lvl = levels[d.level];
          if (badge && lvl?.height) badge.textContent = lvl.height + "p";
          if (chosen < 0 && lvl?.height) qLabel.textContent = lvl.height + "p";
        });
      }
      if (!opts.paused) video.play().catch(() => {});
    });
    hls.on(window.Hls.Events.ERROR, (_e, data) => { if (data?.fatal && !failNext(opts)) setState("error"); });
  } else {
    video.src = url;
    if (!opts.paused) video.play().catch(() => {});
  }
  const srcBtn = $("#p-sources"); if (srcBtn) srcBtn.onclick = openCandidateSheet;
  const nextBtn = $("#p-next");
  if (nextBtn) nextBtn.onclick = () => { toast(t("switchingServer"), "play"); switchTo(opts.candIdx + 1); };
  const asPanel = $("#p-aspanel");
  // ---- seamless switching: preload the next candidate in a hidden
  // video element so switching (next server / dub / quality) starts
  // buffered at the same timestamp, crossfading over the freeze
  // frame with subtitles and volume carried over.
  function destroyPreload() {
    if (preloadHls) { preloadHls.destroy(); preloadHls = null; }
    if (preloadVideo) { preloadVideo.pause(); preloadVideo.removeAttribute("src"); preloadVideo.remove(); preloadVideo = null; }
    preloadIdx = -1;
  }
  function preloadCandidate(idx) {
    const c = playCtx?.candidates?.[idx];
    if (!c || c.kind !== "direct") return null;
    if (preloadIdx === idx && preloadVideo) return preloadVideo;
    destroyPreload();
    const pv = document.createElement("video");
    pv.className = "preloadvid";
    pv.muted = true; pv.playsInline = true; pv.preload = "metadata";
    pv.setAttribute("aria-hidden", "true");
    el.appendChild(pv);
    preloadVideo = pv; preloadIdx = idx;
    const seekNear = () => { try { pv.currentTime = Math.max(0, video.currentTime + 2); } catch { /* ignore */ } };
    pv.addEventListener("loadedmetadata", seekNear, { once: true });
    const cHls = !!c.hls || /\.m3u8(\?|$)/i.test(c.url)
      || (() => { try { return /\.m3u8/i.test(decodeURIComponent(c.url)); } catch { return false; } })();
    if (cHls && window.Hls?.isSupported()) {
      pv.preload = "auto";
      preloadHls = new window.Hls({ maxBufferLength: 30, backBufferLength: 30 });
      preloadHls.loadSource(c.url);
      preloadHls.attachMedia(pv);
    } else pv.src = c.url;
    return pv;
  }
  // Preload the likely next server right away; keep it near the
  // playhead so a switch never re-buffers from zero.
  const nextDirectIdx = () => (playCtx?.candidates || [])
    .findIndex((c, i) => i > (playCtx?.idx ?? opts.candIdx ?? 0) && c.kind === "direct");
  if (nextDirectIdx() >= 0) preloadCandidate(nextDirectIdx());
  video.addEventListener("timeupdate", () => {
    if (preloadVideo?.readyState >= 1
        && Math.abs(preloadVideo.currentTime - (video.currentTime + 3)) > 10) {
      try { preloadVideo.currentTime = video.currentTime + 3; } catch { /* ignore */ }
    }
  });
  function switchTo(idx, extra = {}) {
    const c = playCtx?.candidates?.[idx];
    if (!c) return;
    if (c.kind !== "direct") { playCandidate(idx, extra); return; }
    const pv = preloadCandidate(idx);
    let done = false;
    const go = () => {
      if (done || !document.body.contains(video)) return;
      done = true;
      playCandidate(idx, { ...extra, startAt: video.currentTime, paused: video.paused });
    };
    // Current stream keeps playing while the next buffers; switch
    // the moment it can play (2.5s cap), never a spinner.
    if (!pv || pv.readyState >= 3) go();
    else { pv.addEventListener("canplay", go, { once: true }); setTimeout(go, 2500); }
  }
  // ---- audio / subtitles panel: only what actually exists ----
  let pendingDub = null, dubTimer = null, asTimer = null;
  let loadedSubLang = null;
  const subProbe = { state: "idle", hits: { ar: [], en: [] } };
  const currentCandidate = () => playCtx?.candidates?.[playCtx.idx]
    || opts.candidates?.[opts.candIdx] || {};
  const currentAudioKind = () => audioKind(currentCandidate());
  const dubLabel = (k) => k === "ar" ? t("dubArabic") : k === "en" ? t("dubEnglish") : t("dubOriginal");
  const stateLine = document.createElement("p");
  stateLine.className = "src-note";
  const paintState = () => { stateLine.textContent =
    `${t("currentState")}: ${t("audio")} ${dubLabel(currentAudioKind())} · ${t("subtitles")} ${loadedSubLang === "ar" ? t("subArabic") : loadedSubLang === "en" ? t("subEnglish") : t("subOff")}`; };
  asPanel.appendChild(stateLine);
  function paintAudio() {
    const box = $("#p-audioopts");
    if (!box) return;
    const avail = availableAudio(playCtx?.candidates || opts.candidates || []);
    const cur = currentAudioKind();
    const searching = playCtx?.sourceRun && !playCtx.sourceRun.done;
    box.innerHTML = avail.map((a) =>
      `<button class="asopt ${a.kind === cur ? "on" : ""}" data-dub="${a.kind}">
        <span>${dubLabel(a.kind)}</span><small>${t("serversCount")(a.count)}</small>
        ${a.kind === cur ? ic("check") : ""}</button>`).join("")
      + (pendingDub && pendingDub !== cur
        ? `<p class="src-note">${t("searchingDub")}</p>` : "")
      + (avail.length === 1 && avail[0].kind === "original" && !pendingDub
        ? `<p class="src-note">${t("onlyOriginal")}${searching ? ` ${t("srcStillSearching")}` : ""}</p>` : "");
    box.querySelectorAll("[data-dub]").forEach((b) => b.onclick = () => chooseDub(b.dataset.dub));
    paintState();
  }
  function paintSubs() {
    const box = $("#p-subopts");
    if (!box) return;
    const optsList = [{ lang: "off", label: t("subOff"), count: 0 },
      ...["ar", "en"].filter((l) => subProbe.hits[l]?.length)
        .map((l) => ({ lang: l, label: l === "ar" ? t("subArabic") : t("subEnglish"),
          count: subProbe.hits[l].length }))];
    const cur = loadedSubLang || "off";
    box.innerHTML = optsList.map((o) =>
      `<button class="asopt ${o.lang === cur ? "on" : ""}" data-sub="${o.lang}">
        <span>${o.label}</span>${o.count ? `<small>${o.count}</small>` : ""}
        ${o.lang === cur ? ic("check") : ""}</button>`).join("")
      + (subProbe.state === "searching"
        ? `<p class="src-note">${t("subSearching")}</p>`
        : subProbe.state === "done" && optsList.length === 1
          ? `<p class="src-note">${t("subNone")}</p>` : "");
    box.querySelectorAll("[data-sub]").forEach((b) => b.onclick = () => chooseSub(b.dataset.sub));
    paintState();
  }
  // Native cues sit above the control bar, never under it.
  const addSubTrack = (vtt, lang = settings.subLang) => {
    for (const old of video.querySelectorAll("track")) old.remove();
    const track = document.createElement("track");
    track.kind = "subtitles"; track.label = lang; track.srclang = lang;
    track.dataset.lang = lang;
    track.src = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
    track.default = true;
    const lift = () => {
      try {
        const tt = track.track;
        if (tt?.cues) for (const cue of tt.cues) { cue.line = -4; cue.snapToLines = true; }
        if (tt) tt.mode = loadedSubLang === lang ? "showing" : "disabled";
      } catch { /* cue styling is best-effort */ }
    };
    track.addEventListener("load", lift);
    video.appendChild(track);
    setTimeout(lift, 150); setTimeout(lift, 800);
    loadedSubLang = lang;
    lastSubtitle = { key: workKey(item, opts.episode), vtt, lang };
    paintSubs();
  };
  const bestSubHit = (hits) => {
    if (!opts.episode) return hits[0];
    const words = item.title.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    return hits.find((x) => words.some((w) => (x.release || "").toLowerCase().includes(w))) || null;
  };
  async function loadSub(lang) {
    const hit = bestSubHit(subProbe.hits[lang] || []);
    if (!hit) return;
    try {
      const text = hit.download_url
        ? await invoke("download_subtitle_free", { url: hit.download_url, encoding: hit.encoding || null })
        : await invoke("download_subtitle", { apiKey: settings.osApiKey, fileId: hit.file_id });
      if (!document.body.contains(video)) return;
      addSubTrack(text.trimStart().startsWith("WEBVTT") ? text : srtToVtt(text), lang);
      toast(t("subLoaded"), "check");
    } catch { toast(t("subFail"), "alert"); }
  }
  function chooseSub(lang) {
    settings.subLang = lang; saveSettings();
    if (lang === "off") {
      loadedSubLang = null;
      for (const tr of video.textTracks) tr.mode = "disabled";
      paintSubs();
      return;
    }
    const existing = video.querySelector(`track[data-lang="${lang}"]`);
    if (existing) {
      loadedSubLang = lang;
      for (const tr of video.textTracks) tr.mode = tr === existing.track ? "showing" : "disabled";
      paintSubs();
      return;
    }
    loadSub(lang);
  }
  // Probe which subtitle languages really exist for this title, so
  // the panel never offers a language that then says "not found".
  async function probeSubs() {
    if (!invoke || !/^tt\d+$/.test(item.id)) { subProbe.state = "done"; paintSubs(); return; }
    subProbe.state = "searching"; paintSubs();
    await Promise.all(["ar", "en"].map(async (lang) => {
      try {
        let subs = await invoke("search_subtitles_free", {
          imdbId: item.id, season: opts.episode?.season ?? null,
          episode: opts.episode?.episode ?? null, language: lang,
        }).catch(() => []);
        if (!subs?.length && settings.osApiKey)
          subs = await invoke("search_subtitles", {
            apiKey: settings.osApiKey, imdbId: item.id,
            season: opts.episode?.season ?? null, episode: opts.episode?.episode ?? null,
            language: lang,
          }).catch(() => []);
        // Legacy episode search can return a wrong title; only count
        // hits whose release plausibly matches (movies are id-exact).
        subProbe.hits[lang] = opts.episode
          ? (bestSubHit(subs || []) ? subs : []) : (subs || []);
      } catch { subProbe.hits[lang] = []; }
    }));
    subProbe.state = "done";
    paintSubs();
    // Auto-load the preferred language when it really exists.
    if (settings.subLang !== "off" && !loadedSubLang
        && subProbe.hits[settings.subLang]?.length)
      loadSub(settings.subLang);
  }
  // Carried subtitle from the previous server: instant, no re-search.
  if (opts.subCarry?.vtt && settings.subLang !== "off")
    addSubTrack(opts.subCarry.vtt, opts.subCarry.lang);
  probeSubs();
  // ---- dub picking: switch to a server that actually has it, or
  // keep hunting in the background and switch seamlessly when found.
  function startDubHunt() {
    if (dubTimer || !pendingDub) return;
    const deadline = Date.now() + 180000;
    let triggered = false;
    const check = () => {
      if (!document.body.contains(video) || !pendingDub) {
        clearInterval(dubTimer); dubTimer = null; return;
      }
      const idx = (playCtx?.candidates || []).findIndex((c, i) =>
        i !== playCtx.idx && audioKind(c) === pendingDub);
      if (idx >= 0) {
        clearInterval(dubTimer); dubTimer = null;
        pendingDub = null;
        toast(t("switchingServer"), "play");
        switchTo(idx);
        return;
      }
      // Actively fetch more servers if no hunt is running.
      const key = workKey(item, opts.episode);
      if (!triggered && invoke && !inflightCandidates.has(key)) {
        triggered = true;
        collectCandidates(item, opts.episode).catch(() => {});
      }
      if (Date.now() > deadline) {
        clearInterval(dubTimer); dubTimer = null;
        pendingDub = null;
        toast(t("noDubSource"), "alert");
        paintAudio();
      }
    };
    dubTimer = setInterval(check, 1200);
    check();
  }
  function chooseDub(kind) {
    settings.dubLang = kind; saveSettings();
    if (kind === currentAudioKind()) { pendingDub = null; paintAudio(); return; }
    const idx = (playCtx?.candidates || []).findIndex((c, i) =>
      i !== playCtx.idx && audioKind(c) === kind);
    if (idx >= 0) {
      pendingDub = null;
      toast(t("switchingServer"), "play");
      switchTo(idx);
    } else {
      // Not among found streams yet: keep searching, switch when it
      // lands. The panel only listed real options, so this is the
      // preference-driven hunt (or late background results).
      pendingDub = kind;
      toast(t("searchingDub"), "play");
      paintAudio();
      startDubHunt();
    }
  }
  paintAudio(); paintSubs();
  // Preference set but current audio isn't it: hunt silently and
  // switch seamlessly when a dub server appears.
  if (settings.dubLang !== "original" && currentAudioKind() !== settings.dubLang) {
    pendingDub = settings.dubLang;
    paintAudio();
    startDubHunt();
  }
  $("#p-audiosubs").onclick = () => {
    asPanel.hidden = !asPanel.hidden; qMenu.hidden = true; wake();
    if (!asPanel.hidden) { paintAudio(); paintSubs(); }
  };
  // Late background candidates change what's really available.
  asTimer = setInterval(() => { if (!asPanel.hidden) paintAudio(); }, 2000);
  const onKey = (e) => {
    if (e.key === " ") { e.preventDefault(); togglePlay(); }
    else if (e.key === "ArrowRight") jump(10);
    else if (e.key === "ArrowLeft") jump(-10);
    else if (e.key === "m" || e.key === "M") volBtn.click();
    else if (e.key === "f" || e.key === "F") $("#p-fs").click();
    else if (e.key === "Escape" && !document.fullscreenElement) closePlayer();
    wake();
  };
  document.addEventListener("keydown", onKey);
  playerCleanup = () => {
    document.removeEventListener("keydown", onKey);
    clearTimeout(idleTimer); clearTimeout(loadTimer);
    clearTimeout(upgradeTimer); clearTimeout(seekTimer);
    clearInterval(dubTimer); clearInterval(asTimer);
    destroyPreload();
    if (hls) hls.destroy();
    video.pause(); video.removeAttribute("src");
  };
}

// ---------- routing / actions ----------

const castPhotoCache = {};
async function loadCastPhotos() {
  if (!invoke) return;
  const els = [...document.querySelectorAll("[data-cast-name]")];
  if (!els.length) return;
  const names = [...new Set(els.map((e) => e.dataset.castName))];
  const missing = names.filter((n) => !(n in castPhotoCache));
  if (missing.length) {
    try {
      const photos = await invoke("cast_photos", { names: missing });
      for (const n of missing) castPhotoCache[n] = photos?.[n] || null;
    } catch { for (const n of missing) castPhotoCache[n] = null; }
  }
  for (const el of els) {
    const url = castPhotoCache[el.dataset.castName];
    if (!url || el.querySelector("img")) continue;
    const img = document.createElement("img");
    img.loading = "lazy"; img.alt = el.dataset.castName; img.src = url;
    img.onerror = () => img.remove();
    el.appendChild(img);
  }
}

async function render() {
  clearInterval(spTimer);
  renderSide(); renderTop();
  const v = $("#view");
  let h = "";
  if (view === "home") h = `<div class="vin">${vHome()}</div>`;
  else if (["discover", "movies", "tv", "anime"].includes(view)) h = vDiscover();
  else if (view === "details") h = await vDetails(currentItem?.id, currentItem?.media_type);
  else if (view === "library") h = vLibrary();
  else if (view === "history") h = vHistory();
  else if (view === "downloads") h = vDownloads();
  else if (view === "extensions") h = vExtensions();
  else if (view === "settings") h = await vSettings();
  v.innerHTML = h;
  v.scrollTop = 0;
  v.onscroll = null;
  if (view === "details") { setupSpy(); loadCastPhotos(); }
  if (view === "extensions") {
    const q = $("#ext-q");
    if (q) q.addEventListener("input", () => {
      window.__extQ = q.value;
      const pos = q.selectionStart;
      render().then(() => { const nq = $("#ext-q"); if (nq) { nq.focus(); nq.setSelectionRange(pos, pos); } });
    });
  }
  if (view === "home") { startSpot(); setupLazyRails(); }
  if (["discover", "movies", "tv", "anime"].includes(view)) {
    paintResults();
    const q = $("#bigq");
    let qTimer = null;
    q.addEventListener("input", () => {
      D.q = q.value; paintResults();
      clearTimeout(qTimer);
      qTimer = setTimeout(() => { resetExplore(); loadMore(); }, 500);
    });
    q.addEventListener("keydown", (e) => { if (e.key === "Escape") { D.q = ""; q.value = ""; resetExplore(); paintResults(); loadMore(); } });
    if (D.q) q.focus();
    // Arriving on a catalogue tab with a query whose search has not run
    // (or a category change reset the explore state): run it now
    // instead of leaving the pending loader up forever.
    if (D.q.trim() && SEARCH.key !== D.q.trim().toLowerCase()) loadMore();
    // Arriving on a catalogue tab (sidebar / category tab) must fetch
    // that tab's catalog kind; previously only the scroll sentinel
    // loaded pages, so the tab merely client-filtered whatever mixed
    // home items were already in memory.
    else if (!D.q.trim() && EXP.key !== exploreKey()) loadMore();
  }
}
const CAT_VIEW = { all: "discover", movie: "movies", tv: "tv", anime: "anime" };
const VIEW_CAT = { discover: "all", movies: "movie", tv: "tv", anime: "anime" };
function go(to) {
  closeTrailerModal();
  if (!home && to !== "settings") return;
  view = to;
  const cat = VIEW_CAT[to];
  if (cat && cat !== D.cat) { D.cat = cat; resetExplore(); }
  render();
}
async function openDetails(id, type) {
  currentItem = byId(id) || { id, media_type: type };
  view = "details";
  await render();
}

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-a]");
  if (!el) return;
  const a = el.dataset.a, id = el.dataset.id;
  const item = id ? byId(id) || currentItem : null;
  const acts = {
    nav: () => {
      if (el.dataset.genre) { D.genres = new Set([el.dataset.genre]); D.q = ""; resetExplore(); }
      else if (VIEW_CAT[el.dataset.to] && D.genres.size) { D.genres.clear(); resetExplore(); }
      go(el.dataset.to);
    },
    sidebar: () => { settings.collapsed = !settings.collapsed; saveSettings(); renderSide(); },
    back: () => go("home"),
    keys: () => shortcuts(),
    close: () => closeModal(),
    confirm: () => { closeModal(); confirmCb?.(); },
    spot: () => { spIdx = +el.dataset.i; render(); },
    car: () => {
      const car = el.closest(".rh")?.nextElementSibling;
      if (car) car.scrollBy({ left: (settings.lang === "ar" ? -1 : 1) * +el.dataset.d * car.clientWidth * 0.8, behavior: "smooth" });
    },
    open: () => openDetails(id, el.dataset.type),
    watch: () => {
      e.stopPropagation(); closeTrailerModal();
      if (!item) return;
      if (el.dataset.season && currentItem?.id === item.id) {
        const ep = (currentItem.episodes || []).find((x) => x.season === +el.dataset.season && x.episode === +el.dataset.ep);
        if (ep) return autoPlay(currentItem, { ...ep, label: `S${ep.season} E${ep.episode}` });
      }
      autoPlay(item);
    },
    dscroll: () => document.getElementById(el.dataset.t)?.scrollIntoView({ behavior: "smooth", block: "start" }),
    epsort: () => { epDesc = !epDesc; const box = $("#episodes"); if (box && currentItem) box.innerHTML = episodesHtml(currentItem, selSeason); el.innerHTML = ic("rows") + (epDesc ? t("newestFirst") : t("oldestFirst")); },
    epdl: () => { e.stopPropagation(); toast(t("dlNone"), "download"); },
    trclose: () => closeTrailerModal(),
    episode: () => {
      if (!currentItem) return;
      const ep = (currentItem.episodes || []).find((x) => x.season === +el.dataset.season && x.episode === +el.dataset.ep);
      if (ep) autoPlay(currentItem, { ...ep, label: `S${ep.season} E${ep.episode}` });
    },
    stream: async () => {
      const st = streamPool[+el.dataset.i];
      if (!st?.url || !sourcesCtx) return;
      const { item, episode } = sourcesCtx;
      closeModal();
      // Just the video: try extracting the direct stream from the
      // server page first; its own player is only the fallback.
      if (st.kind === "embed" && invoke) {
        toast(t("findingBest"), "play");
        try {
          const links = await withTimeout(invoke("extract_stream", { url: st.url }), 4000);
          const direct = (links || []).find((l) => l.kind !== "embed");
          if (direct) {
            const c = directCandidate(direct);
            return openPlayer(item, { streamUrl: c.url, hls: c.hls, episode });
          }
        } catch { /* fall through to embed */ }
      }
      openPlayer(item, { streamUrl: st.url, embed: st.kind === "embed", hls: !!st.hls, episode });
    },
    "stream-custom": () => {
      if (!sourcesCtx) return;
      closeModal();
      openPlayer(sourcesCtx.item, { streamUrl: settings.streamUrl, episode: sourcesCtx.episode });
    },
    "src-trailer": () => { if (sourcesCtx) { closeModal(); openPlayer(sourcesCtx.item, { trailerOnly: true }); } },
    cand: () => { closeModal(); playCandidate(+el.dataset.i); },
    "src-extensions": () => { closeModal(); go("extensions"); },
    "source-add": async () => {
      const url = $("#src-url").value.trim();
      if (!url || !invoke) return;
      el.disabled = true;
      try {
        const man = await invoke("get_manifest", { url });
        const resources = (man?.resources || []).map((r) => (typeof r === "string" ? r : r?.name));
        if (!man?.name || !resources.includes("stream")) throw new Error("invalid");
        const baseUrl = url.replace(/\/manifest\.json$/i, "").replace(/\/$/, "");
        const list = sourcesList().filter((x) => x.baseUrl !== baseUrl);
        list.push({ id: baseUrl, baseUrl, name: man.name, description: man.description || "",
          version: man.version || "", enabled: true });
        saveSources(list);
        toast(t("sourceAdded"), "puzzle");
        render();
      } catch {
        toast(t("invalidSource"), "alert");
        el.disabled = false;
      }
    },
    "provider-toggle": () => {
      const st = providerState(); st[id] = !providerEnabled(id);
      localStorage.setItem("mivo-providers", JSON.stringify(st)); render();
    },
    "mega-run": () => runMegaProvider(),
    "ext-toggle": () => {
      const st = extState(); st[id] = st[id] === false ? true : false;
      localStorage.setItem("mivo-ext-state", JSON.stringify(st));
      if (id === "MegaProvider" && st[id]) { render(); runMegaProvider(); return; }
      render();
    },
    "repo-add": async () => {
      const url = $("#repo-url").value.trim();
      if (!url || !invoke) return;
      el.disabled = true;
      try {
        const repo = await invoke("fetch_repository", { url });
        if (!repo?.plugins) throw new Error("invalid");
        saveRepos([...reposList().filter((x) => x.url !== repo.url), repo]);
        toast(t("repoAdded"), "puzzle");
        render();
      } catch {
        toast(t("invalidRepo"), "alert");
        el.disabled = false;
      }
    },
    "repo-remove": () => {
      saveRepos(reposList().filter((x) => x.url !== id));
      toast(t("repoRemoved"), "trash");
      render();
    },
    "source-toggle": () => {
      saveSources(sourcesList().map((x) => x.id === id ? { ...x, enabled: !x.enabled } : x));
      render();
    },
    "source-remove": () => {
      saveSources(sourcesList().filter((x) => x.id !== id));
      toast(t("sourceRemoved"), "trash");
      render();
    },
    wl: () => {
      e.stopPropagation();
      if (!item) return;
      const added = toggleStore("mivo-list", item);
      toast(added ? t("addedLib") : t("removedLib"), "bookmark");
      syncToggleButtons("wl", item.id, added);
      if (!added) dropLibraryCard(item.id);
    },
    fav: () => {
      if (!item) return;
      const added = toggleStore("mivo-favs", item);
      toast(added ? t("addedFav") : t("removedFav"), "heart");
      syncToggleButtons("fav", item.id, added);
    },
    cat: () => {
      // Switch page with the tab so title/sidebar stay in sync and
      // the render preset can never override the choice.
      D.cat = el.dataset.k; view = CAT_VIEW[D.cat] || "discover";
      resetExplore(); render(); loadMore();
    },
    genre: () => { const g = el.dataset.g; D.genres.has(g) ? D.genres.delete(g) : D.genres.add(g); el.classList.toggle("on"); resetExplore(); paintResults(); loadMore(); },
    view: () => { D.mode = el.dataset.k; render(); },
    reset: () => { D.q = ""; D.genres.clear(); D.year = "any"; D.rating = 0; D.sort = "pop"; resetExplore(); render(); loadMore(); },
    lib: () => { libTab = el.dataset.k; render(); },
    rmhist: () => {
      localStorage.setItem("mivo-history", JSON.stringify(historyList().filter((h) => h.item.id !== id)));
      toast(t("removedHist"), "x"); render();
    },
    clearhist: () => confirmDlg(t("clearHistQ"), t("clearHistBody"), t("clearHistory"), () => {
      localStorage.setItem("mivo-history", "[]"); toast(t("histCleared"), "trash"); render();
    }),
    sec: () => { setSec = el.dataset.k; render(); },
    season: () => {
      selSeason = +el.dataset.k;
      $$("#seasons button").forEach((b) => b.classList.toggle("on", +b.dataset.k === selSeason));
      const cnt = $("#sec-ep .src-note");
      if (cnt && currentItem) cnt.textContent = t("episodesCount")((currentItem.episodes || []).filter((x) => x.season === selSeason).length);
      const box = $("#episodes");
      if (box && currentItem) box.innerHTML = episodesHtml(currentItem, selSeason);
    },
    trailer: () => { if (item) openTrailerModal(item?.trailer_youtube_id ? item : currentItem); },
    lang: () => { settings.lang = el.dataset.v; saveSettings(); applyLang(); render(); },
    "stream-save": () => {
      settings.streamUrl = $("#stream-url").value.trim(); saveSettings();
      const s = $("#stream-saved"); s.textContent = t("saved");
      setTimeout(() => (s.textContent = ""), 2000);
    },
    "stream-clear": () => { $("#stream-url").value = ""; settings.streamUrl = ""; saveSettings(); },
    "os-save": () => {
      settings.osApiKey = $("#os-key").value.trim(); saveSettings();
      const n = $("#os-saved"); if (n) { n.textContent = t("saved"); setTimeout(() => (n.textContent = ""), 2000); }
    },
    "stream-test": () => {
      settings.streamUrl = $("#stream-url").value.trim(); saveSettings();
      openPlayer({ id: "__test__", title: t("testStream"), media_type: "movie" });
    },
    prof: () => { setSec = "account"; go("settings"); },
    "google-save": () => {
      settings.googleClientId = $("#g-client-id").value.trim();
      settings.googleClientSecret = $("#g-client-secret").value.trim();
      saveSettings();
      const n = $("#g-saved"); if (n) { n.textContent = t("saved"); setTimeout(() => (n.textContent = ""), 2000); }
    },
    "google-console": async () => {
      try { await invoke?.("open_external", { url: "https://console.cloud.google.com/apis/credentials" }); }
      catch (e) { toast(String(e), "alert"); }
    },
    "google-open": async () => {
      try { await invoke?.("open_external", { url: el.dataset.url }); }
      catch (e) { toast(String(e), "alert"); }
    },
    "google-import": () => {
      const raw = $("#g-json").value.trim();
      let id = "", secret = "";
      try {
        const j = JSON.parse(raw);
        const c = j.installed || j.web || j;
        id = (c.client_id || "").trim(); secret = (c.client_secret || "").trim();
      } catch {
        const m = raw.match(/[\w-]+\.apps\.googleusercontent\.com/);
        if (m) id = m[0];
      }
      if (!id) { toast(t("gImportFail"), "alert"); return; }
      settings.googleClientId = id;
      if (secret) settings.googleClientSecret = secret;
      saveSettings();
      $("#g-client-id").value = id;
      if (secret) $("#g-client-secret").value = secret;
      $("#g-json").value = "";
      toast(t("gImported"), "check");
    },
    "google-advanced": () => { gAdv = !gAdv; render(); },
    "google-signin": async () => {
      const idEl = $("#g-client-id"), secEl = $("#g-client-secret");
      if (idEl && secEl) {
        settings.googleClientId = idEl.value.trim();
        settings.googleClientSecret = secEl.value.trim();
        saveSettings();
      }
      if (!invoke) { toast(t("needApp"), "alert"); return; }
      const btn = $("#g-signin"), st = $("#g-status");
      if (btn) btn.disabled = true;
      if (st) st.textContent = t("signingIn");
      try {
        const r = await invoke("google_sign_in", googleCreds());
        saveGoogleAccount({ name: r.name, email: r.email, picture: r.picture,
          accessToken: r.access_token, refreshToken: r.refresh_token,
          expiresAt: Date.now() + (r.expires_in || 3600) * 1000 });
        toast(t("signedInAs"), "check");
        render();
      } catch (e) {
        if (st) st.textContent = `${t("signInFail")}: ${e}`;
        if (btn) btn.disabled = false;
      }
    },
    "google-signout": () => { saveGoogleAccount(null); toast(t("signedOut"), "check"); render(); },
    pclose: () => closePlayer(),
    psettings: () => { closePlayer(); setSec = "playback"; go("settings"); },
    retry: () => load(),
  };
  if (acts[a]) { if (a !== "watch" && a !== "wl") e.preventDefault(); acts[a](); }
});
document.addEventListener("dragover", (e) => { if (e.target.id === "g-json") e.preventDefault(); });
document.addEventListener("drop", async (e) => {
  if (e.target.id !== "g-json") return;
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f) e.target.value = await f.text();
});
document.addEventListener("change", (e) => {
  const el = e.target.closest("[data-a]");
  if (!el) return;
  if (el.dataset.a === "sel2") { D[el.dataset.k] = el.dataset.k === "rating" ? +el.value : el.value; paintResults(); }
  if (el.dataset.a === "sel") { settings[el.dataset.k] = ["spoilers","fullscreenOnPlay"].includes(el.dataset.k) ? el.value === "on" : el.value; saveSettings(); }
});
document.addEventListener("keydown", (e) => {
  const playerOpen = $("#player").classList.contains("show");
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    const inp = $("#tsearch"); inp?.focus(); inp?.select();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
    e.preventDefault();
    settings.collapsed = !settings.collapsed; saveSettings(); renderSide();
    return;
  }
  if (playerOpen) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "");
  if (e.key === "?" && !typing) shortcuts();
  if (e.key === "Escape") { if ($("#trl")) closeTrailerModal(); else if ($("#modal")) closeModal(); else if (view === "details") go("home"); }
  if (e.key === "Enter" && document.activeElement?.classList?.contains("er")) document.activeElement.click();
});

// ---------- custom titlebar (decorations off) ----------
function initTitlebar() {
  const win = window.__TAURI__?.window?.getCurrentWindow?.();
  const bar = $("#titlebar");
  if (!bar) return;
  if (!win) { bar.style.display = "none"; return; } // plain-browser preview: no fake controls
  const maxBtn = $("#tb-max"), maxPath = $("#tb-max-path");
  const syncMax = async () => {
    try {
      const maxed = await win.isMaximized();
      maxPath.setAttribute("d", maxed ? "M3.5 1.5h5v5h-5zM1.5 3.5h5v5h-5z" : "M1.5 1.5h7v7h-7z");
      maxBtn.setAttribute("aria-label", maxed ? "Restore" : "Maximize");
      maxBtn.title = maxed ? "Restore" : "Maximize";
    } catch { /* keep default icon */ }
  };
  $("#tb-min").addEventListener("click", () => win.minimize().catch(() => {}));
  maxBtn.addEventListener("click", () => win.toggleMaximize().then(syncMax).catch(() => {}));
  $("#tb-close").addEventListener("click", () => win.close().catch(() => {}));
  // Double-click on the drag region toggles maximize via Tauri's built-in
  // drag-region handling; onResized keeps the icon in sync.
  win.onResized?.(() => syncMax());
  syncMax();
}

// ---------- boot ----------
function skeleton() {
  $("#view").innerHTML = `<div class="vin"><div class="sk skspot"></div>
    <div class="rh"><h2>&nbsp;</h2></div><div class="skrow">${'<div class="sk skc"></div>'.repeat(6)}</div></div>`;
}
async function load() {
  renderSide(); renderTop();
  if (!invoke) {
    $("#view").innerHTML = Empty("alert", t("needApp"), "", `<button class="btn p" data-a="retry">${t("retry")}</button>`);
    return;
  }
  skeleton();
  try {
    home = await invoke("get_home");
    const seen = new Set();
    allItems = home.rails.flatMap((r) => r.items).filter((i) => !seen.has(i.id) && seen.add(i.id));
    view = ["home", "discover", "library"].includes(settings.startup) ? settings.startup : "home";
    render();
  } catch (err) {
    $("#view").innerHTML = Empty("alert", typeof err === "string" ? err : t("loadFail"), "",
      `<button class="btn p" data-a="retry">${t("retry")}</button>`);
  }
}
// Refresh an expired Google session silently at boot (refresh token local).
async function refreshGoogle() {
  const g = googleAccount();
  if (!invoke || !g?.refreshToken) return;
  if (g.expiresAt && g.expiresAt > Date.now() + 60000) return;
  try {
    const r = await invoke("google_refresh", { ...googleCreds(), refreshToken: g.refreshToken });
    saveGoogleAccount({ name: r.name || g.name, email: r.email || g.email,
      picture: r.picture || g.picture, accessToken: r.access_token,
      refreshToken: r.refresh_token || g.refreshToken,
      expiresAt: Date.now() + (r.expires_in || 3600) * 1000 });
    renderSide();
  } catch { /* keep profile; user can sign in again from Settings */ }
}
applyLang();
initTitlebar();
load();
refreshGoogle();
