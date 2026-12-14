/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 *
 * Discover, rebuilt to the desktop masterpiece (mivo-desktop/src/styles.css
 * .ph/.big/.chip/.grid/.es): gem + big title, 58dp graphite search field
 * with a red focus ring, pill type chips, poster-grid results. Arabic RTL;
 * the engine behind search is untouched, but no source/provider name is
 * ever shown — result groups carry only their real title count.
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.ui.search.SearchHistoryItem
import com.mira.app.R

/** One result group for the current query. Its name is an engine key for
 *  load-more only — it is never rendered on the surface. */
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
    /** Sources that did not answer the last search (count only, never named). */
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

/**
 * Discover: page head, big search field, type chips, then real history,
 * suggestions, or poster-grid results. Nothing invented; counts are real.
 */
@Composable
fun MiraDiscover(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Box(modifier = Modifier.fillMaxSize().background(MivoDesk.Bg)) {
        LazyVerticalGrid(
            columns = GridCells.Fixed(1),
            contentPadding = PaddingValues(
                start = MivoDesk.Margin,
                end = MivoDesk.Margin,
                top = 18.dp,
                bottom = 110.dp,
            ),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                PageHead()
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
                    Row(
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(MivoDesk.Card)
                            .border(1.dp, MivoDesk.Line, CircleShape)
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(MivoDesk.Red)
                        )
                        MiraText(
                            text = stringResource(
                                R.string.mira_discover_failed_sources,
                                state.failedProviders.size
                            ),
                            style = MiraTypeTokens.Caption,
                            color = MivoDesk.Muted,
                            fontSize = 12.sp,
                            maxLines = 1,
                        )
                    }
                }
            }

            when {
                showSuggestions -> item(span = { GridItemSpan(maxLineSpan) }) {
                    Suggestions(state, actions)
                }

                idle -> item(span = { GridItemSpan(maxLineSpan) }) {
                    if (state.history.isEmpty()) IdleEmpty(actions) else History(state, actions)
                }

                state.loading && state.sections.isEmpty() ->
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        LoadingGrid()
                    }

                state.searched && state.sections.isEmpty() && !state.loading ->
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        NoResults(state, actions)
                    }

                else -> state.sections.forEach { section ->
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        SectionHead(section)
                    }
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        MivoDiscoverGrid(
                            items = section.items,
                            onOpen = { actions.onOpen(it) }
                        )
                    }
                    if (section.hasNext) {
                        item(span = { GridItemSpan(maxLineSpan) }) {
                            Box(
                                modifier = Modifier.fillMaxWidth(),
                                contentAlignment = Alignment.Center
                            ) {
                                Box(
                                    modifier = Modifier
                                        .height(42.dp)
                                        .clip(MivoDesk.ButtonShape)
                                        .background(MivoDesk.Card)
                                        .border(1.dp, MivoDesk.Line, MivoDesk.ButtonShape)
                                        .clickable { actions.onMore(section.name) }
                                        .padding(horizontal = 20.dp),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    MiraText(
                                        text = stringResource(R.string.mira_discover_load_more),
                                        style = MiraTypeTokens.List,
                                        color = MivoDesk.Ivory,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 14.sp,
                                        maxLines = 1,
                                    )
                                }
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

/** Desktop .ph: gem lockup, 28sp title, muted subtitle, red signal bar. */
@Composable
private fun PageHead() {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(
            painter = painterResource(R.drawable.ic_mira_mark_24),
            contentDescription = null,
            tint = Color.Unspecified,
            modifier = Modifier.width(72.dp).height(32.dp),
        )
        Spacer(Modifier.height(6.dp))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier
                    .width(3.dp)
                    .height(24.dp)
                    .clip(RoundedCornerShape(3.dp))
                    .background(MivoDesk.Red)
            )
            MiraText(
                text = stringResource(R.string.mira_discover_title),
                style = MiraTypeTokens.Heading,
                color = MivoDesk.Ivory,
                fontSize = 28.sp,
                maxLines = 1,
            )
        }
        MiraText(
            text = stringResource(R.string.mira_discover_subtitle),
            style = MiraTypeTokens.Body,
            color = MivoDesk.Muted,
            fontSize = 14.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

// ---------- search field (desktop .big) ----------

@Composable
private fun SearchField(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    var focused by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(58.dp)
            .clip(RoundedCornerShape(15.dp))
            .background(MivoDesk.Card)
            .border(
                1.dp,
                if (focused) MivoDesk.Red.copy(alpha = 0.55f) else MivoDesk.Line,
                RoundedCornerShape(15.dp)
            )
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            painter = painterResource(R.drawable.search_icon),
            contentDescription = null,
            tint = if (focused) MivoDesk.Red else MivoDesk.Muted,
            modifier = Modifier.size(21.dp)
        )
        Spacer(Modifier.width(12.dp))
        Box(modifier = Modifier.weight(1f)) {
            BasicTextField(
                value = state.query,
                onValueChange = actions.onQuery,
                singleLine = true,
                textStyle = MiraType.RowTitle.copy(fontSize = 16.sp),
                cursorBrush = SolidColor(MivoDesk.Red),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(
                    onSearch = {
                        focusManager.clearFocus()
                        actions.onSubmit(state.query)
                    }
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(focus)
                    .onFocusChanged { focused = it.isFocused },
            )
            if (state.query.isBlank()) {
                MiraText(
                    text = stringResource(R.string.mira_discover_hint),
                    style = MiraTypeTokens.Body,
                    color = Color(0xFF6F6F76),
                    fontSize = 15.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }
        if (state.query.isNotBlank()) {
            FieldAction(
                icon = R.drawable.ic_baseline_close_24,
                description = stringResource(R.string.mira_discover_clear),
                onClick = actions.onClear,
            )
            Spacer(Modifier.width(8.dp))
        }
        FieldAction(
            icon = R.drawable.ic_baseline_filter_list_24,
            description = stringResource(R.string.mira_discover_filter),
            onClick = actions.onOpenFilter,
        )
        Spacer(Modifier.width(8.dp))
        FieldAction(
            icon = R.drawable.ic_mic,
            description = stringResource(R.string.mira_discover_voice),
            onClick = actions.onVoice,
        )
    }
}

@Composable
private fun FieldAction(icon: Int, description: String, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(34.dp)
            .clip(CircleShape)
            .background(MivoDesk.Elev)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            painter = painterResource(icon),
            contentDescription = description,
            tint = MivoDesk.Ivory,
            modifier = Modifier.size(17.dp)
        )
    }
}

// ---------- type chips (desktop .chip) ----------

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
            .height(34.dp)
            .clip(CircleShape)
            .background(if (selected) MivoDesk.Red.copy(alpha = 0.15f) else MivoDesk.Card)
            .border(
                1.dp,
                if (selected) MivoDesk.Red.copy(alpha = 0.5f) else MivoDesk.Line,
                CircleShape
            )
            .clickable { onClick() }
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        MiraText(
            text = text,
            style = MiraTypeTokens.Caption,
            color = if (selected) MivoDesk.Ivory else MivoDesk.Muted,
            fontWeight = FontWeight.SemiBold,
            fontSize = 13.sp,
            maxLines = 1,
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

// ---------- idle: history panel, or a designed empty state ----------

@Composable
private fun History(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier
                    .width(3.dp)
                    .height(18.dp)
                    .clip(RoundedCornerShape(3.dp))
                    .background(MivoDesk.Red)
            )
            MiraText(
                text = stringResource(R.string.mira_discover_recent),
                style = MiraTypeTokens.Section,
                color = MivoDesk.Ivory,
                fontSize = 18.sp,
                maxLines = 1,
                modifier = Modifier.weight(1f),
            )
            Box(
                modifier = Modifier
                    .clip(CircleShape)
                    .background(MivoDesk.Card)
                    .border(1.dp, MivoDesk.Line, CircleShape)
                    .clickable(onClick = actions.onHistoryClear)
                    .padding(horizontal = 12.dp, vertical = 6.dp)
            ) {
                MiraText(
                    text = stringResource(R.string.mira_discover_clear),
                    style = MiraTypeTokens.Caption,
                    color = MivoDesk.Muted,
                    fontSize = 12.sp,
                    maxLines = 1,
                )
            }
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(MivoDesk.Bg2)
                .border(1.dp, MivoDesk.Line, RoundedCornerShape(16.dp))
                .padding(vertical = 6.dp)
        ) {
            state.history.forEachIndexed { index, item ->
                if (index > 0) RowDivider()
                SearchRow(
                    text = item.searchText,
                    onClick = { actions.onHistoryOpen(item) },
                    trailing = {
                        Icon(
                            painter = painterResource(R.drawable.ic_baseline_close_24),
                            contentDescription = stringResource(R.string.mira_discover_remove),
                            tint = MivoDesk.Muted,
                            modifier = Modifier
                                .size(16.dp)
                                .clickable { actions.onHistoryRemove(item) }
                        )
                    }
                )
            }
        }
    }
}

