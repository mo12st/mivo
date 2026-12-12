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
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mira.app.R
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.ui.search.SearchHistoryItem

/** One source's results for the current query. */
class MiraSearchSection(
    val name: String,
    val items: List<SearchResponse>,
    val hasNext: Boolean,
)

/** What Discover knows. The fragment writes it, the screen reads it. */
class MiraDiscoverState {
    var query by mutableStateOf("")
    var loading by mutableStateOf(false)

    /** True once a search has run, so an empty result list can be told apart from the idle screen. */
    var searched by mutableStateOf(false)
    var sections by mutableStateOf<List<MiraSearchSection>>(emptyList())
    var history by mutableStateOf<List<SearchHistoryItem>>(emptyList())
    var suggestions by mutableStateOf<List<String>>(emptyList())

    /** Types the installed sources actually support, so the chips never offer something empty. */
    var types by mutableStateOf<List<TvType>>(emptyList())
    var selectedTypes by mutableStateOf<Set<TvType>>(emptySet())
    var providers by mutableStateOf<List<String>>(emptyList())
    var selectedProviders by mutableStateOf<Set<String>>(emptySet())
    var filterOpen by mutableStateOf(false)
    /** Sources that did not answer the last search. */
    var failedProviders by mutableStateOf<List<String>>(emptyList())
}

/** What the screen sends back to the fragment. */
class MiraDiscoverActions(
    val onQuery: (String) -> Unit,
    val onClear: () -> Unit,
    val onSubmit: (String) -> Unit,
    val onVoice: () -> Unit,
    val onTypeToggle: (TvType?) -> Unit,
    val onOpenFilter: () -> Unit,
    val onCloseFilter: () -> Unit,
    val onProviderToggle: (String) -> Unit,
    val onApplyFilter: () -> Unit,
    val onHistoryOpen: (SearchHistoryItem) -> Unit,
    val onHistoryRemove: (SearchHistoryItem) -> Unit,
    val onHistoryClear: () -> Unit,
    val onSuggestion: (String) -> Unit,
    val onOpen: (SearchResponse) -> Unit,
    /** Play the title straight from the row. */
    val onPlay: (SearchResponse) -> Unit,
    val onMore: (String) -> Unit,
)

private val Obsidian = MiraColors.Obsidian
private val Graphite = MiraColors.Graphite
private val Red = MiraColors.Red
private val Ivory = MiraColors.Ivory
private val Muted = MiraColors.Muted
private val Line = MiraColors.Line

/**
 * Screen 02 of the sheet. A search field, the type chips, then results. With an empty field it
 * shows real search history, never invented picks, and the count in a header is the real count.
 */
@Composable
fun MiraDiscover(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Box(modifier = Modifier.fillMaxSize().background(Obsidian)) {
        LazyVerticalGrid(
            columns = GridCells.Fixed(1),
            contentPadding = PaddingValues(
                start = MiraSpace.Screen,
                end = MiraSpace.Screen,
                top = 12.dp,
                bottom = MiraSpace.Bottom,
            ),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Column {
                    MiraText(stringResource(R.string.mira_discover_title), style = MiraType.Screen)
                    Spacer(Modifier.height(4.dp))
                    MiraText(
                        stringResource(R.string.mira_discover_subtitle),
                        style = MiraType.Body
                    )
                }
            }

            item(span = { GridItemSpan(maxLineSpan) }) {
                SearchField(state, actions)
            }

            if (state.types.isNotEmpty()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    TypeChips(state, actions)
                }
            }

            val showSuggestions = state.query.isNotBlank() && state.suggestions.isNotEmpty()
            val idle = state.query.isBlank() && !state.searched && state.sections.isEmpty()

            if (state.failedProviders.isNotEmpty()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    MiraText(
                        text = stringResource(
                            R.string.mira_discover_failed_sources,
                            state.failedProviders.size
                        ),
                        style = MiraType.Meta,
                        color = Muted,
                    )
                }
            }

            when {
                showSuggestions -> item(span = { GridItemSpan(maxLineSpan) }) {
                    Suggestions(state, actions)
                }

                idle -> item(span = { GridItemSpan(maxLineSpan) }) {
                    if (state.history.isEmpty()) IdleEmpty(actions) else History(state, actions)
                }

                state.loading && state.sections.isEmpty() -> item(span = { GridItemSpan(maxLineSpan) }) {
                    LoadingRow()
                }

                state.searched && state.sections.isEmpty() && !state.loading ->
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        NoResults(state, actions)
                    }

                else -> state.sections.forEach { section ->
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        SectionHead(section)
                    }
                    // Netflix browse grid: 3-column 2:3 posters with the
                    // source under the title. Search, chips, history,
                    // suggestions and the filter panel are untouched; only
                    // the RESULT presentation changed. Play stays on the
                    // details screen — no red circle on every card.
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        MivoDiscoverGrid(
                            items = section.items,
                            onOpen = { actions.onOpen(it) }
                        )
                    }
                    if (section.hasNext) {
                        item(span = { GridItemSpan(maxLineSpan) }) {
                            Box(
                                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                                contentAlignment = Alignment.CenterStart
                            ) {
                                MiraPillButton(
                                    text = stringResource(R.string.mira_discover_load_more),
                                    onClick = { actions.onMore(section.name) },
                                    filled = false
                                )
                            }
                        }
                    }
                }
            }
        }

        if (state.filterOpen) {
            FilterPanel(state, actions)
        }
    }
}

