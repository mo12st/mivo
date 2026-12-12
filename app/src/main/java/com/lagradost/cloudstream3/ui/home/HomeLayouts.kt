/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.USER_AGENT
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.lagradost.cloudstream3.ui.mira.MiraColors
import com.lagradost.cloudstream3.ui.mira.MiraDot
import com.lagradost.cloudstream3.ui.mira.MiraFonts
import com.lagradost.cloudstream3.ui.mira.MiraPillButton
import com.lagradost.cloudstream3.ui.mira.MiraPoster
import com.lagradost.cloudstream3.ui.mira.MiraPosterTitle
import com.lagradost.cloudstream3.ui.mira.MiraProgressBar
import com.lagradost.cloudstream3.ui.mira.MiraSectionHeader
import com.lagradost.cloudstream3.ui.mira.MiraShape
import com.lagradost.cloudstream3.ui.mira.MiraSpace
import com.lagradost.cloudstream3.ui.mira.MiraText
import com.lagradost.cloudstream3.ui.mira.MiraType
import com.lagradost.cloudstream3.ui.mira.MiraTypeTokens
import com.lagradost.cloudstream3.ui.mira.MivoNetflix
import com.lagradost.cloudstream3.ui.mira.MivoPlayButton
import com.lagradost.cloudstream3.ui.mira.MivoSecondaryButton
import com.mira.app.R

/** Home screen layouts. The id is the stored preference value. */
enum class HomeLayout(val id: Int) {
    SPOTLIGHT(0),
    GRID(1),
    SHELVES(2);

    companion object {
        /** Anything unknown falls back to Spotlight, the default. */
        fun fromId(id: Int): HomeLayout = entries.firstOrNull { it.id == id } ?: SPOTLIGHT
    }
}

/** One homepage row as the Compose screens see it. */
class HomeSection(
    val name: String,
    val items: List<SearchResponse>,
    val hasNext: Boolean,
    val source: HomeViewModel.ExpandableHomepageList?,
)

/** What the screen knows before it can draw any rows. */
enum class HomeScreenState { READY, LOADING, ERROR, NO_SOURCE, EMPTY_SOURCE }

/** State the fragment writes to. The Compose screen reads it and recomposes. */
class HomeComposeState {
    var layout by mutableStateOf(HomeLayout.SPOTLIGHT)
    var sections by mutableStateOf<List<HomeSection>>(emptyList())
    var resume by mutableStateOf<List<SearchResponse>>(emptyList())

    /** "No source chosen" and "source with nothing" both arrive as no rows, so the screen is told which. */
    var screenState by mutableStateOf(HomeScreenState.READY)
    var sourceName by mutableStateOf<String?>(null)
}

/** Actions the Compose screen sends back to the fragment. */
class HomeComposeActions(
    val onOpen: (SearchResponse) -> Unit,
    /** Opens the title and starts the first unwatched episode. */
    val onPlay: (SearchResponse) -> Unit,
    /** Adds the title to My List, or takes it back out if it is already there. */
    val onAddToList: (SearchResponse) -> Unit,
    val onSeeAll: (HomeSection) -> Unit,
    val onSearch: (String) -> Unit,
    val onShowMore: (HomeSection) -> Unit,
    val onSwitchSource: () -> Unit,
    val onSwitchAccount: () -> Unit,
    val onReload: () -> Unit,
)

// Every colour, font and gap comes from ui/mira, so all screens share one set.
private val Obsidian = MiraColors.Obsidian
private val Graphite = MiraColors.Graphite
private val Crimson = MiraColors.Crimson
private val VividRed = MiraColors.Red
private val Ivory = MiraColors.Ivory
private val Muted = MiraColors.Muted
private val Line = MiraColors.Line

private val DisplayFont = MiraFonts.Display
private val TextFont = MiraFonts.Text

/** Bottom padding keeps the last row clear of the floating buttons. */
private val BottomSpace = MiraSpace.Bottom

@Composable
fun HomeLayoutScreen(state: HomeComposeState, actions: HomeComposeActions) {
    // MIRA has one Home screen. The grid and shelves variants stay in this file, unreachable,
    // so nothing can swap the Home screen's form.
    MiraHome(state, actions)
}

// ---------- shared pieces ----------