@Composable
private fun RowDivider() {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .height(1.dp)
            .background(MivoDesk.Line)
    )
}

@Composable
private fun SearchRow(
    text: String,
    onClick: () -> Unit,
    trailing: @Composable (() -> Unit)? = null,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            modifier = Modifier
                .size(32.dp)
                .clip(RoundedCornerShape(9.dp))
                .background(MivoDesk.Card),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.search_icon),
                contentDescription = null,
                tint = MivoDesk.Muted,
                modifier = Modifier.size(15.dp)
            )
        }
        MiraText(
            text = text,
            style = MiraTypeTokens.List,
            color = MivoDesk.Ivory,
            fontWeight = FontWeight.SemiBold,
            fontSize = 15.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        trailing?.invoke()
    }
}

@Composable
private fun IdleEmpty(actions: MiraDiscoverActions) {
    MivoEmptyState(
        title = stringResource(R.string.mira_discover_empty_title),
        body = stringResource(R.string.mira_discover_empty_body),
        actionLabel = stringResource(R.string.mira_discover_empty_action),
        onAction = actions.onOpenFilter,
    )
}

// ---------- results ----------

/** Result-group head: red bar + real count. The group key (a provider
 *  name) stays in the engine and is never displayed. */
@Composable
private fun SectionHead(section: MiraSearchSection) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier
                .width(3.dp)
                .height(18.dp)
                .clip(RoundedCornerShape(3.dp))
                .background(MivoDesk.Red)
        )
        MiraText(
            text = if (section.items.size == 1) {
                stringResource(R.string.mira_discover_one_title)
            } else {
                stringResource(R.string.mira_discover_titles_count, section.items.size)
            },
            style = MiraTypeTokens.Section,
            color = MivoDesk.Ivory,
            fontSize = 18.sp,
            maxLines = 1,
            modifier = Modifier.weight(1f),
        )
    }
}

