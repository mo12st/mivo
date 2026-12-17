/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 *
 * Library (مكتبتي), rebuilt to the desktop design (mivo-desktop/src/styles.css
 * .ph / .chip / .rh / .car / .grid / .poster / .es / .stat / .bar): a page
 * header with the real title count, Graphite filter chips with a red-tinted
 * active state, poster shelves in the All view and a three-column grid inside
 * a single list, designed empty states, and Taste DNA / Cinema Wrapped as
 * stat cards. Only the sources engine is inherited; no stock screen or
 * source/provider name is ever drawn here.
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.syncproviders.SyncAPI
import com.mira.app.R
import java.util.Calendar

/** One library list as the shelf screen needs it. A section may be empty
 *  (Watched / Not Interested always exist as chips); [emptyHint] is what
 *  its shelf says instead of posters when it is. */
data class MiraLibrarySection(
    val title: String,
    val count: String,
    val items: List<SyncAPI.LibraryItem>,
    val emptyHint: String? = null,
)

/**
 * Everything the screen needs, so it draws its own loading, failure and empty states instead of
 * leaving a blank page behind an overlay.
 */
data class MiraLibraryState(
    val loading: Boolean = false,
    val error: String? = null,
    val sections: List<MiraLibrarySection> = emptyList(),
    val emptyTitle: String = "",
    val emptyBody: String = "",
    /** Hearted cast members; their own rail, not a poster shelf. */
    val favoriteCharacters: List<MiraFavoriteCharacter> = emptyList(),
    /** Taste DNA + Cinema Wrapped, counted from the real library.
     *  Null while loading; the card hides itself when there is no data. */
    val taste: MiraTasteStats? = null,
)

/** Shelves to draw for a chip: every non-empty shelf, or the one that was picked. */
fun MiraLibraryState.sectionsFor(selected: String?): List<MiraLibrarySection> =
    if (selected == null) sections.filter { it.items.isNotEmpty() }
    else sections.filter { it.title == selected }

/** Nothing at all to show, so the empty card replaces the shelves. */
val MiraLibraryState.nothingAtAll: Boolean
    get() = sections.all { it.items.isEmpty() } &&
        favoriteCharacters.isEmpty() &&
        (taste == null || taste.isEmpty)

// Desktop tokens (styles.css :root): --bg #101012, --bg2 #151518,
// --card #202024, --red #F04452, --text #F2EEEE, --line ivory at 7%.
private val Panel = Color(0xFF151518)
private val Line = MiraColors.Ivory.copy(alpha = 0.07f)
private val ScreenPad = 20.dp
private val CardWidth = 128.dp

/**
 * مكتبتي: the saved titles as shelves, one shelf per library list. Watched,
 * Not Interested and Favorite Characters are always offered as chips — even
 * while empty, with a hint card on their shelf — so the lists can be
 * discovered before anything is in them. Picking one list switches its
 * shelf to the desktop grid; Taste DNA + Cinema Wrapped close the All view.
 */