/** Poster image on a depth gradient. The gradient shows while the image loads or if none exists. */
@Composable
private fun Poster(item: SearchResponse, modifier: Modifier) = MiraPoster(item, modifier)

@Composable
private fun SectionHeader(title: String, onSeeAll: (() -> Unit)?) {
    MiraSectionHeader(
        title = title,
        trailing = if (onSeeAll != null) stringResource(R.string.home_layout_see_all) else null,
        onTrailingClick = onSeeAll,
    )
}

@Composable
private fun TitleLine(text: String, sub: String?) = MiraPosterTitle(text, sub)

// ---------- Home: the sheet's screen 01 ----------

/** Wordmark, and the red dot that carries source, account and reload. */
@Composable
private fun HomeHeader(actions: HomeComposeActions) {
    var menuOpen by remember { mutableStateOf(false) }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(
                start = MiraSpace.Screen,
                end = MiraSpace.Screen,
                top = 10.dp,
                bottom = 2.dp
            ),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        MiraText(text = stringResource(R.string.app_name), style = MiraType.Wordmark)
        Box {
            MiraDot(onClick = { menuOpen = true })
            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                DropdownMenuItem(
                    text = { MiraText(stringResource(R.string.home_menu_source)) },
                    onClick = {
                        menuOpen = false
                        actions.onSwitchSource()
                    }
                )
                DropdownMenuItem(
                    text = { MiraText(stringResource(R.string.home_menu_account)) },
                    onClick = {
                        menuOpen = false
                        actions.onSwitchAccount()
                    }
                )
                DropdownMenuItem(
                    text = { MiraText(stringResource(R.string.home_menu_reload)) },
                    onClick = {
                        menuOpen = false
                        actions.onReload()
                    }
                )
            }
        }
    }
}

/** What he was watching, and how far in. Only drawn when there is something to continue. */
@Composable
private fun ContinueCard(item: SearchResponse, onOpen: () -> Unit) {
    val resume = item as? DataStoreHelper.ResumeWatchingResult
    val pos = resume?.watchPos
    val fraction = if (pos != null && pos.duration > 0L) {
        (pos.position.toFloat() / pos.duration.toFloat()).coerceIn(0f, 1f)
    } else {
        0f
    }
    val episode = resume?.episode

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MiraSpace.Screen, end = MiraSpace.Screen, top = 14.dp)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .clip(MiraShape.Card)
                .clickable(onClick = onOpen)
        ) {
            Poster(item, Modifier.fillMaxSize())
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            listOf(Color.Transparent, Obsidian.copy(alpha = 0.92f))
                        )
                    )
            )
            Column(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                MiraText(
                    text = (if (episode != null) {
                        stringResource(R.string.home_continue_episode, episode)
                    } else {
                        stringResource(R.string.home_continue)
                    }).uppercase(),
                    style = MiraType.Eyebrow
                )
                MiraText(
                    text = item.name,
                    style = MiraType.CardTitle,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                MiraText(
                    text = item.apiName,
                    style = MiraType.Meta,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
        MiraProgressBar(fraction = fraction, modifier = Modifier.padding(top = 8.dp))
    }
}

/** Portrait rail: the sheet's first row and everything after it. */
@Composable
private fun PosterRail(section: HomeSection, actions: HomeComposeActions) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = MiraSpace.Screen),
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        items(section.items) { item ->
            Column(
                modifier = Modifier
                    .width(124.dp)
                    .clickable { actions.onOpen(item) }
            ) {
                Poster(item, Modifier.fillMaxWidth().aspectRatio(2f / 3f))
                TitleLine(item.name, null)
            }
        }
    }
}

/**
 * The sheet's second row is a landscape card. Portrait artwork fills it cropped,
 * and the depth gradient shows behind whatever the art cannot cover. No invented wide art.
 */
@Composable
private fun WideRail(section: HomeSection, actions: HomeComposeActions) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = MiraSpace.Screen),
        horizontalArrangement = Arrangement.spacedBy(MiraSpace.RailGap)
    ) {
        items(section.items) { item ->
            Column(
                modifier = Modifier
                    .width(240.dp)
                    .clickable { actions.onOpen(item) }
            ) {
                Poster(item, Modifier.fillMaxWidth().aspectRatio(16f / 9f))
                TitleLine(item.name, null)
            }
        }
    }
}

