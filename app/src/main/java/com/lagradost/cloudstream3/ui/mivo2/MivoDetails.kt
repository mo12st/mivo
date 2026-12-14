/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 *
 * New Android details surface (mivo2), desktop-like and Arabic-first RTL:
 * a cinematic backdrop dissolving into Obsidian, poster + title block, an
 * Ivory Play, Graphite action tiles (My List / Watched / Favorite / Not for
 * me), genre pills, a circular cast rail with Favorite Characters hearts,
 * dub + season chips and episode cards with real progress. The screen loads
 * the title itself through the provider that owns [item]; a source/provider
 * name is never drawn, and every control writes the same stores the rest of
 * the app reads (bookmarks, favorites, MiraLibraryLists).
 */
package com.lagradost.cloudstream3.ui.mivo2

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.lagradost.cloudstream3.APIHolder.getApiFromNameNull
import com.lagradost.cloudstream3.APIHolder.unixTimeMS
import com.lagradost.cloudstream3.AnimeLoadResponse
import com.lagradost.cloudstream3.DubStatus
import com.lagradost.cloudstream3.Episode
import com.lagradost.cloudstream3.EpisodeResponse
import com.lagradost.cloudstream3.LoadResponse
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.MovieLoadResponse
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.ShowStatus
import com.lagradost.cloudstream3.TvSeriesLoadResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.ui.APIRepository
import com.lagradost.cloudstream3.ui.WatchType
import com.lagradost.cloudstream3.ui.mira.MiraFavoriteCharacter
import com.lagradost.cloudstream3.ui.mira.MiraLibraryLists
import com.lagradost.cloudstream3.ui.mira.MiraNotInterestedTitle
import com.lagradost.cloudstream3.ui.result.VideoWatchState
import com.lagradost.cloudstream3.ui.result.getId
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.mihon.presentation.settings.collectAsState
import com.mira.app.R
import com.mira.shared.rememberAppSettings
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val Obsidian = Color(0xFF101012)
private val Panel = Color(0xFF151518)
private val Graphite = Color(0xFF202024)
private val Crimson = Color(0xFF761D2C)
private val AccentRed = Color(0xFFF04452)
private val Ivory = Color(0xFFF2EEEE)
private val Muted = Ivory.copy(alpha = 0.62f)
private val Faint = Ivory.copy(alpha = 0.42f)
private val Line = Ivory.copy(alpha = 0.07f)
private val Pad = 20.dp

/** One playable episode row, normalised across TvSeries/Anime responses. */
private data class EpRow(
    val episode: Episode,
    val number: Int,
    val season: Int?,
    val progress: Float?,
    val watched: Boolean,
)

@Composable
fun MivoDetailsScreen(
    item: SearchResponse,
    onBack: () -> Unit,
    onPlay: (LoadResponse, Int?, Int?) -> Unit,
) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        DetailsBody(item = item, onBack = onBack, onPlay = onPlay)
    }
}