@Composable
fun MiraLibrary(
    state: MiraLibraryState,
    title: String,
    onOpen: (SyncAPI.LibraryItem) -> Unit,
    onLongPress: (SyncAPI.LibraryItem) -> Unit,
    /** Downloads is a tab inside Library, so the shelf carries the way in. */
    onDownloads: (() -> Unit)? = null,
    onOpenCharacter: (MiraFavoriteCharacter) -> Unit = {},
    onRemoveCharacter: (MiraFavoriteCharacter) -> Unit = {},
) {
    val charactersLabel = stringResource(R.string.mira_list_favorite_characters)
    // Filter chips: All, one per library list (Watched / Not Interested are
    // always among them, empty or not), then Favorite Characters.
    var selected by remember { mutableStateOf<String?>(null) }
    val showingCharacters = selected == charactersLabel
    val visibleSections = when {
        selected == null -> state.sectionsFor(null)
        showingCharacters -> emptyList()
        else -> state.sectionsFor(selected)
    }
    val nothingAtAll = state.nothingAtAll

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiraColors.Obsidian),
    ) {
        // Desktop .ph page header: big title, muted count under it,
        // Downloads as a Graphite pill at the far edge.
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = ScreenPad, end = ScreenPad, top = 20.dp, bottom = 4.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                MiraText(
                    text = title,
                    style = MiraTypeTokens.Heading.copy(fontSize = 28.sp, lineHeight = 34.sp),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (onDownloads != null) {
                    Row(
                        modifier = Modifier
                            .height(38.dp)
                            .clip(RoundedCornerShape(50))
                            .background(MiraColors.Graphite)
                            .border(1.dp, Line, RoundedCornerShape(50))
                            .clickable(onClick = onDownloads)
                            .padding(horizontal = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(7.dp),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_tab_downloads),
                            contentDescription = null,
                            tint = MiraColors.Ivory,
                            modifier = Modifier.size(17.dp),
                        )
                        MiraText(
                            text = stringResource(R.string.title_downloads),
                            style = MiraTypeTokens.Caption,
                            color = MiraColors.Ivory,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                        )
                    }
                }
            }
            if (state.sections.isNotEmpty() || state.favoriteCharacters.isNotEmpty()) {
                val total = state.sections.sumOf { it.items.size }
                MiraText(
                    text = stringResource(R.string.mira_discover_titles_count, total),
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textSecondary,
                    modifier = Modifier.padding(top = 4.dp),
                )
                Spacer(Modifier.height(14.dp))
                LibraryChips(
                    labels = listOf(null) +
                        state.sections.map { it.title }.distinct() +
                        charactersLabel,
                    selected = selected,
                    onSelect = { selected = it },
                )
            }
        }

        when {
            state.error != null -> Message(state.emptyTitle, state.error)
            state.loading && nothingAtAll -> Loading()
            selected == null && nothingAtAll ->
                Message(state.emptyTitle, state.emptyBody)
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 120.dp),
            ) {
                visibleSections.forEachIndexed { sectionIndex, section ->
                    item(key = "head:" + sectionIndex + ":" + section.title) {
                        SectionHeader(section.title, trailing = section.count)
                    }
                    if (section.items.isEmpty()) {
                        section.emptyHint?.let { hint ->
                            item(key = "empty:" + sectionIndex + ":" + section.title) { EmptyHintCard(hint) }
                        }
                    } else if (selected == null) {
                        // All view: one horizontal shelf per list (.car).
                        item(key = "shelf:" + sectionIndex + ":" + section.title) {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = ScreenPad),
                                horizontalArrangement = Arrangement.spacedBy(14.dp),
                            ) {
                                items(section.items, key = { it.syncId }) { item ->
                                    MiraLibraryCard(
                                        item = item,
                                        modifier = Modifier.width(CardWidth),
                                        onOpen = { onOpen(item) },
                                        onLongPress = { onLongPress(item) },
                                    )
                                }
                            }
                        }
                    } else {
                        // Inside one list: the desktop grid, three across.
                        val rows = section.items.chunked(3)
                        items(rows.size, key = { "grid:" + sectionIndex + ":" + section.title + ":" + it }) { rowIndex ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(
                                        start = ScreenPad,
                                        end = ScreenPad,
                                        bottom = 20.dp,
                                    ),
                                horizontalArrangement = Arrangement.spacedBy(14.dp),
                            ) {
                                rows[rowIndex].forEach { item ->
                                    Box(modifier = Modifier.weight(1f)) {
                                        MiraLibraryCard(
                                            item = item,
                                            modifier = Modifier.fillMaxWidth(),
                                            onOpen = { onOpen(item) },
                                            onLongPress = { onLongPress(item) },
                                        )
                                    }
                                }
                                repeat(3 - rows[rowIndex].size) {
                                    Spacer(modifier = Modifier.weight(1f))
                                }
                            }
                        }
                    }
                }
                if (selected == null || showingCharacters) {
                    item(key = "favorite-characters") {
                        FavoriteCharactersRail(
                            characters = state.favoriteCharacters,
                            showEmptyHint = showingCharacters,
                            onOpen = onOpenCharacter,
                            onRemove = onRemoveCharacter,
                        )
                    }
                }
                if (selected == null) {
                    state.taste?.takeIf { !it.isEmpty }?.let { taste ->
                        item(key = "taste-wrapped") {
                            Spacer(Modifier.height(8.dp))
                            MiraTasteWrappedCard(taste)
                        }
                    }
                }
            }
        }
    }
}

/** Shelf heading: red tick + extrabold title + the real count in a quiet
 *  Graphite pill (desktop .rh with its count chip). */
