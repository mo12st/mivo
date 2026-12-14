/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mivo2

import android.content.Context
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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.ui.APIRepository
import com.mira.app.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger

/** One provider cannot hold the whole search hostage (same window as the old search). */
private const val SEARCH_PROVIDER_TIMEOUT_MS = 12_000L

data class Mivo2SearchProgress(
    val results: List<SearchResponse> = emptyList(),
    val answered: Int = 0,
    val total: Int = 0,
    val searching: Boolean = false,
    val searched: Boolean = false,
)

/**
 * Real cross-provider search, mirroring SearchViewModel's contract: every allowed
 * provider is asked in parallel with a fixed timeout, results stream in as they
 * land, duplicates of the same work collapse to the best copy (poster, then real
 * score), and ordering is title relevance first. [types] scopes both the providers
 * asked and the works kept. Progress is reported honestly (answered/total) and no
 * provider name ever reaches the UI.
 */
suspend fun mivo2Search(
    context: Context,
    rawQuery: String,
    types: Set<TvType>,
    onProgress: (Mivo2SearchProgress) -> Unit,
) {
    val query = rawQuery.trim().replace(Regex("\\s+"), " ")
    if (query.length < 2) {
        onProgress(Mivo2SearchProgress())
        return
    }
    val providers = withContext(Dispatchers.IO) {
        mivo2Providers(context, homePageRequired = false).filter { api ->
            types.isEmpty() || api.supportedTypes.any { it in types }
        }
    }
    if (providers.isEmpty()) {
        onProgress(Mivo2SearchProgress(searched = true))
        return
    }
    onProgress(
        Mivo2SearchProgress(total = providers.size, searching = true, searched = true)
    )
    val collected = Collections.synchronizedList(mutableListOf<SearchResponse>())
    val answered = AtomicInteger(0)
    val needle = query.lowercase()

    fun snapshot(): List<SearchResponse> {
        val best = LinkedHashMap<String, SearchResponse>()
        synchronized(collected) {
            for (item in collected) {
                val key = mivo2WorkKey(item)
                val existing = best[key]
                if (existing == null || mivo2CopyScore(item) > mivo2CopyScore(existing)) {
                    best[key] = item
                }
            }
        }
        return best.values.sortedWith(
            compareBy<SearchResponse> { item ->
                val title = item.name.trim().lowercase()
                when {
                    title == needle -> 0
                    title.startsWith(needle) -> 1
                    title.contains(needle) -> 2
                    else -> 3
                }
            }.thenByDescending { it.score?.toFloat() ?: 0f }
        )
    }

    withContext(Dispatchers.IO) {
        coroutineScope {
            providers.map { api ->
                async {
                    val result = try {
                        withTimeoutOrNull(SEARCH_PROVIDER_TIMEOUT_MS) {
                            APIRepository(api).search(query, 1)
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (t: Throwable) {
                        null
                    }
                    val items = (result as? Resource.Success)?.value?.items.orEmpty()
                    val visible = items.filter { item ->
                        mivo2Visible(context, item) &&
                            (types.isEmpty() || item.type in types)
                    }
                    if (visible.isNotEmpty()) collected.addAll(visible)
                    val done = answered.incrementAndGet()
                    withContext(Dispatchers.Main) {
                        onProgress(
                            Mivo2SearchProgress(
                                results = snapshot(),
                                answered = done,
                                total = providers.size,
                                searching = done < providers.size,
                                searched = true,
                            )
                        )
                    }
                }
            }.awaitAll()
        }
    }
}

/** Which copy of the same work to keep: artwork first, then a real score. */
private fun mivo2CopyScore(item: SearchResponse): Float =
    (if (item.posterUrl.isNullOrBlank()) 0f else 100f) + (item.score?.toFloat() ?: 0f)

/**
 * Debounced search state for a screen. Typing re-asks; the previous run is
 * cancelled by the effect restarting, exactly like the old search screen.
 */
@Composable
fun rememberMivo2Search(types: Set<TvType>): Triple<String, (String) -> Unit, Mivo2SearchProgress> {
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var progress by remember { mutableStateOf(Mivo2SearchProgress()) }
    LaunchedEffect(query, types) {
        if (query.trim().length < 2) {
            progress = Mivo2SearchProgress()
            return@LaunchedEffect
        }
        delay(600)
        mivo2Search(context, query, types) { progress = it }
    }
    val setQuery: (String) -> Unit = { query = it }
    return Triple(query, setQuery, progress)
}

/** Desktop .big search field: graphite, red focus ring, clear button. */
@Composable
fun Mivo2SearchField(
    query: String,
    onQuery: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
) {
    val keyboard = LocalSoftwareKeyboardController.current
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(Mivo2Shapes.Field)
            .background(Mivo2Colors.Graphite)
            .border(1.dp, Mivo2Colors.Line, Mivo2Shapes.Field)
            .padding(horizontal = 18.dp, vertical = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            painter = painterResource(R.drawable.search_icon),
            contentDescription = null,
            tint = Mivo2Colors.Muted,
            modifier = Modifier.size(22.dp),
        )
        Spacer(Modifier.size(12.dp))
        Box(modifier = Modifier.weight(1f)) {
            if (query.isEmpty()) {
                Text(
                    text = placeholder,
                    style = MaterialTheme.typography.bodyLarge,
                    color = Mivo2Colors.Faint,
                    maxLines = 1,
                )
            }
            BasicTextField(
                value = query,
                onValueChange = onQuery,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = Mivo2Colors.Ivory),
                cursorBrush = SolidColor(Mivo2Colors.Red),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (query.isNotEmpty()) {
            Box(
                modifier = Modifier
                    .size(30.dp)
                    .clip(RoundedCornerShape(9.dp))
                    .background(Mivo2Colors.Elevated)
                    .clickable { onQuery("") },
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_baseline_close_24),
                    contentDescription = "مسح",
                    tint = Mivo2Colors.Muted,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

@Composable
fun Mivo2SearchStatus(progress: Mivo2SearchProgress, shownCount: Int) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (progress.searching) {
            CircularProgressIndicator(
                color = Mivo2Colors.Red,
                strokeWidth = 2.dp,
                modifier = Modifier.size(16.dp),
            )
            Spacer(Modifier.size(10.dp))
            Text(
                text = "بندوّر… ردّ ${progress.answered} من ${progress.total}",
                style = MaterialTheme.typography.bodyMedium,
                color = Mivo2Colors.Muted,
            )
        } else if (progress.searched) {
            Text(
                text = if (shownCount > 0) "$shownCount نتيجة" else "مفيش نتائج",
                style = MaterialTheme.typography.bodyMedium,
                color = Mivo2Colors.Muted,
            )
        }
    }
}

@Composable
fun Mivo2ResultsGrid(
    results: List<SearchResponse>,
    onItem: (SearchResponse) -> Unit,
    modifier: Modifier = Modifier,
) {
    LazyVerticalGrid(
        columns = GridCells.Adaptive(minSize = 124.dp),
        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
        modifier = modifier.fillMaxSize(),
    ) {
        items(results, key = { it.apiName + "|" + it.url }) { item ->
            Mivo2Card(item = item, onClick = onItem, width = null)
        }
    }
}

private enum class Mivo2DiscoverFilter(val label: String, val types: Set<TvType>) {
    All("الكل", emptySet()),
    Movies("أفلام", setOf(TvType.Movie, TvType.AnimeMovie, TvType.Documentary)),
    Tv("مسلسلات", setOf(TvType.TvSeries, TvType.Cartoon, TvType.AsianDrama)),
    Anime("أنمي", setOf(TvType.Anime, TvType.OVA, TvType.AnimeMovie)),
}

/**
 * Discover: one real search across every allowed provider, with type chips that
 * filter the streamed results instantly. Before typing it explains itself; it
 * never fills the screen with invented trending titles.
 */
@Composable
fun Mivo2DiscoverScreen(onItem: (SearchResponse) -> Unit) {
    val (query, setQuery, progress) = rememberMivo2Search(types = emptySet())
    var filter by remember { mutableStateOf(Mivo2DiscoverFilter.All) }
    val shown = remember(progress.results, filter) {
        if (filter.types.isEmpty()) progress.results
        else progress.results.filter { it.type in filter.types }
    }
    Column(modifier = Modifier.fillMaxSize()) {
        Column(modifier = Modifier.padding(horizontal = 20.dp)) {
            Spacer(Modifier.height(8.dp))
            Text(
                text = "اكتشف",
                style = MaterialTheme.typography.headlineMedium,
                color = Mivo2Colors.Ivory,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "دوّر في كل المحتوى المتاح مرة واحدة",
                style = MaterialTheme.typography.bodyMedium,
                color = Mivo2Colors.Muted,
            )
            Spacer(Modifier.height(18.dp))
            Mivo2SearchField(
                query = query,
                onQuery = setQuery,
                placeholder = "اسم فيلم، مسلسل، أو أنمي…",
            )
            Spacer(Modifier.height(14.dp))
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Mivo2DiscoverFilter.entries.forEach { entry ->
                    Mivo2Chip(
                        text = entry.label,
                        selected = filter == entry,
                        onClick = { filter = entry },
                    )
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        when {
            query.trim().length < 2 -> Mivo2StateBox(
                title = "إيه اللي نفسك تتفرج عليه؟",
                body = "اكتب اسم العمل وهنسأل كل المصادر المتاحة في نفس الوقت، " +
                    "والنتائج هتظهر أول ما توصل.",
            )
            progress.searched && !progress.searching && shown.isEmpty() -> {
                Mivo2SearchStatus(progress, shown.size)
                Mivo2StateBox(
                    title = "ملقيناش «${query.trim()}»",
                    body = if (filter == Mivo2DiscoverFilter.All) {
                        "جرّب اسم تاني، أو اكتبه بالإنجليزي لو العمل أجنبي."
                    } else {
                        "مفيش نتائج في «${filter.label}» بالاسم ده. جرّب «الكل»."
                    },
                )
            }
            else -> {
                Mivo2SearchStatus(progress, shown.size)
                Mivo2ResultsGrid(results = shown, onItem = onItem)
            }
        }
    }
}

/**
 * Movies / TV / Anime: the home rails filtered to the tab's real types, plus a
 * search scoped to providers that actually carry that type. If the filtered
 * rails are empty, the screen says so and points at the search instead of
 * padding itself with off-type titles.
 */
@Composable
fun Mivo2CategoryScreen(
    tab: Mivo2Tab,
    homeState: Mivo2HomeState,
    onItem: (SearchResponse) -> Unit,
    onRetryHome: () -> Unit,
) {
    val types = remember(tab) { mivo2TypesFor(tab) }
    val (query, setQuery, progress) = rememberMivo2Search(types = types)
    val rails = remember(homeState, types) {
        val data = (homeState as? Mivo2HomeState.Ready)?.data ?: return@remember emptyList()
        data.rails.mapNotNull { rail ->
            val items = rail.items.filter { it.type in types }
            if (items.isEmpty()) null else rail.copy(items = items)
        }
    }
    Column(modifier = Modifier.fillMaxSize()) {
        Column(modifier = Modifier.padding(horizontal = 20.dp)) {
            Spacer(Modifier.height(8.dp))
            Text(
                text = tab.label,
                style = MaterialTheme.typography.headlineMedium,
                color = Mivo2Colors.Ivory,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = when (tab) {
                    Mivo2Tab.Movies -> "أفلام من كل المصادر المتاحة"
                    Mivo2Tab.Tv -> "مسلسلات ودراما من كل المصادر المتاحة"
                    else -> "أنمي من كل المصادر المتاحة"
                },
                style = MaterialTheme.typography.bodyMedium,
                color = Mivo2Colors.Muted,
            )
            Spacer(Modifier.height(18.dp))
            Mivo2SearchField(
                query = query,
                onQuery = setQuery,
                placeholder = "دوّر في ${tab.label}…",
            )
        }
        Spacer(Modifier.height(10.dp))
        when {
            query.trim().length >= 2 -> {
                if (progress.searched && !progress.searching && progress.results.isEmpty()) {
                    Mivo2SearchStatus(progress, 0)
                    Mivo2StateBox(
                        title = "ملقيناش «${query.trim()}» في ${tab.label}",
                        body = "جرّب اسم تاني، أو دوّر من اكتشف في كل الأنواع.",
                    )
                } else {
                    Mivo2SearchStatus(progress, progress.results.size)
                    Mivo2ResultsGrid(results = progress.results, onItem = onItem)
                }
            }
            homeState is Mivo2HomeState.Loading -> LazyColumn(modifier = Modifier.fillMaxSize()) {
                item { Mivo2SkeletonRails() }
            }
            rails.isEmpty() -> Mivo2StateBox(
                title = "لسه مفيش ${tab.label} هنا",
                body = "المحتوى اللي وصل لحد دلوقتي مفيهوش ${tab.label}. " +
                    "دوّر بالاسم فوق، أو حدّث الرئيسية.",
                actionLabel = "حدّث",
                onAction = onRetryHome,
            )
            else -> LazyColumn(modifier = Modifier.fillMaxSize()) {
                items(rails, key = { it.title }) { rail ->
                    Spacer(Modifier.height(22.dp))
                    Mivo2Rail(rail = rail, onItem = onItem)
                }
                item { Spacer(Modifier.height(36.dp)) }
            }
        }
    }
}