@Composable
private fun DetailsBody(
    item: SearchResponse,
    onBack: () -> Unit,
    onPlay: (LoadResponse, Int?, Int?) -> Unit,
) {
    // "More like this" opens inside this screen; the back stack is ours
    // until it empties, then the host's onBack runs.
    var current by remember(item) { mutableStateOf(item) }
    val stack = remember(item) { mutableStateListOf<SearchResponse>() }
    fun goBack() {
        val previous = stack.lastOrNull()
        if (previous != null) {
            stack.removeAt(stack.lastIndex)
            current = previous
        } else {
            onBack()
        }
    }
    BackHandler(enabled = stack.isNotEmpty()) { goBack() }

    var load by remember(current) { mutableStateOf<LoadResponse?>(null) }
    var loading by remember(current) { mutableStateOf(true) }
    var failed by remember(current) { mutableStateOf(false) }
    var retry by remember(current) { mutableIntStateOf(0) }

    LaunchedEffect(current.url, current.apiName, retry) {
        loading = true
        failed = false
        val api = getApiFromNameNull(current.apiName)
        if (api == null) {
            load = null
            loading = false
            failed = true
            return@LaunchedEffect
        }
        when (val result = APIRepository(api).load(current.url)) {
            is Resource.Success -> {
                load = result.value
                loading = false
            }
            else -> {
                load = null
                loading = false
                failed = true
            }
        }
    }

    val settings = rememberAppSettings()
    val castEnabled by settings.ui.castEnabled.collectAsState()
    val listRevision by MiraLibraryLists.revision.collectAsState()

    val response = load
    val mainId = remember(response) { response?.getId() }

    // --- Library state for this title (re-read after every toggle) ---
    var localRevision by remember(current) { mutableIntStateOf(0) }
    val watchType = remember(mainId, localRevision) {
        mainId?.let { DataStoreHelper.getResultWatchState(it) } ?: WatchType.NONE
    }
    val isFavorite = remember(mainId, localRevision) {
        mainId != null && DataStoreHelper.getFavoritesData(mainId) != null
    }
    val notInterested = remember(response, current, listRevision, localRevision) {
        MiraLibraryLists.isNotInterested(response?.name ?: current.name, response?.url ?: current.url)
    }

    fun writeWatchStatus(status: WatchType) {
        val resp = response ?: return
        val id = mainId ?: return
        DataStoreHelper.setResultWatchState(id, status.internalId)
        if (status != WatchType.NONE) {
            val existing = DataStoreHelper.getBookmarkedData(id)
            DataStoreHelper.setBookmarkedData(
                id,
                DataStoreHelper.BookmarkedData(
                    bookmarkedTime = existing?.bookmarkedTime ?: unixTimeMS,
                    id = id,
                    latestUpdatedTime = unixTimeMS,
                    name = resp.name,
                    url = resp.url,
                    apiName = resp.apiName,
                    type = resp.type,
                    posterUrl = resp.posterUrl,
                    year = resp.year,
                    syncData = resp.syncData,
                    plot = resp.plot,
                    score = resp.score,
                    tags = resp.tags,
                ),
            )
        }
        MainActivity.bookmarksUpdatedEvent(true)
        MainActivity.reloadLibraryEvent(true)
        localRevision++
    }

    fun toggleFavorite() {
        val resp = response ?: return
        val id = mainId ?: return
        if (DataStoreHelper.getFavoritesData(id) != null) {
            DataStoreHelper.removeFavoritesData(id)
        } else {
            DataStoreHelper.setFavoritesData(
                id,
                DataStoreHelper.FavoritesData(
                    favoritesTime = unixTimeMS,
                    id = id,
                    latestUpdatedTime = unixTimeMS,
                    name = resp.name,
                    url = resp.url,
                    apiName = resp.apiName,
                    type = resp.type,
                    posterUrl = resp.posterUrl,
                    year = resp.year,
                    syncData = resp.syncData,
                    plot = resp.plot,
                    score = resp.score,
                    tags = resp.tags,
                ),
            )
        }
        MainActivity.reloadLibraryEvent(true)
        localRevision++
    }

    // --- Episodes, normalised ---
    val dubOptions = remember(response) {
        (response as? AnimeLoadResponse)?.episodes
            ?.filterValues { it.isNotEmpty() }
            ?.keys
            ?.sortedBy { it.id }
            .orEmpty()
    }
    var dub by remember(response) {
        mutableStateOf(
            mainId?.let { DataStoreHelper.getDub(it) }
                ?.takeIf { it in dubOptions }
                ?: dubOptions.firstOrNull { it == DubStatus.Subbed }
                ?: dubOptions.firstOrNull()
                ?: DubStatus.None,
        )
    }

    val allEpisodes = remember(response, dub, localRevision) {
        episodeRows(response, mainId, dub)
    }
    val seasons = remember(allEpisodes) {
        allEpisodes.map { it.season }.distinct()
    }
    val nextUp = remember(allEpisodes) {
        allEpisodes.firstOrNull { (it.progress ?: 0f) in 0.01f..0.95f }
            ?: allEpisodes.firstOrNull { !it.watched }
            ?: allEpisodes.firstOrNull()
    }
    var selectedSeason by remember(response, dub) {
        mutableStateOf(nextUp?.season ?: seasons.firstOrNull())
    }
    // Keep the selection valid when the dub/season set changes under us.
    LaunchedEffect(seasons) {
        if (selectedSeason !in seasons) selectedSeason = seasons.firstOrNull()
    }
    val visibleEpisodes = allEpisodes.filter { it.season == selectedSeason }
    var plotExpanded by remember(response) { mutableStateOf(false) }
    val similar = remember(response, listRevision) {
        MiraLibraryLists.hideNotInterested(
            response?.recommendations.orEmpty(),
            name = { it.name },
            url = { it.url },
        )
    }

    val title = response?.name ?: current.name
    val poster = response?.posterUrl ?: current.posterUrl
    val backdrop = response?.backgroundPosterUrl ?: poster
    val type = response?.type ?: current.type
    val isMovieLike = response is MovieLoadResponse ||
        type == TvType.Movie || type == TvType.AnimeMovie ||
        type == TvType.Live || type == TvType.Torrent || type == TvType.Video
    val canPlay = response?.let { !it.comingSoon } == true &&
        (isMovieLike || allEpisodes.isNotEmpty())

    val playLabel = when {
        response?.comingSoon == true -> "قريبًا"
        loading -> "بنحمّل…"
        failed -> "مش متاح دلوقتي"
        !isMovieLike && nextUp != null && (nextUp.progress ?: 0f) in 0.01f..0.95f ->
            "كمّل ⁦S${nextUp.season ?: 1} · E${nextUp.number}⁩"
        !isMovieLike && nextUp != null && allEpisodes.any { it.watched } ->
            "شغّل ⁦S${nextUp.season ?: 1} · E${nextUp.number}⁩"
        else -> "شغّل"
    }

    Box(Modifier.fillMaxSize().background(Obsidian)) {
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 48.dp),
        ) {
            item {
                Header(
                    title = title,
                    poster = poster,
                    backdrop = backdrop,
                    kind = kindLabel(type),
                    rating = (response?.score ?: current.score)
                        ?.toFloat(10)?.takeIf { it > 0f }
                        ?.let { String.format(Locale.US, "%.1f", it) },
                    meta = metaLine(response, current),
                    onBack = ::goBack,
                )
            }

            item {
                Column(
                    Modifier.padding(start = Pad, end = Pad, top = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    PlayButton(
                        label = playLabel,
                        enabled = canPlay,
                        loading = loading,
                        onClick = {
                            val resp = response ?: return@PlayButton
                            if (isMovieLike || nextUp == null) {
                                onPlay(resp, null, null)
                            } else {
                                onPlay(resp, nextUp.season, nextUp.number)
                            }
                        },
                    )

                    if (failed) {
                        ErrorCard(onRetry = { retry++ })
                    }

                    // Secondary actions: real stores, disabled until the
                    // title has loaded (they need its id/metadata).
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        val inList = watchType == WatchType.PLANTOWATCH ||
                            watchType == WatchType.WATCHING ||
                            watchType == WatchType.ONHOLD
                        ActionTile(
                            label = if (inList) "في قائمتي" else "قائمتي",
                            icon = if (inList) R.drawable.ic_baseline_bookmark_24
                            else R.drawable.ic_baseline_bookmark_border_24,
                            active = inList,
                            enabled = response != null,
                            modifier = Modifier.weight(1f),
                        ) {
                            writeWatchStatus(
                                if (inList) WatchType.NONE else WatchType.PLANTOWATCH,
                            )
                        }
                        val watched = watchType == WatchType.COMPLETED
                        ActionTile(
                            label = if (watched) "اتشاف ✓" else "شفته",
                            icon = R.drawable.ic_baseline_check_24,
                            active = watched,
                            enabled = response != null,
                            modifier = Modifier.weight(1f),
                        ) {
                            writeWatchStatus(
                                if (watched) WatchType.PLANTOWATCH else WatchType.COMPLETED,
                            )
                        }
                        ActionTile(
                            label = if (isFavorite) "مفضّل ✓" else "المفضلة",
                            icon = if (isFavorite) R.drawable.ic_baseline_favorite_24
                            else R.drawable.ic_baseline_favorite_border_24,
                            active = isFavorite,
                            enabled = response != null,
                            modifier = Modifier.weight(1f),
                        ) { toggleFavorite() }
                        ActionTile(
                            label = if (notInterested) "مخفي ✓" else "مش ليا",
                            icon = R.drawable.ic_baseline_visibility_off_24,
                            active = notInterested,
                            enabled = response != null,
                            modifier = Modifier.weight(1f),
                        ) {
                            val resp = response ?: return@ActionTile
                            MiraLibraryLists.toggleNotInterested(
                                MiraNotInterestedTitle(
                                    name = resp.name,
                                    url = resp.url,
                                    // Stored only so Library can reopen it;
                                    // never drawn on the surface.
                                    apiName = resp.apiName,
                                    posterUrl = resp.posterUrl,
                                    year = resp.year,
                                    typeName = resp.type.name,
                                    tags = resp.tags.orEmpty(),
                                ),
                            )
                            localRevision++
                        }
                    }

                    response?.plot?.takeIf { it.isNotBlank() }?.let { plot ->
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(
                                text = plot,
                                color = Ivory.copy(alpha = 0.84f),
                                fontSize = 15.sp,
                                lineHeight = 25.sp,
                                maxLines = if (plotExpanded) Int.MAX_VALUE else 4,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (plot.length > 220) {
                                Text(
                                    text = if (plotExpanded) "اقرأ أقل" else "اقرأ المزيد",
                                    color = AccentRed,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable { plotExpanded = !plotExpanded }
                                        .padding(vertical = 2.dp),
                                )
                            }
                        }
                    }

                    response?.tags?.filter { it.isNotBlank() }?.takeIf { it.isNotEmpty() }
                        ?.let { tags ->
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                tags.forEach { tag ->
                                    Box(
                                        Modifier
                                            .clip(RoundedCornerShape(50))
                                            .background(Ivory.copy(alpha = 0.08f))
                                            .padding(horizontal = 13.dp, vertical = 5.dp),
                                    ) {
                                        Text(
                                            text = tag,
                                            color = Ivory,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Bold,
                                            maxLines = 1,
                                        )
                                    }
                                }
                            }
                        }

                    (response as? EpisodeResponse)?.nextAiring?.let { next ->
                        Text(
                            text = "الحلقة ${next.episode} جاية يوم " +
                                SimpleDateFormat("d MMMM yyyy", Locale("ar"))
                                    .format(Date(next.unixTime * 1000L)),
                            color = Muted,
                            fontSize = 13.sp,
                        )
                    }
                }
            }

            // --- Cast ---
            val actors = if (castEnabled) response?.actors.orEmpty() else emptyList()
            if (actors.isNotEmpty()) {
                item {
                    SectionHeader("طاقم العمل", top = 36.dp)
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = Pad),
                        horizontalArrangement = Arrangement.spacedBy(18.dp),
                    ) {
                        itemsIndexed(
                            actors,
                            key = { index, actor -> "$index:${actor.actor.name}" },
                        ) { _, actorData ->
                            val favorite = MiraLibraryLists
                                .isFavoriteCharacter(actorData.actor.name)
                            Column(
                                Modifier.width(84.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Box {
                                    Box(
                                        Modifier
                                            .size(74.dp)
                                            .clip(CircleShape)
                                            .background(
                                                Brush.linearGradient(
                                                    listOf(Crimson, Graphite),
                                                ),
                                            )
                                            .border(1.dp, Line, CircleShape),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text(
                                            text = actorData.actor.name.firstOrNull()
                                                ?.toString() ?: "",
                                            color = Ivory.copy(alpha = 0.7f),
                                            fontSize = 20.sp,
                                            fontWeight = FontWeight.ExtraBold,
                                        )
                                        AsyncImage(
                                            model = actorData.actor.image
                                                ?: actorData.voiceActor?.image,
                                            contentDescription = null,
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier.fillMaxSize()
                                                .clip(CircleShape),
                                        )
                                    }
                                    Box(
                                        Modifier
                                            .align(Alignment.BottomEnd)
                                            .size(28.dp)
                                            .clip(CircleShape)
                                            .background(Obsidian.copy(alpha = 0.88f))
                                            .border(1.dp, Line, CircleShape)
                                            .clickable {
                                                MiraLibraryLists.toggleFavoriteCharacter(
                                                    MiraFavoriteCharacter(
                                                        name = actorData.actor.name,
                                                        image = actorData.actor.image,
                                                        role = actorData.roleString,
                                                        fromTitle = response?.name,
                                                        fromUrl = response?.url,
                                                        fromApiName = response?.apiName,
                                                    ),
                                                )
                                                localRevision++
                                            },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Icon(
                                            painter = painterResource(
                                                if (favorite) {
                                                    R.drawable.ic_baseline_favorite_24
                                                } else {
                                                    R.drawable.ic_baseline_favorite_border_24
                                                },
                                            ),
                                            contentDescription = "شخصياتي المفضلة",
                                            tint = if (favorite) AccentRed else Ivory,
                                            modifier = Modifier.size(16.dp),
                                        )
                                    }
                                }
                                Text(
                                    text = actorData.actor.name,
                                    color = Ivory,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold,
                                    maxLines = 2,
                                    textAlign = TextAlign.Center,
                                )
                                (actorData.roleString ?: actorData.voiceActor?.name)
                                    ?.takeIf { it.isNotBlank() }?.let { role ->
                                        Text(
                                            text = role,
                                            color = Muted,
                                            fontSize = 11.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            textAlign = TextAlign.Center,
                                        )
                                    }
                            }
                        }
                    }
                }
            }

            // --- Dub + seasons + episodes ---
            if (dubOptions.size > 1) {
                item {
                    Spacer(Modifier.height(32.dp))
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = Pad),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(dubOptions, key = { it.id }) { option ->
                            Chip(
                                label = when (option) {
                                    DubStatus.Dubbed -> "مدبلج"
                                    DubStatus.Subbed -> "مترجم"
                                    DubStatus.None -> "الأصلي"
                                },
                                active = dub == option,
                            ) {
                                dub = option
                                mainId?.let { DataStoreHelper.setDub(it, option) }
                            }
                        }
                    }
                }
            }

            if (seasons.size > 1) {
                item {
                    Spacer(Modifier.height(20.dp))
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = Pad),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(seasons, key = { it ?: -1 }) { season ->
                            Chip(
                                label = seasonLabel(response, season),
                                active = selectedSeason == season,
                            ) { selectedSeason = season }
                        }
                    }
                }
            }

            if (visibleEpisodes.isNotEmpty()) {
                item {
                    SectionHeader(
                        "الحلقات",
                        top = if (seasons.size > 1 || dubOptions.size > 1) 20.dp else 36.dp,
                    )
                }
                items(
                    visibleEpisodes,
                    key = { "${it.season}:${it.number}:${it.episode.data.hashCode()}" },
                ) { row ->
                    EpisodeCard(
                        row = row,
                        current = row == nextUp,
                        modifier = Modifier.padding(
                            start = Pad, end = Pad, bottom = 10.dp,
                        ),
                    ) {
                        response?.let { onPlay(it, row.season, row.number) }
                    }
                }
            } else if (response != null && !isMovieLike && !failed) {
                item {
                    SectionHeader("الحلقات", top = 36.dp)
                    Text(
                        text = "مفيش حلقات متاحة للعنوان ده دلوقتي.",
                        color = Muted,
                        fontSize = 14.sp,
                        modifier = Modifier.padding(horizontal = Pad),
                    )
                }
            }

            // --- More like this ---
            if (similar.isNotEmpty()) {
                item {
                    SectionHeader("المزيد زي ده", top = 36.dp)
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = Pad),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        items(similar, key = { it.url + "|" + it.apiName }) { rec ->
                            Column(
                                Modifier
                                    .width(118.dp)
                                    .clickable {
                                        stack.add(current)
                                        current = rec
                                    },
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Box(
                                    Modifier
                                        .fillMaxWidth()
                                        .aspectRatio(2f / 3f)
                                        .clip(RoundedCornerShape(12.dp))
                                        .background(
                                            Brush.linearGradient(
                                                listOf(Crimson, Graphite, Obsidian),
                                            ),
                                        )
                                        .border(1.dp, Line, RoundedCornerShape(12.dp)),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        text = rec.name.firstOrNull()?.toString() ?: "",
                                        color = Ivory.copy(alpha = 0.55f),
                                        fontSize = 26.sp,
                                        fontWeight = FontWeight.ExtraBold,
                                    )
                                    AsyncImage(
                                        model = rec.posterUrl,
                                        contentDescription = null,
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier.fillMaxSize(),
                                    )
                                }
                                Text(
                                    text = rec.name,
                                    color = Ivory,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Bold,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }

            if (loading && response == null) {
                item {
                    Column(
                        Modifier.padding(start = Pad, end = Pad, top = 28.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        repeat(3) { index ->
                            Box(
                                Modifier
                                    .fillMaxWidth(if (index == 2) 0.55f else 1f)
                                    .height(16.dp)
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(Graphite),
                            )
                        }
                    }
                }
            }
        }
    }
}