/** The Home skeleton: the page's own shapes in Graphite, no shimmer and no stock placeholder. */
@Composable
private fun HomeSkeleton() {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MiraSpace.Screen, end = MiraSpace.Screen),
        verticalArrangement = Arrangement.spacedBy(24.dp)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(210.dp)
                .clip(MiraShape.Card)
                .background(Graphite)
        )
        repeat(2) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(
                    modifier = Modifier
                        .width(120.dp)
                        .height(14.dp)
                        .clip(MiraShape.Card)
                        .background(Graphite)
                )
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    repeat(3) {
                        Box(
                            modifier = Modifier
                                .width(104.dp)
                                .height(156.dp)
                                .clip(MiraShape.Poster)
                                .background(Graphite)
                        )
                    }
                }
            }
        }
    }
}

/** A source that did not answer, with the one action that can help. */
@Composable
private fun HomeError(actions: HomeComposeActions) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MiraSpace.Screen, end = MiraSpace.Screen, top = 48.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        MiraText(
            text = stringResource(R.string.home_error_title),
            style = MiraType.Section
        )
        MiraText(
            text = stringResource(R.string.home_error_body),
            style = MiraType.Body
        )
        Box(modifier = Modifier.padding(top = 10.dp)) {
            MiraPillButton(
                text = stringResource(R.string.home_error_retry),
                onClick = actions.onReload
            )
        }
    }
}

@Composable
private fun HomeEmpty(state: HomeComposeState, actions: HomeComposeActions) {
    val noSource = state.screenState == HomeScreenState.NO_SOURCE
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MiraSpace.Screen, end = MiraSpace.Screen, top = 48.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        MiraText(
            text = if (noSource) {
                stringResource(R.string.home_empty_no_source_title)
            } else {
                stringResource(R.string.home_empty_source_title, state.sourceName.orEmpty())
            },
            style = MiraType.Section
        )
        MiraText(
            text = if (noSource) {
                stringResource(R.string.home_empty_no_source_body)
            } else {
                stringResource(R.string.home_empty_source_body)
            },
            style = MiraType.Body
        )
        Box(modifier = Modifier.padding(top = 10.dp)) {
            MiraPillButton(
                text = if (noSource) {
                    stringResource(R.string.home_empty_add_source)
                } else {
                    stringResource(R.string.home_empty_try_source)
                },
                onClick = actions.onSwitchSource
            )
        }
    }
}

/**
 * The hero, Netflix-pattern in Mivo colours: a 16:9 backdrop with a top scrim
 * and a 3-stop bottom fade, then the title, the kind line and the actions
 * below the image so long Arabic / Latin titles stay legible. Play is Ivory
 * (the one primary action); red is signal only, never a button fill.
 * The backdrop is the first title the source returned, so it is real artwork
 * rather than a chosen showcase.
 */