// ---------- search field ----------

@Composable
private fun SearchField(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    LaunchedEffect(Unit) { focus.requestFocus() }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(52.dp)
            .clip(MiraShape.Pill)
            .background(Graphite)
            .border(1.dp, Line, MiraShape.Pill)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            painter = painterResource(R.drawable.search_icon),
            contentDescription = null,
            tint = Muted,
            modifier = Modifier.size(20.dp)
        )
        Spacer(Modifier.width(10.dp))
        Box(modifier = Modifier.weight(1f)) {
            BasicTextField(
                value = state.query,
                onValueChange = actions.onQuery,
                singleLine = true,
                textStyle = MiraType.RowTitle,
                cursorBrush = SolidColor(Red),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(
                    onSearch = {
                        focusManager.clearFocus()
                        actions.onSubmit(state.query)
                    }
                ),
                modifier = Modifier.fillMaxWidth().focusRequester(focus),
            )
            if (state.query.isBlank()) {
                MiraText(
                    stringResource(R.string.mira_discover_hint),
                    style = MiraType.Body,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }
        if (state.query.isNotBlank()) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_close_24),
                contentDescription = stringResource(R.string.mira_discover_clear),
                tint = Muted,
                modifier = Modifier.size(18.dp).clickable { actions.onClear() }
            )
            Spacer(Modifier.width(12.dp))
        }
        Icon(
            painter = painterResource(R.drawable.ic_baseline_filter_list_24),
            contentDescription = stringResource(R.string.mira_discover_filter),
            tint = Muted,
            modifier = Modifier.size(20.dp).clickable { actions.onOpenFilter() }
        )
        Spacer(Modifier.width(12.dp))
        // The sheet ends the field with the mic.
        Icon(
            painter = painterResource(R.drawable.ic_mic),
            contentDescription = stringResource(R.string.mira_discover_voice),
            tint = Muted,
            modifier = Modifier.size(20.dp).clickable { actions.onVoice() }
        )
    }
}

// ---------- type chips ----------

@Composable
private fun TypeChips(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Chip(
            text = stringResource(R.string.mira_discover_chip_all),
            selected = state.selectedTypes.isEmpty(),
            onClick = { actions.onTypeToggle(null) }
        )
        state.types.forEach { type ->
            Chip(
                text = typeLabel(type),
                selected = state.selectedTypes.contains(type),
                onClick = { actions.onTypeToggle(type) }
            )
        }
    }
}

@Composable
private fun Chip(text: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(MiraShape.Pill)
            .background(if (selected) Ivory else Graphite)
            .border(1.dp, if (selected) Ivory else Line, MiraShape.Pill)
            .clickable { onClick() }
            .padding(horizontal = 16.dp, vertical = 9.dp)
    ) {
        MiraText(
            text = text,
            style = MiraType.Meta,
            color = if (selected) Obsidian else Muted
        )
    }
}

@Composable
private fun typeLabel(type: TvType): String = when (type) {
    TvType.Movie -> stringResource(R.string.mira_discover_chip_films)
    TvType.TvSeries -> stringResource(R.string.mira_discover_chip_series)
    TvType.Anime -> stringResource(R.string.mira_discover_chip_anime)
    else -> type.name
}

// ---------- idle: history, or a designed empty state ----------

@Composable
private fun History(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Column(modifier = Modifier.fillMaxWidth().padding(top = 6.dp)) {
        MiraSectionHeader(
            title = stringResource(R.string.mira_discover_recent),
            trailing = stringResource(R.string.mira_discover_clear),
            onTrailingClick = actions.onHistoryClear
        )
        Spacer(Modifier.height(6.dp))
        state.history.forEach { item ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(MiraShape.Card)
                    .clickable { actions.onHistoryOpen(item) }
                    .padding(horizontal = 4.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    painter = painterResource(R.drawable.search_icon),
                    contentDescription = null,
                    tint = Muted,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(Modifier.width(12.dp))
                MiraText(
                    text = item.searchText,
                    style = MiraType.RowTitle,
                    modifier = Modifier.weight(1f)
                )
                Icon(
                    painter = painterResource(R.drawable.ic_baseline_close_24),
                    contentDescription = stringResource(R.string.mira_discover_remove),
                    tint = Muted,
                    modifier = Modifier
                        .size(16.dp)
                        .clickable { actions.onHistoryRemove(item) }
                )
            }
        }
    }
}