/** Loading is poster-shaped skeletons (desktop .sk), never a stock spinner. */
@Composable
private fun LoadingGrid() {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        MiraText(
            text = stringResource(R.string.mira_discover_searching),
            style = MiraTypeTokens.Body,
            color = MivoDesk.Muted,
            fontSize = 14.sp,
        )
        repeat(2) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                repeat(3) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(9.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(2f / 3f)
                                .clip(MivoDesk.PosterShape)
                                .background(MivoDesk.Card)
                                .border(1.dp, MivoDesk.Line, MivoDesk.PosterShape)
                        )
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(0.72f)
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

@Composable
private fun NoResults(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    MivoEmptyState(
        title = stringResource(R.string.mira_discover_no_results_title, state.query),
        body = stringResource(R.string.mira_discover_no_results_body),
        actionLabel = stringResource(R.string.mira_discover_empty_action),
        onAction = actions.onOpenFilter,
    )
}

// ---------- suggestions (desktop .sugg) ----------

@Composable
private fun Suggestions(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MivoDesk.Elev)
            .border(1.dp, MivoDesk.Line, RoundedCornerShape(16.dp))
            .padding(vertical = 6.dp)
    ) {
        state.suggestions.forEachIndexed { index, suggestion ->
            if (index > 0) RowDivider()
            SearchRow(
                text = suggestion,
                onClick = { actions.onSuggestion(suggestion) },
            )
        }
    }
}

// ---------- type filter sheet ----------

@Composable
private fun FilterPanel(state: MiraDiscoverState, actions: MiraDiscoverActions) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MivoDesk.Bg)
            .pointerInput(Unit) { detectTapGestures { } }
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = MivoDesk.Margin, vertical = 18.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    modifier = Modifier
                        .width(3.dp)
                        .height(20.dp)
                        .clip(RoundedCornerShape(3.dp))
                        .background(MivoDesk.Red)
                )
                MiraText(
                    text = stringResource(R.string.mira_discover_filter),
                    style = MiraTypeTokens.Section,
                    color = MivoDesk.Ivory,
                    fontSize = 20.sp,
                    maxLines = 1,
                    modifier = Modifier.weight(1f),
                )
                FieldAction(
                    icon = R.drawable.ic_baseline_close_24,
                    description = stringResource(R.string.mira_discover_close),
                    onClick = actions.onCloseFilter,
                )
            }
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(MivoDesk.Bg2)
                    .border(1.dp, MivoDesk.Line, RoundedCornerShape(16.dp))
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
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
                MivoPlayButton(
                    text = stringResource(R.string.mira_discover_apply),
                    onClick = actions.onApplyFilter,
                )
            }
        }
    }
}