@Composable
private fun HeroPoster(
    item: SearchResponse,
    onPlay: () -> Unit,
    onAddToList: () -> Unit,
    onInfo: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(MivoNetflix.HERO_ASPECT_W / MivoNetflix.HERO_ASPECT_H)
        ) {
            MiraPoster(
                item = item,
                modifier = Modifier.fillMaxSize(),
                shape = MiraShape.Card
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MivoNetflix.heroTopScrim)
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MivoNetflix.heroScrim)
            )
        }
        Column(
            modifier = Modifier.padding(
                start = MiraSpace.Screen,
                end = MiraSpace.Screen,
                top = 12.dp,
                bottom = 6.dp
            ),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            MiraText(
                text = item.name,
                style = MiraTypeTokens.Heading,
                color = Ivory,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            heroKind(item.type)?.let { kind ->
                MiraText(text = kind, style = MiraType.Meta, color = Muted, maxLines = 1)
            }
            MivoPlayButton(
                text = stringResource(R.string.home_layout_play),
                onClick = onPlay
            )
            Row(
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Box(Modifier.weight(1f)) {
                    MivoSecondaryButton(
                        text = stringResource(R.string.home_layout_my_list),
                        onClick = onAddToList,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                Box(Modifier.weight(1f)) {
                    MivoSecondaryButton(
                        text = stringResource(R.string.home_layout_info),
                        onClick = onInfo,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }
    }
}

/** The type a title carries, said in the app's own words. Null when the source did not say. */
@Composable
private fun heroKind(type: TvType?): String? = when (type) {
    TvType.Movie, TvType.AnimeMovie -> stringResource(R.string.home_layout_kind_movie)
    TvType.TvSeries, TvType.Cartoon -> stringResource(R.string.home_layout_kind_series)
    TvType.Anime, TvType.OVA -> stringResource(R.string.home_layout_kind_anime)
    else -> null
}

// Hero actions are now MivoPlayButton (Ivory, full width) and
// MivoSecondaryButton (My List / Info) in MivoNetflix.kt. The old red
// 136x42dp Play pill and the canvas-drawn ADD / INFO icons are gone —
// red is signal only, never a button fill.

@Composable
private fun MiraHome(state: HomeComposeState, actions: HomeComposeActions) {
    val continueItem = state.resume.firstOrNull()

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = BottomSpace)
    ) {
        item { HomeHeader(actions) }

        when {
            // Loading and failure are the Home screen's own states: the stock shimmer and the
            // stock error card are never shown on a phone.
            state.screenState == HomeScreenState.LOADING -> {
                item { HomeSkeleton() }
            }

            state.screenState == HomeScreenState.ERROR -> {
                item { HomeError(actions) }
            }

            state.screenState == HomeScreenState.NO_SOURCE -> {
                item { HomeEmpty(state, actions) }
            }

            state.sections.isEmpty() -> {
                if (continueItem != null) {
                    item { ContinueCard(continueItem) { actions.onOpen(continueItem) } }
                }
                item { HomeEmpty(state, actions) }
            }

            else -> {
                val hero = state.sections.firstOrNull()?.items?.firstOrNull()
                if (hero != null) {
                    item {
                        HeroPoster(
                            item = hero,
                            onPlay = { actions.onPlay(hero) },
                            onAddToList = { actions.onAddToList(hero) },
                            onInfo = { actions.onOpen(hero) }
                        )
                    }
                }
                if (continueItem != null) {
                    item { ContinueCard(continueItem) { actions.onOpen(continueItem) } }
                }
                itemsIndexed(state.sections) { index, section ->
                    SectionHeader(
                        title = section.name,
                        onSeeAll = section.source?.let { { actions.onSeeAll(section) } }
                    )
                    if (index == 1) {
                        WideRail(section, actions)
                    } else {
                        PosterRail(section, actions)
                    }
                }
            }
        }
    }
}

// ---------- Grid: search, filter chips and a grid of titles ----------

private enum class GridFilter(val labelRes: Int) {
    ALL(R.string.home_layout_filter_all),
    MOVIES(R.string.home_layout_filter_movies),
    SERIES(R.string.home_layout_filter_series),
    ANIME(R.string.home_layout_filter_anime);

    fun matches(type: TvType?): Boolean = when (this) {
        ALL -> true
        MOVIES -> type == TvType.Movie || type == TvType.AnimeMovie
        SERIES -> type == TvType.TvSeries || type == TvType.Cartoon
        ANIME -> type == TvType.Anime || type == TvType.OVA
    }
}

@Composable
private fun GridHome(state: HomeComposeState, actions: HomeComposeActions) {
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf(GridFilter.ALL) }
    val visible = remember(state.sections, filter) {
        state.sections.flatMap { it.items }
            .distinctBy { it.url }
            .filter { filter.matches(it.type) }
    }
    val more = state.sections.filter { it.hasNext }

    LazyVerticalGrid(
        columns = GridCells.Adaptive(minSize = 110.dp),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = BottomSpace),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp)
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                MiraText(
                    text = stringResource(R.string.home_layout_discover),
                    color = Ivory,
                    fontFamily = DisplayFont,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 32.sp
                )
                SearchField(
                    query = query,
                    onQueryChange = { query = it },
                    onSubmit = { actions.onSearch(query) }
                )
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    GridFilter.entries.forEach { option ->
                        val selected = option == filter
                        Box(
                            modifier = Modifier
                                .height(36.dp)
                                .clip(RoundedCornerShape(50))
                                .background(if (selected) Ivory else Color.Transparent)
                                .border(1.dp, if (selected) Ivory else Line, RoundedCornerShape(50))
                                .clickable { filter = option }
                                .padding(horizontal = 14.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            MiraText(
                                text = stringResource(option.labelRes),
                                color = if (selected) Obsidian else Ivory,
                                fontFamily = TextFont,
                                fontWeight = FontWeight.Bold,
                                fontSize = 14.sp
                            )
                        }
                    }
                }
            }
        }
        gridItems(visible, key = { it.url }) { item ->
            Column(modifier = Modifier.clickable { actions.onOpen(item) }) {
                Poster(item, Modifier.fillMaxWidth().aspectRatio(2f / 3f))
                TitleLine(item.name, null)
            }
        }
        if (more.isNotEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Graphite)
                        .clickable { more.forEach(actions.onShowMore) },
                    contentAlignment = Alignment.Center
                ) {
                    MiraText(
                        text = stringResource(R.string.home_layout_show_more),
                        color = Ivory,
                        fontFamily = TextFont,
                        fontWeight = FontWeight.Bold,
                        fontSize = 16.sp
                    )
                }
            }
        }
    }
}