@Composable
private fun SectionHeader(title: String, trailing: String? = null) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = ScreenPad, end = ScreenPad, top = 30.dp, bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier
                .width(3.dp)
                .height(18.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(MiraColors.Red),
        )
        MiraText(
            text = title,
            style = MiraTypeTokens.Section,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        trailing?.takeIf { it.isNotBlank() }?.let { count ->
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .background(MiraColors.Graphite)
                    .padding(horizontal = 9.dp, vertical = 2.dp),
            ) {
                MiraText(
                    text = count,
                    style = MiraTypeTokens.Caption.copy(fontSize = 12.sp),
                    color = MiraToken.textSecondary,
                    maxLines = 1,
                )
            }
        }
    }
}

/** An empty list's shelf: a Panel card with an icon tile and the hint,
 *  the desktop empty state (.es) shrunk to shelf height. */
@Composable
private fun EmptyHintCard(hint: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = ScreenPad, end = ScreenPad)
            .clip(RoundedCornerShape(16.dp))
            .background(Panel)
            .border(1.dp, Line, RoundedCornerShape(16.dp))
            .padding(18.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            modifier = Modifier
                .size(48.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(MiraColors.Graphite),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_tab_library),
                contentDescription = null,
                tint = MiraToken.textSecondary,
                modifier = Modifier.size(22.dp),
            )
        }
        MiraText(
            text = hint,
            style = MiraTypeTokens.Body.copy(fontSize = 14.sp, lineHeight = 21.sp),
            color = MiraToken.textSecondary,
            modifier = Modifier.weight(1f),
        )
    }
}

/** شخصياتي المفضلة: hearted cast members as circles, like the cast rail
 *  they came from. The filled heart removes; tapping the person reopens
 *  the title they were found in. */
