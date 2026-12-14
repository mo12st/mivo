/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import coil3.compose.AsyncImage
import com.mira.app.R
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.lagradost.cloudstream3.syncproviders.SyncAPI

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

/**
 * مكتبتي: the saved titles as shelves, one shelf per library list. Watched,
 * Not Interested and Favorite Characters are always offered as chips — even
 * while empty, with a hint on their shelf — so the lists can be discovered
 * before anything is in them. Taste DNA + Cinema Wrapped close the All view.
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
        selected == null -> state.sections.filter { it.items.isNotEmpty() }
        showingCharacters -> emptyList()
        else -> state.sections.filter { it.title == selected }
    }
    val nothingAtAll = state.sections.all { it.items.isEmpty() } &&
        state.favoriteCharacters.isEmpty() &&
        (state.taste == null || state.taste.isEmpty)

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiraColors.Obsidian)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(
                    start = MiraSpace.Screen,
                    end = MiraSpace.Screen,
                    top = 18.dp,
                    bottom = 4.dp
                ),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                MiraText(text = title, style = MiraType.Screen)
                if (onDownloads != null) {
                    MivoSecondaryButton(
                        text = stringResource(R.string.title_downloads),
                        onClick = onDownloads
                    )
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
                Spacer(Modifier.height(12.dp))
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
                contentPadding = PaddingValues(bottom = MiraSpace.Bottom),
            ) {
                items(visibleSections) { section ->
                    MiraSectionHeader(title = section.title, trailing = section.count)
                    if (section.items.isEmpty()) {
                        section.emptyHint?.let { hint ->
                            MiraText(
                                text = hint,
                                style = MiraType.Body,
                                color = MiraToken.textSecondary,
                                modifier = Modifier.padding(
                                    start = MiraSpace.Screen,
                                    end = MiraSpace.Screen,
                                ),
                            )
                        }
                    } else {
                        LazyRow(
                            contentPadding = PaddingValues(
                                start = MiraSpace.Screen,
                                end = MiraSpace.Screen
                            ),
                            horizontalArrangement = Arrangement.spacedBy(MiraSpace.RailGap),
                        ) {
                            items(section.items, key = { it.syncId }) { item ->
                                MiraLibraryCard(
                                    item = item,
                                    onOpen = { onOpen(item) },
                                    onLongPress = { onLongPress(item) },
                                )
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
                        item(key = "taste-wrapped") { MiraTasteWrappedCard(taste) }
                    }
                }
            }
        }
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
    MiraSectionHeader(
        title = stringResource(R.string.mira_list_favorite_characters),
        trailing = if (characters.isEmpty()) null
        else java.text.NumberFormat.getInstance().format(characters.size),
    )
    if (characters.isEmpty()) {
        MiraText(
            text = stringResource(R.string.mira_list_empty_characters),
            style = MiraType.Body,
            color = MiraToken.textSecondary,
            modifier = Modifier.padding(
                start = MiraSpace.Screen,
                end = MiraSpace.Screen,
            ),
        )
        return
    }
    LazyRow(
        contentPadding = PaddingValues(horizontal = MiraSpace.Screen),
        horizontalArrangement = Arrangement.spacedBy(MiraSpace.RailGap),
    ) {
        items(characters, key = { it.name }) { character ->
            Column(
                modifier = Modifier
                    .width(84.dp)
                    .clickable { onOpen(character) },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Box(
                        modifier = Modifier
                            .size(72.dp)
                            .clip(CircleShape)
                            .background(MiraColors.Graphite),
                        contentAlignment = Alignment.Center,
                    ) {
                        MiraText(
                            text = character.name.firstOrNull()?.toString() ?: "",
                            style = MiraType.Section,
                            color = MiraToken.textTertiary,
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
                            .background(MiraColors.Obsidian)
                            .clickable { onRemove(character) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_baseline_favorite_24),
                            contentDescription = stringResource(R.string.mira_list_remove),
                            tint = MiraToken.signal,
                            modifier = Modifier.size(17.dp),
                        )
                    }
                }
                MiraText(
                    text = character.name,
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textPrimary,
                    maxLines = 2,
                    textAlign = TextAlign.Center,
                )
                val sub = character.role?.takeIf { it.isNotBlank() }
                    ?: character.fromTitle?.takeIf { it.isNotBlank() }
                        ?.let { stringResource(R.string.mira_list_character_from, it) }
                sub?.let {
                    MiraText(
                        text = it,
                        style = MiraTypeTokens.Caption,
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

/** Taste DNA + Cinema Wrapped on one Graphite card. Every number is a real
 *  count from the stored library (see MiraLibraryLists.tasteStats). */
