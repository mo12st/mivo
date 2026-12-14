/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mivo2

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.ui.result.getId
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.ui.APIRepository
import com.lagradost.cloudstream3.ui.mira.MiraContentFilter
import com.lagradost.cloudstream3.utils.AppContextUtils.filterProviderByPreferredMedia
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.mira.app.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

enum class Mivo2Tab(val label: String, val iconRes: Int) {
    Home("الرئيسية", R.drawable.ic_tab_home),
    Discover("اكتشف", R.drawable.ic_tab_discover),
    Movies("أفلام", R.drawable.baseline_theaters_24),
    Tv("مسلسلات", R.drawable.ic_baseline_tv_24),
    Anime("أنمي", R.drawable.ic_baseline_film_roll_24),
    Library("مكتبتي", R.drawable.ic_tab_library),
    Settings("الإعدادات", R.drawable.ic_tab_settings),
}

/** What Home (and the type tabs, which filter these rails) render from. */
data class Mivo2HomeData(
    val rails: List<Mivo2RailData> = emptyList(),
    val spotlight: List<SearchResponse> = emptyList(),
    /** False while no provider is loaded yet (plugins still starting / none installed). */
    val providersReady: Boolean = false,
    /** True when providers answered but gave nothing usable. */
    val failed: Boolean = false,
)

sealed interface Mivo2HomeState {
    data object Loading : Mivo2HomeState
    data class Ready(val data: Mivo2HomeData) : Mivo2HomeState
}

/** Type sets behind the Movies / TV / Anime tabs. */
fun mivo2TypesFor(tab: Mivo2Tab): Set<TvType> = when (tab) {
    Mivo2Tab.Movies -> setOf(TvType.Movie, TvType.AnimeMovie, TvType.Documentary)
    Mivo2Tab.Tv -> setOf(TvType.TvSeries, TvType.Cartoon, TvType.AsianDrama)
    Mivo2Tab.Anime -> setOf(TvType.Anime, TvType.OVA, TvType.AnimeMovie)
    else -> emptySet()
}

private const val HOME_PROVIDER_CAP = 6
private const val HOME_PROVIDER_TIMEOUT_MS = 25_000L
private const val HOME_RAIL_CAP = 14
private const val HOME_RAIL_ITEMS_CAP = 30

/** All loaded providers, snapshotted under the same lock the search screen uses. */
fun mivo2AllProviders(): List<MainAPI> =
    APIHolder.apis.withLock { APIHolder.apis.toList() }

/**
 * Providers allowed to feed a surface, honoring the user's preferred-media and
 * language settings exactly like the old Home/Search screens did.
 */
fun mivo2Providers(context: Context, homePageRequired: Boolean): List<MainAPI> =
    runCatching { context.filterProviderByPreferredMedia(homePageRequired) }
        .getOrElse {
            mivo2AllProviders().filter { api -> api.hasMainPage || !homePageRequired }
        }

/** Identity of a work across providers, for de-duplication (never shown). */
fun mivo2WorkKey(item: SearchResponse): String =
    item.name.trim().lowercase().replace(Regex("\\s+"), " ") + "|" + (item.type?.name ?: "")

fun mivo2Visible(context: Context, item: SearchResponse): Boolean =
    item.name.isNotBlank() && !MiraContentFilter.isHidden(context, item.name, item.type)

/**
 * A rail title must never carry a source name onto the surface. Providers name
 * their sections freely ("Trending on X", "X - Latest"), so the provider's own
 * name is cut out; what is left, cleaned of dangling separators, is the title.
 * If nothing meaningful remains, the rail gets a neutral Arabic title.
 */
private fun scrubRailTitle(raw: String, providerName: String): String {
    var title = raw.trim()
    if (providerName.isNotBlank()) {
        title = title.replace(providerName, "", ignoreCase = true)
    }
    title = title.trim(' ', '-', '–', '—', '|', ':', '•', '/').replace(Regex("\\s+"), " ")
    return title.ifBlank { "مختارات لك" }
}

/**
 * Loads the real home: the user's chosen home provider first (the old Home's
 * contract), then the other preferred providers, in parallel with a per-provider
 * timeout so one slow source cannot hold the screen hostage. Rails with the same
 * title merge; works de-duplicate across rails; the spotlight is the first
 * poster-bearing works from the merged rails. No placeholder data anywhere:
 * an empty result is reported as empty.
 */
