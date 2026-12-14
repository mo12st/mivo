/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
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

/** The one poster shape: 2:3, radius 6, and the 3px Signal progress on its bottom edge. */
@Composable
fun MiraPosterCard(
    item: MiraHomeItem,
    modifier: Modifier = Modifier,
    width: Int? = 124,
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
                .clip(RoundedCornerShape(MiraRadius.Poster))
                .background(MiraToken.bgSurface2)
        ) {
            AsyncImage(
                model = item.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            if (item.progress != null && item.progress > 0f) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(3.dp)
                        .align(Alignment.BottomCenter)
                        .background(MiraToken.bgCanvas)
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(item.progress.coerceIn(0f, 1f))
                            .height(3.dp)
                            .background(MiraToken.signal)
                    )
                }
            }
        }
        Spacer(Modifier.height(MiraScale.s2))
        MiraText(
            text = item.title,
            style = MiraTypeTokens.List,
            color = MiraToken.textPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (item.meta != null) {
            Spacer(Modifier.height(2.dp))
            MiraText(
                text = item.meta,
                style = MiraTypeTokens.Caption,
                color = MiraToken.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

// Continue Watching is now MivoContinueCard() in MivoNetflix.kt (240dp 16:9,
// 3dp red progress on the bottom edge, circular Info button).
@Composable
private fun SectionHeading(title: String, seeAll: String?, onSeeAll: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MiraScale.ScreenMargin, end = MiraScale.ScreenMargin),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        MiraText(text = title, style = MiraTypeTokens.Section)
        if (seeAll != null) {
            MiraText(
                text = seeAll,
                style = MiraTypeTokens.Caption,
                color = MiraToken.textSecondary,
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .clickable(onClick = onSeeAll)
                    .padding(horizontal = MiraScale.s2, vertical = MiraScale.s1),
            )
        }
    }
}

// The hero is now MivoHero() in MivoNetflix.kt: 16:9 backdrop, 3-stop fade,
// meta row, Ivory Play full width + My List / Info. The old 4:5 hero and its
// red-vs-Ivory Play disagreement are gone.
@Composable
private fun Chips(labels: List<String>, selected: String?, onChip: (String) -> Unit) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = MiraScale.ScreenMargin),
        horizontalArrangement = Arrangement.spacedBy(MiraScale.s2)
    ) {
        items(labels) { label ->
            val active = label == selected
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .background(if (active) MiraToken.bgAccent else MiraToken.bgSurface)
                    .border(
                        1.dp,
                        if (active) MiraToken.bgAccent else MiraToken.borderStrong,
                        RoundedCornerShape(50)
                    )
                    .clickable { onChip(label) }
                    .padding(horizontal = MiraScale.s4, vertical = MiraScale.s2)
            ) {
                MiraText(
                    text = label,
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textPrimary,
                    maxLines = 1,
                )
            }
        }
    }
}