/** Normalise TvSeries/Anime episodes and attach real progress/watched state,
 *  using the same episode-id formulas the player writes progress under. */
private fun episodeRows(
    response: LoadResponse?,
    mainId: Int?,
    dub: DubStatus,
): List<EpRow> {
    if (response == null || mainId == null) return emptyList()
    fun row(episode: Episode, number: Int, id: Int): EpRow {
        val posDur = DataStoreHelper.getViewPos(id)
        val progress = if (posDur != null && posDur.duration > 0L) {
            (posDur.position.toFloat() / posDur.duration.toFloat()).coerceIn(0f, 1f)
        } else {
            null
        }
        val watched = DataStoreHelper.getVideoWatchState(id) == VideoWatchState.Watched ||
            (progress ?: 0f) >= 0.95f
        return EpRow(episode, number, episode.season, progress, watched)
    }
    return when (response) {
        is TvSeriesLoadResponse -> response.episodes
            .sortedWith(compareBy({ it.season ?: 0 }, { it.episode ?: 0 }))
            .mapIndexed { index, episode ->
                val number = episode.episode ?: (index + 1)
                val id = mainId + (episode.season?.times(100_000) ?: 0) + number + 1
                row(episode, number, id)
            }
        is AnimeLoadResponse -> response.episodes[dub].orEmpty()
            .mapIndexed { index, episode ->
                val number = episode.episode ?: (index + 1)
                val id = mainId + number + dub.id * 1_000_000 +
                    (episode.season?.times(10_000) ?: 0)
                row(episode, number, id)
            }
        else -> emptyList()
    }
}