suspend fun mivo2LoadHome(context: Context): Mivo2HomeData = withContext(Dispatchers.IO) {
    val preferred = runCatching { DataStoreHelper.currentHomePage }.getOrNull()
        ?.let { APIHolder.getApiFromNameNull(it) }
        ?.takeIf { it.hasMainPage }
    val providers = (listOfNotNull(preferred) + mivo2Providers(context, homePageRequired = true))
        .distinctBy { it.name }
        .take(HOME_PROVIDER_CAP)
    if (providers.isEmpty()) {
        return@withContext Mivo2HomeData(providersReady = false)
    }

    val perProvider = coroutineScope {
        providers.map { api ->
            async {
                val result = withTimeoutOrNull(HOME_PROVIDER_TIMEOUT_MS) {
                    APIRepository(api).getMainPage(1, null)
                }
                val responses = (result as? Resource.Success)?.value.orEmpty()
                responses.filterNotNull().flatMap { response ->
                    response.items.map { list ->
                        Mivo2RailData(
                            title = scrubRailTitle(list.name, api.name),
                            items = list.list.filter { mivo2Visible(context, it) },
                            horizontalImages = list.isHorizontalImages,
                        )
                    }
                }
            }
        }.awaitAll()
    }

    val seenWorks = mutableSetOf<String>()
    val merged = LinkedHashMap<String, Mivo2RailData>()
    for (rail in perProvider.flatten()) {
        val fresh = rail.items.filter { seenWorks.add(mivo2WorkKey(it)) }
        if (fresh.isEmpty()) continue
        val key = rail.title.lowercase()
        val existing = merged[key]
        merged[key] = if (existing == null) {
            rail.copy(items = fresh.take(HOME_RAIL_ITEMS_CAP))
        } else {
            existing.copy(
                items = (existing.items + fresh).take(HOME_RAIL_ITEMS_CAP),
            )
        }
    }
    val rails = merged.values.take(HOME_RAIL_CAP)
    val spotlight = rails.asSequence()
        .flatMap { it.items.asSequence() }
        .filter { !it.posterUrl.isNullOrBlank() }
        .distinctBy { mivo2WorkKey(it) }
        .take(6)
        .toList()
    Mivo2HomeData(
        rails = rails,
        spotlight = spotlight,
        providersReady = true,
        failed = rails.isEmpty(),
    )
}

/**
 * The Mivo 2 shell: internal navigation state only (no NavController), a top bar
 * with the wordmark and the extensions entry, and the seven-tab bottom bar.
 * Selecting any work anywhere opens Details over the shell; system back unwinds
 * Details -> Extensions -> tab -> Home before leaving the activity.
 *
 * Library / Settings / Details / Extensions are sibling screens in this package
 * (MivoLibraryScreen, MivoSettingsScreen, MivoDetailsScreen, MivoExtensionsScreen).
 */