/** The collection band: one Dark Crimson surface, one title, one poster. */
@Composable
private fun CollectionBand(band: MiraHomeBand, onOpen: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MiraScale.ScreenMargin)
            .clip(RoundedCornerShape(MiraRadius.Surface))
            .background(MiraToken.bgAccent)
            .clickable(onClick = onOpen)
            .padding(MiraScale.CardPadding),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MiraScale.s3)
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(MiraScale.s1)) {
            MiraText(text = band.title, style = MiraTypeTokens.Section, color = MiraToken.textPrimary, maxLines = 2)
            if (band.sub != null) {
                MiraText(
                    text = band.sub,
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textSecondary,
                    maxLines = 1
                )
            }
        }
        Box(
            modifier = Modifier
                .width(64.dp)
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(MiraRadius.Poster))
                .background(MiraToken.bgSurface2)
        ) {
            AsyncImage(
                model = band.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}

// Trending is now MivoTop10Rail() in MivoNetflix.kt: horizontal rail, 88sp
// tertiary numeral, poster overlapping it by 16dp, ranked 1-10.
/** The Home page: hero, Continue Watching, Discover, the collection band, Trending, then rows. */
@Composable
fun MiraHomeScreen(
    state: MiraHomeState,
    actions: MiraHomeActions = MiraHomeActions(),
) {
    Column(modifier = Modifier.fillMaxSize().background(MiraToken.bgCanvas)) {
        // Pinned top bar from the approved design: the Mivo mark +
        // wordmark, and a search icon that opens the search tab.
        MivoTopBar(onSearch = actions.onSearch)
        Box(modifier = Modifier.weight(1f)) {
            when {
                state.error != null -> Message(
                title = state.error,
                body = null,
                actionLabel = state.retryLabel,
                onAction = actions.onRetry
            )

            state.loading -> Skeleton()

            state.hero == null && state.rails.isEmpty() && state.discovery.isEmpty() &&
                state.continueWatching.isEmpty() && state.personalRails.isEmpty() -> Message(
                title = state.emptyTitle ?: "",
                body = state.emptyBody,
                actionLabel = state.emptyActionLabel,
                onAction = actions.onEmptyAction
            )

            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = MiraScale.s6),
                verticalArrangement = Arrangement.spacedBy(MiraScale.s5)
            ) {
                state.hero?.let { hero ->
                    item {
                        // Netflix-pattern cinematic hero: 16:9 backdrop, 3-stop
                        // fade, meta row, Ivory Play full width + My List / Info.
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
                        Column(verticalArrangement = Arrangement.spacedBy(MiraScale.s3)) {
                            SectionHeading(
                                title = state.continueLabel,
                                seeAll = state.seeAllLabel,
                                onSeeAll = { actions.onSeeAll(state.continueLabel) }
                            )
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = MiraScale.ScreenMargin),
                                horizontalArrangement = Arrangement.spacedBy(MiraScale.s3)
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

                // Personalized rows (From your list / Top picks) sit right
                // under Continue Watching, before provider discovery.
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
                        Column(verticalArrangement = Arrangement.spacedBy(MiraScale.s3)) {
                            SectionHeading(
                                title = state.discoverLabel,
                                seeAll = state.seeAllLabel,
                                onSeeAll = { actions.onSeeAll(state.discoverLabel) }
                            )
                            if (state.chips.isNotEmpty()) {
                                Chips(state.chips, state.selectedChip, actions.onChip)
                            }
                        }
                    }
                    // The concept's discovery is a grid led by the chips, not a rail. Each row is
                    // its own list item: a source can hand Home a hundred titles, and composing
                    // every poster at once is what made the screen stall on a phone.
                    items(state.discovery.take(DISCOVERY_LIMIT).chunked(3)) { row ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = MiraScale.ScreenMargin),
                            horizontalArrangement = Arrangement.spacedBy(MiraScale.s3)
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
                        // Netflix Top 10: horizontal rail, 88sp numeral, poster
                        // overlapping it by 16dp, ranked 1-10 from trending.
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
                    // One poster-rail contract everywhere: 20sp section,
                    // 124dp posters, 12dp gaps, "See all".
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

@Composable
private fun Message(title: String, body: String?, actionLabel: String, onAction: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MiraScale.ScreenMargin, end = MiraScale.ScreenMargin, top = MiraScale.s7),
        verticalArrangement = Arrangement.spacedBy(MiraScale.s3)
    ) {
        MiraText(text = title, style = MiraTypeTokens.Section)
        if (body != null) {
            MiraText(text = body, style = MiraTypeTokens.Body, color = MiraToken.textSecondary)
        }
        Box(modifier = Modifier.padding(top = MiraScale.s2)) {
            MiraPillButton(text = actionLabel, onClick = onAction)
        }
    }
}

/** Loading is the page's own shapes in surface2, never a spinner. */
@Composable
private fun Skeleton() {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MiraScale.ScreenMargin),
        verticalArrangement = Arrangement.spacedBy(MiraScale.s4)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(MiraRadius.Surface))
                .background(MiraToken.bgSurface2)
        )
        repeat(2) {
            Column(verticalArrangement = Arrangement.spacedBy(MiraScale.s3)) {
                Box(
                    modifier = Modifier
                        .width(120.dp)
                        .height(14.dp)
                        .clip(RoundedCornerShape(MiraRadius.Poster))
                        .background(MiraToken.bgSurface2)
                )
                Row(horizontalArrangement = Arrangement.spacedBy(MiraScale.s3)) {
                    repeat(3) {
                        Box(
                            modifier = Modifier
                                .width(104.dp)
                                .height(156.dp)
                                .clip(RoundedCornerShape(MiraRadius.Poster))
                                .background(MiraToken.bgSurface2)
                        )
                    }
                }
            }
        }
    }
}
