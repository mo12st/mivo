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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.res.stringResource
import com.mira.app.R
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.lagradost.cloudstream3.syncproviders.SyncAPI

/** One library list as the shelf screen needs it. */
data class MiraLibrarySection(
    val title: String,
    val count: String,
    val items: List<SyncAPI.LibraryItem>,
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
)

/**
 * مكتبتي: the saved titles as shelves, one shelf per library list, which is how the identity
 * document draws every list of titles. Every card carries the source name under the title.
 * Red stays out of here: nothing on this screen is an action.
 */
@Composable
fun MiraLibrary(
    state: MiraLibraryState,
    title: String,
    onOpen: (SyncAPI.LibraryItem) -> Unit,
    onLongPress: (SyncAPI.LibraryItem) -> Unit,
    /** Downloads is a tab inside Library, so the shelf carries the way in. */
    onDownloads: (() -> Unit)? = null,
) {
    // Filter chips from the approved design: All plus one chip per real
    // library list. Tapping a chip shows only that shelf; All shows every
    // non-empty shelf, as before. The chips come from the lists the user
    // actually has, so a list is never offered while it is empty.
    var selected by remember { mutableStateOf<String?>(null) }
    val visibleSections =
        if (selected == null) state.sections
        else state.sections.filter { it.title == selected }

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
            if (state.sections.isNotEmpty()) {
                val total = state.sections.sumOf { it.items.size }
                MiraText(
                    text = stringResource(R.string.mira_discover_titles_count, total),
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textSecondary,
                    modifier = Modifier.padding(top = 4.dp),
                )
                Spacer(Modifier.height(12.dp))
                LibraryChips(
                    labels = listOf(null) + state.sections.map { it.title },
                    selected = selected,
                    onSelect = { selected = it },
                )
            }
        }

        when {
            state.error != null -> Message(state.emptyTitle, state.error)
            state.sections.isEmpty() && state.loading -> Loading()
            state.sections.isEmpty() -> Message(state.emptyTitle, state.emptyBody)
            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = MiraSpace.Bottom),
            ) {
                items(visibleSections) { section ->
                    MiraSectionHeader(title = section.title, trailing = section.count)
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
        MiraPosterTitle(text = item.name, sub = item.apiName)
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