@Composable
fun MiraTasteWrappedCard(
    taste: MiraTasteStats,
    horizontalPadding: Dp = MiraSpace.Screen,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(
                start = horizontalPadding,
                end = horizontalPadding,
                top = MiraSpace.Block,
            )
            .clip(MiraShape.Card)
            .background(MiraColors.Graphite)
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        MiraText(
            text = stringResource(R.string.mira_taste_title),
            style = MiraType.Section,
        )
        val counts = listOf(
            stringResource(R.string.mira_taste_saved, taste.totalTitles),
            stringResource(R.string.mira_taste_watched, taste.watchedCount),
            stringResource(R.string.mira_taste_watching, taste.watchingCount),
            stringResource(R.string.mira_taste_planned, taste.plannedCount),
        )
        MiraText(
            text = counts.joinToString(" · "),
            style = MiraType.Body,
            color = MiraToken.textSecondary,
        )
        val kinds = listOfNotNull(
            taste.kindCounts[MiraTasteKind.MOVIE]?.takeIf { it > 0 }?.let {
                stringResource(R.string.home_layout_kind_movie) + " " + it
            },
            taste.kindCounts[MiraTasteKind.SERIES]?.takeIf { it > 0 }?.let {
                stringResource(R.string.home_layout_kind_series) + " " + it
            },
            taste.kindCounts[MiraTasteKind.ANIME]?.takeIf { it > 0 }?.let {
                stringResource(R.string.home_layout_kind_anime) + " " + it
            },
        )
        if (kinds.isNotEmpty()) {
            MiraText(
                text = kinds.joinToString(" · "),
                style = MiraType.Body,
                color = MiraToken.textSecondary,
            )
        }
        if (taste.topTags.isNotEmpty()) {
            MiraText(
                text = stringResource(R.string.mira_taste_top_genres),
                style = MiraType.Meta,
                color = MiraToken.textSecondary,
            )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(taste.topTags, key = { it.first }) { (tag, count) ->
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .border(1.dp, MiraToken.borderStrong, RoundedCornerShape(50))
                            .padding(horizontal = 12.dp, vertical = 6.dp)
                    ) {
                        MiraText(
                            text = tag + " · " + count,
                            style = MiraTypeTokens.Caption,
                            color = MiraToken.textPrimary,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(MiraColors.Line)
        )
        MiraText(
            text = stringResource(R.string.mira_wrapped_title),
            style = MiraType.Section,
        )
        if (taste.addedThisMonth == 0 && taste.watchedThisMonth == 0) {
            MiraText(
                text = stringResource(R.string.mira_wrapped_empty),
                style = MiraType.Body,
                color = MiraToken.textSecondary,
            )
        } else {
            MiraText(
                text = stringResource(
                    R.string.mira_wrapped_month,
                    taste.addedThisMonth,
                    taste.watchedThisMonth,
                ),
                style = MiraType.Body,
                color = MiraToken.textSecondary,
            )
            taste.topTagThisMonth?.let { tag ->
                MiraText(
                    text = stringResource(R.string.mira_wrapped_top_genre, tag),
                    style = MiraType.Body,
                    color = MiraToken.signal,
                )
            }
        }
    }
}

private val CardWidth = 124.dp
private val CardHeight = 186.dp

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MiraLibraryCard(
    item: SyncAPI.LibraryItem,
    onOpen: () -> Unit,
    onLongPress: () -> Unit,
) {
    val total = item.episodesTotal ?: 0
    val done = item.episodesCompleted ?: 0
    Column(
        modifier = Modifier
            .width(CardWidth)
            .clip(MiraShape.Poster)
            .combinedClickable(onClick = onOpen, onLongClick = onLongPress)
    ) {
        Box {
            MiraPoster(
                item = item,
                modifier = Modifier
                    .width(CardWidth)
                    .height(CardHeight)
            )
            if (total > 0 && done in 1 until total) {
                // One progress rule everywhere: 3dp red fill on the card's
                // bottom edge, on an Obsidian track — not an inset pill.
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(3.dp)
                        .align(Alignment.BottomCenter)
                        .background(MiraToken.bgCanvas)
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth((done.toFloat() / total.toFloat()).coerceIn(0f, 1f))
                            .height(3.dp)
                            .background(MiraToken.signal)
                    )
                }
            }
        }
        MiraPosterTitle(text = item.name)
    }
}