@Composable
fun MivoShell() {
    val context = LocalContext.current
    var tab by remember { mutableStateOf(Mivo2Tab.Home) }
    var selected by remember { mutableStateOf<SearchResponse?>(null) }
    var showExtensions by remember { mutableStateOf(false) }
    var playback by remember { mutableStateOf<MivoPlaybackRequest?>(null) }
    var homeState by remember { mutableStateOf<Mivo2HomeState>(Mivo2HomeState.Loading) }
    var loadKey by remember { mutableIntStateOf(0) }

    LaunchedEffect(loadKey) {
        if (homeState !is Mivo2HomeState.Ready) homeState = Mivo2HomeState.Loading
        homeState = Mivo2HomeState.Ready(mivo2LoadHome(context))
    }

    // Plugins load in stages after process start; when they land (or reload),
    // refetch home instead of sitting on an empty shell forever.
    DisposableEffect(Unit) {
        val onPlugins: (Boolean) -> Unit = { forceReload ->
            val ready = (homeState as? Mivo2HomeState.Ready)?.data
            if (forceReload || ready == null || ready.rails.isEmpty()) loadKey++
        }
        MainActivity.afterPluginsLoadedEvent += onPlugins
        MainActivity.mainPluginsLoadedEvent += onPlugins
        onDispose {
            MainActivity.afterPluginsLoadedEvent -= onPlugins
            MainActivity.mainPluginsLoadedEvent -= onPlugins
        }
    }

    BackHandler(enabled = playback != null || selected != null || showExtensions || tab != Mivo2Tab.Home) {
        when {
            playback != null -> playback = null
            selected != null -> selected = null
            showExtensions -> showExtensions = false
            else -> tab = Mivo2Tab.Home
        }
    }

    val openItem: (SearchResponse) -> Unit = { selected = it }
    val refreshHome: () -> Unit = { loadKey++ }

    Column(modifier = Modifier.fillMaxSize()) {
        if (selected == null && playback == null) {
            Mivo2TopBar(
                tab = tab,
                onExtensions = { showExtensions = true },
                onRefresh = if (tab == Mivo2Tab.Home) refreshHome else null,
            )
        }
        Box(modifier = Modifier.weight(1f)) {
            when {
                playback != null -> MivoPlayerHost(playback!!, onExit = { playback = null })
                selected != null -> MivoDetailsScreen(
                    item = selected!!,
                    onBack = { selected = null },
                    onPlay = { response, season, episode ->
                        playback = MivoPlaybackRequest.from(
                            response, season, episode,
                            dubStatus = DataStoreHelper.getDub(response.getId()),
                        )
                    },
                )
                showExtensions -> MivoExtensionsScreen(onBack = { showExtensions = false })
                else -> when (tab) {
                    Mivo2Tab.Home -> Mivo2HomeScreen(
                        state = homeState,
                        onItem = openItem,
                        onRetry = refreshHome,
                        onDiscover = { tab = Mivo2Tab.Discover },
                    )
                    Mivo2Tab.Discover -> Mivo2DiscoverScreen(onItem = openItem)
                    Mivo2Tab.Movies, Mivo2Tab.Tv, Mivo2Tab.Anime -> Mivo2CategoryScreen(
                        tab = tab,
                        homeState = homeState,
                        onItem = openItem,
                        onRetryHome = refreshHome,
                    )
                    Mivo2Tab.Library -> MivoLibraryScreen(onOpen = openItem)
                    Mivo2Tab.Settings -> MivoSettingsScreen(onExtensions = { showExtensions = true })
                }
            }
        }
        if (selected == null && playback == null && !showExtensions) {
            Mivo2BottomBar(tab = tab, onTab = { tab = it })
        }
    }
}

@Composable
private fun Mivo2TopBar(
    tab: Mivo2Tab,
    onExtensions: () -> Unit,
    onRefresh: (() -> Unit)?,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Mivo2Wordmark(textSize = 22)
        Spacer(Modifier.weight(1f))
        if (tab != Mivo2Tab.Home) {
            Text(
                text = tab.label,
                style = MaterialTheme.typography.titleMedium,
                color = Mivo2Colors.Muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.size(12.dp))
        }
        if (onRefresh != null) {
            Mivo2IconButton(
                iconRes = R.drawable.ic_baseline_autorenew_24,
                description = "تحديث",
                onClick = onRefresh,
            )
            Spacer(Modifier.size(8.dp))
        }
        Mivo2IconButton(
            iconRes = R.drawable.ic_baseline_extension_24,
            description = "الإضافات",
            onClick = onExtensions,
        )
    }
}

@Composable
fun Mivo2IconButton(iconRes: Int, description: String, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(Mivo2Colors.Graphite)
            .border(1.dp, Mivo2Colors.Line, RoundedCornerShape(11.dp))
            .clickable { onClick() },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = description,
            tint = Mivo2Colors.Muted,
            modifier = Modifier.size(20.dp),
        )
    }
}

@Composable
private fun Mivo2BottomBar(tab: Mivo2Tab, onTab: (Mivo2Tab) -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(Mivo2Colors.Bg2.copy(alpha = 0.97f)),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(Mivo2Colors.Line),
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 4.dp, vertical = 6.dp),
        ) {
            Mivo2Tab.entries.forEach { entry ->
                val active = entry == tab
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable { onTab(entry) }
                        .padding(vertical = 6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Icon(
                        painter = painterResource(entry.iconRes),
                        contentDescription = entry.label,
                        tint = if (active) Mivo2Colors.Red else Mivo2Colors.Muted,
                        modifier = Modifier.size(23.dp),
                    )
                    Spacer(Modifier.height(3.dp))
                    Text(
                        text = entry.label,
                        style = MaterialTheme.typography.labelSmall,
                        color = if (active) Mivo2Colors.Ivory else Mivo2Colors.Muted,
                        maxLines = 1,
                    )
                    Spacer(Modifier.height(3.dp))
                    if (active) {
                        Mivo2SignalDot()
                    } else {
                        Spacer(Modifier.height(5.dp))
                    }
                }
            }
        }
    }
}
