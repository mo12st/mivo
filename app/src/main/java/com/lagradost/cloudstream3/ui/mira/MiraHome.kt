/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 *
 * Home, rebuilt to the desktop masterpiece (mivo-desktop/src/styles.css):
 * gem+wordmark top bar, inset spotlight hero, elegant rails, 12dp poster
 * cards with hairline borders, pill chips. Arabic RTL throughout; no
 * source/provider names and no invented data on the surface — every
 * label, poster and progress value comes from MiraHomeState as before.
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage

/** One title on the Home page. Plain data, so the screen can be drawn without the app. */
data class MiraHomeItem(
    val id: String,
    val title: String,
    val poster: String? = null,
    val backdrop: String? = null,
    val meta: String? = null,
    val progress: Float? = null,
    val remaining: String? = null,
)

/** One rail: a heading and its titles. */
data class MiraHomeRail(
    val title: String,
    val items: List<MiraHomeItem>,
    /** Personal rails have no provider page behind them, so no See all. */
    val showSeeAll: Boolean = true,
)

/** How many posters the discovery grid shows before See all takes over. */
private const val DISCOVERY_LIMIT = 12

/** The collection band between Discover and Trending. */
data class MiraHomeBand(
    val title: String,
    val sub: String?,
    val poster: String?,
)

/** Everything the Home page draws, and nothing it has to fetch. */
data class MiraHomeState(
    val hero: MiraHomeItem? = null,
    val heroLabel: String? = null,
    val continueWatching: List<MiraHomeItem> = emptyList(),
    /** Real personalization only: the user's list + picks ranked by watched types. */
    val personalRails: List<MiraHomeRail> = emptyList(),
    val chips: List<String> = emptyList(),
    val selectedChip: String? = null,
    val discovery: List<MiraHomeItem> = emptyList(),
    val band: MiraHomeBand? = null,
    val trending: List<MiraHomeItem> = emptyList(),
    val rails: List<MiraHomeRail> = emptyList(),
    val loading: Boolean = false,
    val error: String? = null,
    val emptyTitle: String? = null,
    val emptyBody: String? = null,
    val playLabel: String = "Play",
    val myListLabel: String = "My List",
    val infoLabel: String = "Info",
    val continueLabel: String = "Continue watching",
    val seeAllLabel: String = "See all",
    val discoverLabel: String = "Discover",
    val trendingLabel: String = "Trending",
    val retryLabel: String = "Try again",
    val emptyActionLabel: String = "Add a source",
)

class MiraHomeActions(
    val onPlay: (MiraHomeItem) -> Unit = {},
    val onAddToList: (MiraHomeItem) -> Unit = {},
    val onOpen: (MiraHomeItem) -> Unit = {},
    val onSeeAll: (String) -> Unit = {},
    val onChip: (String) -> Unit = {},
    val onRetry: () -> Unit = {},
    val onEmptyAction: () -> Unit = {},
    /** Top-bar search icon: opens the existing search tab. */
    val onSearch: () -> Unit = {},
)

/**
 * The one poster card (desktop .mc/.poster/.cap): 2:3, 12dp radius,
 * hairline border, designed crimson fallback under the art, subtle
 * bottom scrim, 4dp red progress, 14sp bold title, 12sp muted meta.
 * The meta line is reserved so rails and grid rows stay aligned.
 */
@Composable
fun MiraPosterCard(
    item: MiraHomeItem,
    modifier: Modifier = Modifier,
    width: Int? = 128,
    onClick: () -> Unit = {},
) {
    Column(
        modifier = modifier
            .let { if (width != null) it.width(width.dp) else it.fillMaxWidth() }
            .clickable(onClick = onClick)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(MivoDesk.PosterShape)
                .background(MivoDesk.Card)
                .border(1.dp, MivoDesk.Line, MivoDesk.PosterShape)
        ) {
            MivoArtFallback(item.title, Modifier.fillMaxSize())
            AsyncImage(
                model = item.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            0.74f to Color.Transparent,
                            1.00f to Color.Black.copy(alpha = 0.34f),
                        )
                    )
            )
            item.progress?.takeIf { it > 0f }?.let { progress ->
                MivoProgress(progress, Modifier.align(Alignment.BottomCenter))
            }
        }
        Spacer(Modifier.height(9.dp))
        MiraText(
            text = item.title,
            style = MiraTypeTokens.List,
            color = MivoDesk.Ivory,
            fontWeight = FontWeight.Bold,
            fontSize = 14.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (!item.meta.isNullOrBlank()) {
            Spacer(Modifier.height(2.dp))
            MiraText(
                text = item.meta,
                style = MiraTypeTokens.Caption,
                color = MivoDesk.Muted,
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        } else {
            Spacer(Modifier.height(16.dp))
        }
    }
}