@Composable
private fun IdleEmpty(actions: MiraDiscoverActions) {
    Column(modifier = Modifier.fillMaxWidth().padding(top = 24.dp)) {
        MiraText(
            stringResource(R.string.mira_discover_empty_title),
            style = MiraType.Section
        )
        Spacer(Modifier.height(8.dp))
        MiraText(
            stringResource(R.string.mira_discover_empty_body),
            style = MiraType.Body
        )
        Spacer(Modifier.height(20.dp))
        MiraPillButton(
            text = stringResource(R.string.mira_discover_empty_action),
            onClick = actions.onOpenFilter,
            filled = true
        )
    }
}

// ---------- results ----------

@Composable
private fun SectionHead(section: MiraSearchSection) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        MiraText(section.name, style = MiraType.Section, modifier = Modifier.weight(1f))
        MiraText(
            text = if (section.items.size == 1) {
                stringResource(R.string.mira_discover_one_title)
            } else {
                stringResource(R.string.mira_discover_titles_count, section.items.size)
            },
            style = MiraType.Meta
        )
    }
}

// Results are now MivoDiscoverGrid() in MivoNetflix.kt: a 3-column 2:3
// poster grid. The old single-column ResultRow and its red PlayCircle
// are gone — red is signal only, and Play lives on the details screen.
@Composable
private fun LoadingRow() {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CircularProgressIndicator(
            color = Red,
            strokeWidth = 2.dp,
            modifier = Modifier.size(20.dp)
        )
        Spacer(Modifier.width(12.dp))
        MiraText(stringResource(R.string.mira_discover_searching), style = MiraType.Body)
    }
}

@Composable
private fun NoResults(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Column(modifier = Modifier.fillMaxWidth().padding(top = 24.dp)) {
        MiraText(
            stringResource(R.string.mira_discover_no_results_title, state.query),
            style = MiraType.Section
        )
        Spacer(Modifier.height(8.dp))
        MiraText(stringResource(R.string.mira_discover_no_results_body), style = MiraType.Body)
        Spacer(Modifier.height(20.dp))
        MiraPillButton(
            text = stringResource(R.string.mira_discover_empty_action),
            onClick = actions.onOpenFilter,
            filled = true
        )
    }
}

// ---------- suggestions ----------

@Composable
private fun Suggestions(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Column(modifier = Modifier.fillMaxWidth().padding(top = 6.dp)) {
        state.suggestions.forEach { suggestion ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(MiraShape.Card)
                    .clickable { actions.onSuggestion(suggestion) }
                    .padding(horizontal = 4.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    painter = painterResource(R.drawable.search_icon),
                    contentDescription = null,
                    tint = Muted,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(Modifier.width(12.dp))
                MiraText(suggestion, style = MiraType.RowTitle)
            }
        }
    }
}

// ---------- source and type filter ----------

@Composable
private fun FilterPanel(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Obsidian)
            .pointerInput(Unit) { detectTapGestures { } }
    ) {
        Column(modifier = Modifier.fillMaxSize().padding(MiraSpace.Screen)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                MiraText(
                    stringResource(R.string.mira_discover_filter),
                    style = MiraType.Section,
                    modifier = Modifier.weight(1f)
                )
                Icon(
                    painter = painterResource(R.drawable.ic_baseline_close_24),
                    contentDescription = stringResource(R.string.mira_discover_close),
                    tint = Muted,
                    modifier = Modifier.size(20.dp).clickable { actions.onCloseFilter() }
                )
            }
            Spacer(Modifier.height(16.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                state.types.forEach { type ->
                    Chip(
                        text = typeLabel(type),
                        selected = state.selectedTypes.contains(type),
                        onClick = { actions.onTypeToggle(type) }
                    )
                }
            }
            Spacer(Modifier.height(14.dp))
            LazyVerticalGrid(
                columns = GridCells.Fixed(1),
                modifier = Modifier.weight(1f).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                gridItems(items = state.providers) { provider ->
                    ProviderRow(
                        name = provider,
                        selected = state.selectedProviders.contains(provider),
                        onClick = { actions.onProviderToggle(provider) }
                    )
                }
            }
            Spacer(Modifier.height(16.dp))
            MiraPillButton(
                text = stringResource(R.string.mira_discover_apply),
                onClick = actions.onApplyFilter,
                filled = true
            )
        }
    }
}

@Composable
private fun ProviderRow(name: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(MiraShape.Card)
            .clickable { onClick() }
            .padding(vertical = 12.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(20.dp)
                .clip(CircleShape)
                .background(if (selected) Ivory else Obsidian)
                .border(1.dp, if (selected) Ivory else Line, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (selected) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(Obsidian)
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        MiraText(name, style = MiraType.RowTitle)
    }
}