private fun seasonLabel(response: LoadResponse?, season: Int?): String {
    val data = (response as? EpisodeResponse)?.seasonNames
        ?.firstOrNull { it.season == season }
    return data?.name?.takeIf { it.isNotBlank() }
        ?: "الموسم ${data?.displaySeason ?: season ?: 1}"
}

private fun kindLabel(type: TvType?): String? = when (type) {
    TvType.Movie, TvType.AnimeMovie -> "فيلم"
    TvType.TvSeries -> "مسلسل"
    TvType.Anime, TvType.OVA -> "أنمي"
    TvType.Cartoon -> "كرتون"
    TvType.Documentary -> "وثائقي"
    TvType.AsianDrama -> "دراما آسيوية"
    TvType.Live -> "بث مباشر"
    else -> null
}

private fun metaLine(response: LoadResponse?, item: SearchResponse): String? {
    val parts = mutableListOf<String>()
    response?.year?.let { parts.add(it.toString()) }
    response?.duration?.takeIf { it > 0 }?.let { minutes ->
        parts.add(
            when {
                minutes >= 60 && minutes % 60 == 0 -> "${minutes / 60} ساعة"
                minutes >= 60 -> "${minutes / 60} ساعة و${minutes % 60} دقيقة"
                else -> "$minutes دقيقة"
            },
        )
    }
    (response as? EpisodeResponse)?.showStatus?.let { status ->
        parts.add(
            when (status) {
                ShowStatus.Ongoing -> "مستمر"
                ShowStatus.Completed -> "مكتمل"
            },
        )
    }
    response?.contentRating?.takeIf { it.isNotBlank() }?.let { parts.add(it) }
    if (parts.isEmpty() && item is DataStoreHelper.LibrarySearchResponse) {
        item.year?.let { parts.add(it.toString()) }
    }
    return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
}