/** Desktop chips (.chip): graphite pill, muted; selected = red tint. */
@Composable
private fun Chips(labels: List<String>, selected: String?, onChip: (String) -> Unit) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = MivoDesk.Margin),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        items(labels) { label ->
            val active = label == selected
            Box(
                modifier = Modifier
                    .height(34.dp)
                    .clip(CircleShape)
                    .background(
                        if (active) MivoDesk.Red.copy(alpha = 0.15f) else MivoDesk.Card
                    )
                    .border(
                        1.dp,
                        if (active) MivoDesk.Red.copy(alpha = 0.5f) else MivoDesk.Line,
                        CircleShape
                    )
                    .clickable { onChip(label) }
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                MiraText(
                    text = label,
                    style = MiraTypeTokens.Caption,
                    color = if (active) MivoDesk.Ivory else MivoDesk.Muted,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 13.sp,
                    maxLines = 1,
                )
            }
        }
    }
}

/** Collection band (desktop .fc): crimson depth gradient, one poster. */
@Composable
private fun CollectionBand(band: MiraHomeBand, onOpen: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MivoDesk.Margin)
            .clip(MivoDesk.SpotShape)
            .background(
                Brush.linearGradient(
                    listOf(MivoDesk.Crimson, Color(0xFF2A1218), MivoDesk.Bg2)
                )
            )
            .border(1.dp, MivoDesk.Line, MivoDesk.SpotShape)
            .clickable(onClick = onOpen)
            .padding(18.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Box(
                modifier = Modifier
                    .width(26.dp)
                    .height(3.dp)
                    .clip(RoundedCornerShape(3.dp))
                    .background(MivoDesk.Red)
            )
            MiraText(
                text = band.title,
                style = MiraTypeTokens.Section,
                color = MivoDesk.Ivory,
                fontSize = 19.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (!band.sub.isNullOrBlank()) {
                MiraText(
                    text = band.sub,
                    style = MiraTypeTokens.Caption,
                    color = Color(0xFFD7D3D4),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Box(
            modifier = Modifier
                .width(72.dp)
                .aspectRatio(2f / 3f)
                .clip(MivoDesk.PosterShape)
                .background(MivoDesk.Card)
                .border(1.dp, MivoDesk.Line, MivoDesk.PosterShape)
        ) {
            MivoArtFallback(band.title, Modifier.fillMaxSize())
            AsyncImage(
                model = band.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}

/**
 * Home: gem top bar, spotlight hero, Continue Watching, personal rails,
 * Discover chips + grid, collection band, Top 10, then category rails.
 * Same state and callbacks as before — only the surface changed.
 */
@Composable
fun MiraHomeScreen(
    state: MiraHomeState,
    actions: MiraHomeActions = MiraHomeActions(),
) {
    Column(modifier = Modifier.fillMaxSize().background(MivoDesk.Bg)) {
        MivoTopBar(onSearch = actions.onSearch)
        Box(modifier = Modifier.weight(1f)) {
            when {
                state.error != null -> MivoEmptyState(
                    title = state.error,
                    body = null,
                    actionLabel = state.retryLabel,
                    onAction = actions.onRetry,
                )

                state.loading -> Skeleton()

                state.hero == null && state.rails.isEmpty() && state.discovery.isEmpty() &&
                    state.continueWatching.isEmpty() && state.personalRails.isEmpty() ->
                    MivoEmptyState(
                        title = state.emptyTitle ?: "",
                        body = state.emptyBody,
                        actionLabel = state.emptyActionLabel,
                        onAction = actions.onEmptyAction,
                    )

                else -> LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(top = 16.dp, bottom = 40.dp),
                    verticalArrangement = Arrangement.spacedBy(30.dp)
                ) {
                    state.hero?.let { hero ->
                        item {
                            MivoHero(
                                item = hero,
                                label = state.heroLabel,
                                playLabel = state.playLabel,
                                myListLabel = state.myListLabel,
                                infoLabel = state.infoLabel,
                                onPlay = { actions.onPlay(hero) },
                                onMyList = { actions.onAddToList(hero) },
                                onInfo = { actions.onOpen(hero) },
                                onOpen = { actions.onOpen(hero) }
                            )
                        }
                    }

                    if (state.continueWatching.isNotEmpty()) {
                        item {
                            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                                MivoSectionHead(
                                    title = state.continueLabel,
                                    seeAllLabel = state.seeAllLabel,
                                    onSeeAll = { actions.onSeeAll(state.continueLabel) }
                                )
                                LazyRow(
                                    contentPadding = PaddingValues(horizontal = MivoDesk.Margin),
                                    horizontalArrangement = Arrangement.spacedBy(14.dp)
                                ) {
                                    items(state.continueWatching) { item ->
                                        MivoContinueCard(
                                            item = item,
                                            onOpen = { actions.onOpen(item) },
                                            onInfo = { actions.onOpen(item) }
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Personalized rows (From your list / Top picks) sit
                    // right under Continue Watching, before discovery.
                    itemsIndexed(state.personalRails) { _, rail ->
                        MivoPosterRail(
                            rail = rail,
                            seeAllLabel = if (rail.showSeeAll) state.seeAllLabel else null,
                            onSeeAll = if (rail.showSeeAll) {
                                { actions.onSeeAll(rail.title) }
                            } else null,
                            onOpen = { actions.onOpen(it) }
                        )
                    }

                    if (state.discovery.isNotEmpty()) {
                        item {
                            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                                MivoSectionHead(
                                    title = state.discoverLabel,
                                    seeAllLabel = state.seeAllLabel,
                                    onSeeAll = { actions.onSeeAll(state.discoverLabel) }
                                )
                                if (state.chips.isNotEmpty()) {
                                    Chips(state.chips, state.selectedChip, actions.onChip)
                                }
                            }
                        }
                        // Discovery is a 3-column grid led by the chips.
                        // Each row is its own list item so a long section
                        // never composes every poster at once.
                        items(state.discovery.take(DISCOVERY_LIMIT).chunked(3)) { row ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = MivoDesk.Margin),
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                row.forEach { item ->
                                    Box(Modifier.weight(1f)) {
                                        MiraPosterCard(
                                            item,
                                            width = null,
                                            onClick = { actions.onOpen(item) }
                                        )
                                    }
                                }
                                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }

                    state.band?.let { band ->
                        item { CollectionBand(band) { actions.onSeeAll(band.title) } }
                    }

                    if (state.trending.isNotEmpty()) {
                        item {
                            MivoTop10Rail(
                                title = state.trendingLabel,
                                items = state.trending,
                                seeAllLabel = state.seeAllLabel,
                                onSeeAll = { actions.onSeeAll(state.trendingLabel) },
                                onOpen = { actions.onOpen(it) }
                            )
                        }
                    }

                    itemsIndexed(state.rails) { _, rail ->
                        MivoPosterRail(
                            rail = rail,
                            seeAllLabel = state.seeAllLabel,
                            onSeeAll = { actions.onSeeAll(rail.title) },
                            onOpen = { actions.onOpen(it) }
                        )
                    }
                }
            }
        }
    }
}

/** Loading is the page's own shapes breathing (desktop .sk), no spinner. */
@Composable
private fun Skeleton() {
    val transition = rememberInfiniteTransition(label = "mivoSkeleton")
    val pulse by transition.animateFloat(
        initialValue = 0.45f,
        targetValue = 0.9f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 900),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "mivoSkeletonPulse",
    )
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MivoDesk.Margin, vertical = 16.dp)
            .alpha(pulse),
        verticalArrangement = Arrangement.spacedBy(28.dp)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(4f / 5f)
                .clip(MivoDesk.SpotShape)
                .background(MivoDesk.Card)
                .border(1.dp, MivoDesk.Line, MivoDesk.SpotShape)
        )
        repeat(2) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(
                    modifier = Modifier
                        .width(130.dp)
                        .height(16.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(MivoDesk.Elev)
                )
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    repeat(3) {
                        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                            Box(
                                modifier = Modifier
                                    .width(112.dp)
                                    .aspectRatio(2f / 3f)
                                    .clip(MivoDesk.PosterShape)
                                    .background(MivoDesk.Card)
                            )
                            Box(
                                modifier = Modifier
                                    .width(88.dp)
                                    .height(12.dp)
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(MivoDesk.Elev)
                            )
                        }
                    }
                }
            }
        }
    }
}