/** Filter chips: All plus one chip per library list the user has.
 *  A null label is the All chip. The selected chip is Signal red,
 *  as in the approved design; unselected chips are quiet. */
@Composable
private fun LibraryChips(
    labels: List<String?>,
    selected: String?,
    onSelect: (String?) -> Unit,
) {
    // The header column already carries the screen margin, so the row
    // itself takes no extra padding.
    LazyRow(
        horizontalArrangement = Arrangement.spacedBy(MiraSpace.RailGap),
    ) {
        items(labels) { label ->
            val active = label == selected
            val text = label ?: stringResource(R.string.mira_discover_chip_all)
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .background(if (active) MiraToken.signal else MiraToken.bgSurface)
                    .border(
                        1.dp,
                        if (active) MiraToken.signal else MiraToken.borderStrong,
                        RoundedCornerShape(50)
                    )
                    .clickable { onSelect(label) }
                    .padding(horizontal = 16.dp, vertical = 9.dp)
            ) {
                MiraText(
                    text = text,
                    style = MiraTypeTokens.Caption,
                    color = if (active) MiraToken.textPrimary else MiraToken.textSecondary,
                    maxLines = 1,
                )
            }
        }
    }
}

/**
 * The shelf while the library is still coming in: the same bones as a real shelf, quiet blocks,
 * never a spinner and never a grey grid. It scrolls like the shelf does, so the last block peeks
 * at the edge exactly the way a real card does.
 */
@Composable
private fun Loading() {
    Column(modifier = Modifier.fillMaxWidth()) {
        Box(
            modifier = Modifier
                .padding(start = MiraSpace.Screen, top = MiraSpace.Block)
                .width(96.dp)
                .height(16.dp)
                .clip(MiraShape.Pill)
                .background(MiraColors.Graphite)
        )
        LazyRow(
            modifier = Modifier.padding(top = 12.dp),
            contentPadding = PaddingValues(horizontal = MiraSpace.Screen),
            horizontalArrangement = Arrangement.spacedBy(MiraSpace.RailGap),
            userScrollEnabled = false,
        ) {
            items(3) {
                Column {
                    Box(
                        modifier = Modifier
                            .width(CardWidth)
                            .height(CardHeight)
                            .clip(MiraShape.Poster)
                            .background(MiraColors.Graphite)
                    )
                    Box(
                        modifier = Modifier
                            .padding(top = 10.dp)
                            .width(88.dp)
                            .height(12.dp)
                            .clip(MiraShape.Pill)
                            .background(MiraColors.Graphite)
                    )
                    Box(
                        modifier = Modifier
                            .padding(top = 6.dp)
                            .width(52.dp)
                            .height(10.dp)
                            .clip(MiraShape.Pill)
                            .background(MiraColors.Graphite)
                    )
                }
            }
        }
    }
}

/** The designed empty state and the failure state, both on the same bones. */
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
                .size(64.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(MiraColors.Graphite)
        )
        if (!title.isNullOrBlank()) {
            MiraText(
                text = title,
                style = MiraType.HeroSmall,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 20.dp)
            )
        }
        if (!body.isNullOrBlank()) {
            MiraText(
                text = body,
                style = MiraType.Body,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 10.dp)
            )
        }
    }
}