@Composable
private fun FavoriteCharactersRail(
    characters: List<MiraFavoriteCharacter>,
    showEmptyHint: Boolean,
    onOpen: (MiraFavoriteCharacter) -> Unit,
    onRemove: (MiraFavoriteCharacter) -> Unit,
) {
    if (characters.isEmpty() && !showEmptyHint) return
    SectionHeader(
        title = stringResource(R.string.mira_list_favorite_characters),
        trailing = if (characters.isEmpty()) null
        else java.text.NumberFormat.getInstance().format(characters.size),
    )
    if (characters.isEmpty()) {
        EmptyHintCard(stringResource(R.string.mira_list_empty_characters))
        return
    }
    LazyRow(
        contentPadding = PaddingValues(horizontal = ScreenPad),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        items(characters, key = { it.name }) { character ->
            Column(
                modifier = Modifier
                    .width(84.dp)
                    .clickable { onOpen(character) },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Box {
                    Box(
                        modifier = Modifier
                            .size(74.dp)
                            .clip(CircleShape)
                            .background(
                                Brush.linearGradient(
                                    listOf(MiraColors.Crimson, MiraColors.Graphite),
                                ),
                            )
                            .border(1.dp, Line, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        MiraText(
                            text = character.name.firstOrNull()?.toString() ?: "",
                            style = MiraTypeTokens.Section,
                            color = MiraColors.Ivory.copy(alpha = 0.7f),
                        )
                        if (!character.image.isNullOrBlank()) {
                            AsyncImage(
                                model = character.image,
                                contentDescription = null,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .fillMaxSize()
                                    .clip(CircleShape),
                            )
                        }
                    }
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .size(28.dp)
                            .clip(CircleShape)
                            .background(MiraColors.Obsidian.copy(alpha = 0.88f))
                            .border(1.dp, Line, CircleShape)
                            .clickable { onRemove(character) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_baseline_favorite_24),
                            contentDescription = stringResource(R.string.mira_list_remove),
                            tint = MiraColors.Red,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
                MiraText(
                    text = character.name,
                    style = MiraTypeTokens.Caption,
                    color = MiraColors.Ivory,
                    fontWeight = FontWeight.Bold,
                    maxLines = 2,
                    textAlign = TextAlign.Center,
                )
                val sub = character.role?.takeIf { it.isNotBlank() }
                    ?: character.fromTitle?.takeIf { it.isNotBlank() }
                        ?.let { stringResource(R.string.mira_list_character_from, it) }
                sub?.let {
                    MiraText(
                        text = it,
                        style = MiraTypeTokens.Caption.copy(fontSize = 12.sp),
                        color = MiraToken.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}

/**
 * Taste DNA + Cinema Wrapped as desktop stat cards. Every number is a real
 * count from the stored library (see MiraLibraryLists.tasteStats): stat
 * tiles for watched / watching / in-my-list, the kind mix as a segmented
 * bar, top genres as proportional bars, then Wrapped on the crimson
 * gradient card. Nothing is estimated or invented.
 */
@Composable
fun MiraTasteWrappedCard(
    taste: MiraTasteStats,
    horizontalPadding: Dp = ScreenPad,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = horizontalPadding, end = horizontalPadding, top = 30.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // ---- Taste DNA -------------------------------------------------
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(Panel)
                .border(1.dp, Line, RoundedCornerShape(16.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(MiraColors.Red),
                )
                MiraText(
                    text = stringResource(R.string.mira_taste_title),
                    style = MiraTypeTokens.Section,
                    modifier = Modifier.weight(1f, fill = false),
                )
                MiraText(
                    text = stringResource(R.string.mira_taste_saved, taste.totalTitles),
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textSecondary,
                    maxLines = 1,
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                StatTile(
                    value = taste.watchedCount,
                    label = stringResource(R.string.mira_list_watched),
                    modifier = Modifier.weight(1f),
                )
                StatTile(
                    value = taste.watchingCount,
                    label = stringResource(R.string.mira_watch_watching),
                    modifier = Modifier.weight(1f),
                )
                StatTile(
                    value = taste.plannedCount,
                    label = stringResource(R.string.mira_watch_planned),
                    modifier = Modifier.weight(1f),
                )
            }

            // Watched share of everything saved, as the desktop .bar.
            if (taste.totalTitles > 0) {
                ProportionBar(fraction = taste.watchedFraction)
            }

            // Kind mix: segmented bar + legend, real counts only.
            val kinds = listOfNotNull(
                taste.kindCounts[MiraTasteKind.MOVIE]?.takeIf { it > 0 }?.let {
                    stringResource(R.string.home_layout_kind_movie) to it
                },
                taste.kindCounts[MiraTasteKind.SERIES]?.takeIf { it > 0 }?.let {
                    stringResource(R.string.home_layout_kind_series) to it
                },
                taste.kindCounts[MiraTasteKind.ANIME]?.takeIf { it > 0 }?.let {
                    stringResource(R.string.home_layout_kind_anime) to it
                },
            )
            if (kinds.isNotEmpty()) {
                val kindTotal = kinds.sumOf { it.second }.coerceAtLeast(1)
                val segmentColors = listOf(
                    MiraColors.Red,
                    MiraColors.Ivory.copy(alpha = 0.55f),
                    MiraColors.Crimson,
                )
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(6.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(MiraColors.Ivory.copy(alpha = 0.08f)),
                    ) {
                        kinds.forEachIndexed { index, (_, count) ->
                            Box(
                                modifier = Modifier
                                    .weight(count.toFloat() / kindTotal)
                                    .height(6.dp)
                                    .background(segmentColors[index % segmentColors.size]),
                            )
                        }
                    }
                    MiraText(
                        text = kinds.joinToString(" · ") { (label, count) -> "$label $count" },
                        style = MiraTypeTokens.Caption,
                        color = MiraToken.textSecondary,
                    )
                }
            }

            if (taste.topTags.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    MiraText(
                        text = stringResource(R.string.mira_taste_top_genres),
                        style = MiraTypeTokens.Label.copy(letterSpacing = 0.8.sp),
                        color = MiraToken.textSecondary,
                    )
                    val maxCount = taste.topTags.maxOf { it.second }.coerceAtLeast(1)
                    taste.topTags.take(4).forEach { (tag, count) ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            MiraText(
                                text = tag,
                                style = MiraTypeTokens.Caption,
                                color = MiraColors.Ivory,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.width(96.dp),
                            )
                            Box(modifier = Modifier.weight(1f)) {
                                ProportionBar(fraction = count.toFloat() / maxCount)
                            }
                            MiraText(
                                text = count.toString(),
                                style = MiraTypeTokens.Caption,
                                color = MiraToken.textSecondary,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }

            val extras = listOfNotNull(
                taste.favoritesCount.takeIf { it > 0 }?.let {
                    stringResource(R.string.favorites_list_name) + " " + it
                },
                taste.favoriteCharactersCount.takeIf { it > 0 }?.let {
                    stringResource(R.string.mira_list_favorite_characters) + " " + it
                },
                taste.notInterestedCount.takeIf { it > 0 }?.let {
                    stringResource(R.string.mira_list_not_interested) + " " + it
                },
            )
            if (extras.isNotEmpty()) {
                FlowPills(extras)
            }
        }

        // ---- Cinema Wrapped --------------------------------------------
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(
                    Brush.linearGradient(
                        listOf(MiraColors.Crimson, Panel, MiraColors.Obsidian),
                    ),
                )
                .border(1.dp, Line, RoundedCornerShape(16.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            MiraText(
                text = stringResource(R.string.mira_wrapped_title),
                style = MiraTypeTokens.Section,
            )
            if (taste.addedThisMonth == 0 && taste.watchedThisMonth == 0) {
                MiraText(
                    text = stringResource(R.string.mira_wrapped_empty),
                    style = MiraTypeTokens.Body.copy(fontSize = 14.sp, lineHeight = 21.sp),
                    color = MiraColors.Ivory.copy(alpha = 0.78f),
                )
            } else {
                MiraText(
                    text = stringResource(
                        R.string.mira_wrapped_month,
                        taste.addedThisMonth,
                        taste.watchedThisMonth,
                    ),
                    style = MiraTypeTokens.Body.copy(fontSize = 15.sp, lineHeight = 22.sp),
                    color = MiraColors.Ivory.copy(alpha = 0.88f),
                )
                taste.topTagThisMonth?.let { tag ->
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .background(MiraColors.Red.copy(alpha = 0.18f))
                            .border(1.dp, MiraColors.Red.copy(alpha = 0.5f), RoundedCornerShape(50))
                            .padding(horizontal = 13.dp, vertical = 5.dp),
                    ) {
                        MiraText(
                            text = stringResource(R.string.mira_wrapped_top_genre, tag),
                            style = MiraTypeTokens.Caption,
                            color = MiraColors.Ivory,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
    }
}

/** Desktop .stat tile: muted label over a big extrabold number. */
@Composable
private fun StatTile(value: Int, label: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .background(MiraColors.Graphite)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        MiraText(
            text = value.toString(),
            style = MiraTypeTokens.Heading.copy(fontSize = 24.sp, lineHeight = 28.sp),
            maxLines = 1,
        )
        MiraText(
            text = label,
            style = MiraTypeTokens.Caption.copy(fontSize = 12.sp),
            color = MiraToken.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** Desktop .bar: ivory track, crimson-to-red gradient fill. */
@Composable
private fun ProportionBar(fraction: Float) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(6.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(MiraColors.Ivory.copy(alpha = 0.08f)),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(fraction.coerceIn(0f, 1f))
                .height(6.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(
                    Brush.horizontalGradient(
                        listOf(Color(0xFFB92D40), MiraColors.Red),
                    ),
                ),
        )
    }
}

@Composable
private fun FlowPills(labels: List<String>) {
    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(labels) { label ->
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .background(MiraColors.Ivory.copy(alpha = 0.08f))
                    .padding(horizontal = 12.dp, vertical = 5.dp),
            ) {
                MiraText(
                    text = label,
                    style = MiraTypeTokens.Caption.copy(fontSize = 12.sp),
                    color = MiraColors.Ivory,
                    maxLines = 1,
                )
            }
        }
    }
}

/**
 * Poster card, desktop .mc/.poster/.cap: 2:3 art at 12dp radius, red
 * progress rule on the poster's bottom edge, bold title and a muted real
 * sub-line (episode progress, else kind, else year). The item's source
 * name is never drawn.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MiraLibraryCard(
    item: SyncAPI.LibraryItem,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit,
    onLongPress: () -> Unit,
) {
    val total = item.episodesTotal ?: 0
    val done = item.episodesCompleted ?: 0
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .combinedClickable(onClick = onOpen, onLongClick = onLongPress),
    ) {
        Box {
            MiraPoster(
                item = item,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(2f / 3f),
            )
            if (total > 0 && done in 1 until total) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(4.dp)
                        .align(Alignment.BottomCenter)
                        .background(MiraColors.Ivory.copy(alpha = 0.18f)),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth((done.toFloat() / total.toFloat()).coerceIn(0f, 1f))
                            .height(4.dp)
                            .background(MiraColors.Red),
                    )
                }
            }
        }
        MiraText(
            text = item.name,
            style = MiraTypeTokens.List.copy(fontSize = 14.sp, lineHeight = 18.sp),
            color = MiraColors.Ivory,
            fontWeight = FontWeight.Bold,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 9.dp),
        )
        val sub = when {
            total > 0 && done > 0 -> "$done/$total"
            else -> kindLabel(item.type) ?: item.releaseDate?.let { date ->
                Calendar.getInstance().apply { time = date }
                    .get(Calendar.YEAR).toString()
            }
        }
        sub?.let {
            MiraText(
                text = it,
                style = MiraTypeTokens.Caption.copy(fontSize = 12.sp),
                color = MiraToken.textSecondary,
                maxLines = 1,
                modifier = Modifier.padding(top = 2.dp),
            )
        }
    }
}

@Composable
private fun kindLabel(type: TvType?): String? = when (type) {
    TvType.Movie, TvType.AnimeMovie -> stringResource(R.string.home_layout_kind_movie)
    TvType.TvSeries, TvType.Cartoon -> stringResource(R.string.home_layout_kind_series)
    TvType.Anime, TvType.OVA -> stringResource(R.string.home_layout_kind_anime)
    else -> null
}

/** Filter chips, desktop .chip: Graphite pill, muted label; the active
 *  chip is red-tinted with a red border and Ivory text, never solid red.
 *  A null label is the All chip. */
@Composable
private fun LibraryChips(
    labels: List<String?>,
    selected: String?,
    onSelect: (String?) -> Unit,
) {
    LazyRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        items(labels) { label ->
            val active = label == selected
            val text = label ?: stringResource(R.string.mira_discover_chip_all)
            Box(
                modifier = Modifier
                    .height(36.dp)
                    .clip(RoundedCornerShape(50))
                    .background(
                        if (active) MiraColors.Red.copy(alpha = 0.15f)
                        else MiraColors.Graphite,
                    )
                    .border(
                        width = 1.dp,
                        color = if (active) MiraColors.Red.copy(alpha = 0.5f)
                        else Color.Transparent,
                        shape = RoundedCornerShape(50),
                    )
                    .clickable { onSelect(label) }
                    .padding(horizontal = 16.dp),
                contentAlignment = Alignment.Center,
            ) {
                MiraText(
                    text = text,
                    style = MiraTypeTokens.Caption,
                    color = if (active) MiraColors.Ivory else MiraToken.textSecondary,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                )
            }
        }
    }
}

/**
 * The shelves while the library is still coming in: the same bones as real
 * shelves, quiet Graphite blocks, never a spinner and never a grey grid.
 */
@Composable
private fun Loading() {
    Column(modifier = Modifier.fillMaxWidth()) {
        repeat(2) {
            Box(
                modifier = Modifier
                    .padding(start = ScreenPad, top = 30.dp)
                    .width(96.dp)
                    .height(18.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(MiraColors.Graphite),
            )
            LazyRow(
                modifier = Modifier.padding(top = 14.dp),
                contentPadding = PaddingValues(horizontal = ScreenPad),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                userScrollEnabled = false,
            ) {
                items(3) {
                    Column {
                        Box(
                            modifier = Modifier
                                .width(CardWidth)
                                .aspectRatio(2f / 3f)
                                .clip(RoundedCornerShape(12.dp))
                                .background(MiraColors.Graphite),
                        )
                        Box(
                            modifier = Modifier
                                .padding(top = 10.dp)
                                .width(88.dp)
                                .height(13.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .background(MiraColors.Graphite),
                        )
                        Box(
                            modifier = Modifier
                                .padding(top = 6.dp)
                                .width(52.dp)
                                .height(11.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .background(MiraColors.Graphite),
                        )
                    }
                }
            }
        }
    }
}

/** The designed empty / failure state, desktop .es bones: Graphite icon
 *  tile, extrabold title, muted body. */
@Composable
private fun Message(title: String?, body: String?) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier
                .size(76.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(MiraColors.Graphite),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_tab_library),
                contentDescription = null,
                tint = MiraToken.textSecondary,
                modifier = Modifier.size(32.dp),
            )
        }
        if (!title.isNullOrBlank()) {
            MiraText(
                text = title,
                style = MiraTypeTokens.Section,
                color = MiraColors.Ivory,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 18.dp),
            )
        }
        if (!body.isNullOrBlank()) {
            MiraText(
                text = body,
                style = MiraTypeTokens.Body.copy(fontSize = 14.sp, lineHeight = 21.sp),
                color = MiraToken.textSecondary,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 8.dp),
            )
        }
    }
}