@Composable
private fun SearchField(query: String, onQueryChange: (String) -> Unit, onSubmit: () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(48.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(Graphite)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.CenterStart
    ) {
        BasicTextField(
            value = query,
            onValueChange = onQueryChange,
            singleLine = true,
            textStyle = TextStyle(color = Ivory, fontFamily = TextFont, fontSize = 16.sp),
            cursorBrush = SolidColor(VividRed),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSubmit() }),
            modifier = Modifier.fillMaxWidth(),
            decorationBox = { inner ->
                if (query.isEmpty()) {
                    MiraText(
                        text = stringResource(R.string.home_layout_search_hint),
                        color = Muted,
                        fontFamily = TextFont,
                        fontSize = 16.sp
                    )
                }
                inner()
            }
        )
    }
}

// ---------- Shelves: continue watching, then rails ----------

@Composable
private fun ShelvesHome(state: HomeComposeState, actions: HomeComposeActions) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = BottomSpace)
    ) {
        item {
            MiraText(
                text = stringResource(R.string.home_layout_shelves_sub),
                color = Muted,
                fontFamily = TextFont,
                fontSize = 16.sp,
                modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp)
            )
        }
        if (state.resume.isNotEmpty()) {
            item {
                SectionHeader(
                    title = stringResource(R.string.home_layout_continue),
                    onSeeAll = null
                )
            }
            item {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    items(state.resume) { item ->
                        ResumeCard(item, onClick = { actions.onOpen(item) })
                    }
                }
            }
        }
        items(state.sections) { section ->
            SectionHeader(
                title = section.name,
                onSeeAll = section.source?.let { { actions.onSeeAll(section) } }
            )
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(section.items) { item ->
                    Column(
                        modifier = Modifier
                            .width(124.dp)
                            .clickable { actions.onOpen(item) }
                    ) {
                        Poster(item, Modifier.fillMaxWidth().aspectRatio(2f / 3f))
                        TitleLine(item.name, null)
                    }
                }
            }
        }
    }
}

@Composable
private fun ResumeCard(item: SearchResponse, onClick: () -> Unit) {
    val pos = (item as? DataStoreHelper.ResumeWatchingResult)?.watchPos
    val fraction = if (pos != null && pos.duration > 0L) {
        (pos.position.toFloat() / pos.duration.toFloat()).coerceIn(0f, 1f)
    } else 0f
    val minutesLeft = if (pos != null && pos.duration > pos.position) {
        ((pos.duration - pos.position) / 60_000L).coerceAtLeast(1L)
    } else null

    Column(
        modifier = Modifier
            .width(264.dp)
            .clickable(onClick = onClick)
    ) {
        Box(modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f)) {
            Poster(item, Modifier.fillMaxSize())
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .height(4.dp)
                    .background(Ivory.copy(alpha = 0.16f))
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(fraction)
                        .height(4.dp)
                        .background(VividRed)
                )
            }
        }
        val sub = minutesLeft?.let {
            stringResource(R.string.home_layout_time_left, it.toInt())
        }
        TitleLine(item.name, sub)
    }
}