@Composable
private fun Header(
    title: String,
    poster: String?,
    backdrop: String?,
    kind: String?,
    rating: String?,
    meta: String?,
    onBack: () -> Unit,
) {
    Box(
        Modifier
            .fillMaxWidth()
            .height(512.dp),
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(400.dp)
                .align(Alignment.TopStart)
                .background(
                    Brush.linearGradient(listOf(Crimson, Graphite, Obsidian)),
                ),
        ) {
            AsyncImage(
                model = backdrop,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            Box(
                Modifier
                    .fillMaxSize()
                    .background(
                        Brush.radialGradient(
                            colors = listOf(AccentRed.copy(alpha = 0.14f), Color.Transparent),
                            center = Offset(0f, 0f),
                            radius = 700f,
                        ),
                    ),
            )
            Box(
                Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            0.00f to Obsidian.copy(alpha = 0.35f),
                            0.22f to Color.Transparent,
                            0.58f to Obsidian.copy(alpha = 0.38f),
                            1.00f to Obsidian,
                        ),
                    ),
            )
        }

        Box(
            Modifier
                .align(Alignment.TopStart)
                .padding(start = Pad, top = 18.dp)
                .size(40.dp)
                .clip(CircleShape)
                .background(Obsidian.copy(alpha = 0.62f))
                .border(1.dp, Ivory.copy(alpha = 0.14f), CircleShape)
                .clickable(onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_arrow_back_24),
                contentDescription = "رجوع",
                tint = Ivory,
                modifier = Modifier.size(20.dp)
                    .scale(scaleX = -1f, scaleY = 1f),
            )
        }

        Row(
            Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .padding(horizontal = Pad),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Box(
                Modifier
                    .width(118.dp)
                    .aspectRatio(2f / 3f)
                    .shadow(24.dp, RoundedCornerShape(14.dp))
                    .clip(RoundedCornerShape(14.dp))
                    .background(
                        Brush.linearGradient(listOf(Crimson, Graphite, Obsidian)),
                    )
                    .border(1.dp, Line, RoundedCornerShape(14.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = title.firstOrNull()?.toString() ?: "",
                    color = Ivory.copy(alpha = 0.55f),
                    fontSize = 34.sp,
                    fontWeight = FontWeight.ExtraBold,
                )
                AsyncImage(
                    model = poster,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
            Column(
                Modifier.weight(1f).padding(bottom = 6.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                kind?.let {
                    Box(
                        Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(AccentRed)
                            .padding(horizontal = 9.dp, vertical = 3.dp),
                    ) {
                        Text(
                            text = it,
                            color = Color.White,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.ExtraBold,
                            maxLines = 1,
                        )
                    }
                }
                Text(
                    text = title,
                    color = Ivory,
                    fontSize = 30.sp,
                    lineHeight = 36.sp,
                    fontWeight = FontWeight.ExtraBold,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
                if (rating != null || meta != null) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (rating != null) {
                            Icon(
                                painter = painterResource(R.drawable.ic_baseline_star_24),
                                contentDescription = null,
                                tint = AccentRed,
                                modifier = Modifier.size(16.dp),
                            )
                            Text(
                                text = rating,
                                color = Ivory,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                            )
                        }
                        if (rating != null && meta != null) {
                            Text("•", color = Faint, fontSize = 13.sp)
                        }
                        meta?.let {
                            Text(
                                text = it,
                                color = Muted,
                                fontSize = 13.sp,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PlayButton(
    label: String,
    enabled: Boolean,
    loading: Boolean,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(54.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(if (enabled) Ivory else Graphite)
            .clickable(enabled = enabled, onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (loading) {
            CircularProgressIndicator(
                color = AccentRed,
                strokeWidth = 2.dp,
                modifier = Modifier.size(20.dp),
            )
            Spacer(Modifier.width(10.dp))
        } else {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_play_arrow_24),
                contentDescription = null,
                tint = if (enabled) Obsidian else Faint,
                modifier = Modifier.size(24.dp),
            )
            Spacer(Modifier.width(8.dp))
        }
        Text(
            text = label,
            color = if (enabled) Obsidian else Muted,
            fontSize = 16.sp,
            fontWeight = FontWeight.ExtraBold,
            maxLines = 1,
        )
    }
}

@Composable
private fun ActionTile(
    label: String,
    icon: Int,
    active: Boolean,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Column(
        modifier
            .height(72.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(if (active) AccentRed.copy(alpha = 0.15f) else Graphite)
            .border(
                width = 1.dp,
                color = if (active) AccentRed.copy(alpha = 0.5f) else Line,
                shape = RoundedCornerShape(14.dp),
            )
            .alpha(if (enabled) 1f else 0.45f)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(
            painter = painterResource(icon),
            contentDescription = null,
            tint = if (active) AccentRed else Ivory,
            modifier = Modifier.size(22.dp),
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = label,
            color = if (active) Ivory else Muted,
            fontSize = 12.sp,
            lineHeight = 15.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun ErrorCard(onRetry: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(AccentRed.copy(alpha = 0.10f))
            .border(1.dp, AccentRed.copy(alpha = 0.35f), RoundedCornerShape(14.dp))
            .padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "مقدرناش نحمّل العنوان ده. اتأكد من النت وحاول تاني.",
            color = Ivory,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            modifier = Modifier.weight(1f),
        )
        Box(
            Modifier
                .clip(RoundedCornerShape(50))
                .background(Ivory)
                .clickable(onClick = onRetry)
                .padding(horizontal = 16.dp, vertical = 8.dp),
        ) {
            Text(
                text = "حاول تاني",
                color = Obsidian,
                fontSize = 13.sp,
                fontWeight = FontWeight.ExtraBold,
            )
        }
    }
}

@Composable
private fun SectionHeader(title: String, top: androidx.compose.ui.unit.Dp) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = Pad, end = Pad, top = top, bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier
                .width(3.dp)
                .height(18.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(AccentRed),
        )
        Text(
            text = title,
            color = Ivory,
            fontSize = 19.sp,
            fontWeight = FontWeight.ExtraBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun Chip(label: String, active: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .height(36.dp)
            .clip(RoundedCornerShape(50))
            .background(if (active) AccentRed.copy(alpha = 0.15f) else Graphite)
            .border(
                width = 1.dp,
                color = if (active) AccentRed.copy(alpha = 0.5f) else Color.Transparent,
                shape = RoundedCornerShape(50),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            color = if (active) Ivory else Muted,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
        )
    }
}

@Composable
private fun EpisodeCard(
    row: EpRow,
    current: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val episode = row.episode
    // runTime/date are mutable vars on Episode, so smart-cast doesn't apply;
    // capture them in locals first.
    val runTime = episode.runTime
    val date = episode.date
    val caption = when {
        (row.progress ?: 0f) in 0.01f..0.95f && runTime != null ->
            "فاضل ${((1f - (row.progress ?: 0f)) * runTime).toInt()} دقيقة"
        (row.progress ?: 0f) in 0.01f..0.95f -> "بدأتها قبل كده"
        row.watched -> "اتشافت"
        runTime != null -> "$runTime دقيقة"
        date != null -> SimpleDateFormat("d MMM yyyy", Locale("ar"))
            .format(Date(date))
        else -> null
    }
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(
                Brush.horizontalGradient(
                    if (current) {
                        listOf(Panel, AccentRed.copy(alpha = 0.16f))
                    } else {
                        listOf(Panel, Panel)
                    },
                ),
            )
            .border(
                width = 1.dp,
                color = if (current) AccentRed.copy(alpha = 0.35f) else Line,
                shape = RoundedCornerShape(14.dp),
            )
            .clickable(onClick = onClick)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(
            text = row.number.toString(),
            color = if (current) AccentRed else Faint,
            fontSize = 18.sp,
            fontWeight = FontWeight.ExtraBold,
            maxLines = 1,
            textAlign = TextAlign.Center,
            modifier = Modifier.width(30.dp),
        )
        Box(
            Modifier
                .width(128.dp)
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(10.dp))
                .background(
                    Brush.linearGradient(listOf(Crimson, Graphite, Obsidian)),
                ),
        ) {
            AsyncImage(
                model = episode.posterUrl,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .fillMaxSize()
                    .alpha(if (row.watched && !current) 0.55f else 1f),
            )
            when {
                current -> Box(
                    Modifier
                        .align(Alignment.Center)
                        .size(36.dp)
                        .clip(CircleShape)
                        .background(AccentRed),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_baseline_play_arrow_24),
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(20.dp),
                    )
                }
                row.watched -> Box(
                    Modifier
                        .align(Alignment.BottomEnd)
                        .padding(6.dp)
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(Obsidian.copy(alpha = 0.8f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_baseline_check_24),
                        contentDescription = "اتشافت",
                        tint = Ivory,
                        modifier = Modifier.size(14.dp),
                    )
                }
            }
            row.progress?.takeIf { it > 0f }?.let { progress ->
                Box(
                    Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .height(3.dp)
                        .background(Ivory.copy(alpha = 0.18f)),
                ) {
                    Box(
                        Modifier
                            .fillMaxWidth(progress.coerceIn(0f, 1f))
                            .height(3.dp)
                            .background(AccentRed),
                    )
                }
            }
        }
        Column(
            Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Text(
                text = episode.name?.takeIf { it.isNotBlank() }
                    ?: "الحلقة ${row.number}",
                color = Ivory,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            caption?.let {
                Text(
                    text = it,
                    color = if (current) AccentRed else Muted,
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            episode.description?.takeIf { it.isNotBlank() }?.let {
                Text(
                    text = it,
                    color = Faint,
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}
