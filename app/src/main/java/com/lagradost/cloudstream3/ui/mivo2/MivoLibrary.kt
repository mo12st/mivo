/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 *
 * New Android library surface (mivo2), desktop-like and Arabic-first RTL:
 * مكتبتي as shelves — Continue Watching, My List, Watched, Favorites,
 * Not Interested and Favorite Characters — with a chip per list, a grid
 * inside a list, search, long-press/badge removal and a real Taste DNA /
 * Cinema Wrapped card. Everything reads the stores the rest of the app
 * writes (DataStoreHelper bookmarks/favorites/resume + MiraLibraryLists);
 * a source/provider name is never drawn.
 */
package com.lagradost.cloudstream3.ui.mivo2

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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.SearchQuality
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.Score
import com.lagradost.cloudstream3.ui.WatchType
import com.lagradost.cloudstream3.ui.home.HomeViewModel
import com.lagradost.cloudstream3.ui.mira.MiraFavoriteCharacter
import com.lagradost.cloudstream3.ui.mira.MiraLibraryLists
import com.lagradost.cloudstream3.ui.mira.MiraTasteKind
import com.lagradost.cloudstream3.ui.mira.MiraTasteStats
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.mira.app.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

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

private enum class LibTab(val label: String) {
    All("الكل"),
    Continue("أكمل المشاهدة"),
    MyList("قائمتي"),
    Watched("شاهدتها"),
    Favorites("المفضلة"),
    NotInterested("مش مهتم"),
    Characters("شخصياتي المفضلة"),
}

/** One title card in a shelf/grid. [response] is what the host opens;
 *  [remove] deletes it from the list it was shown in. */
private data class LibEntry(
    val key: String,
    val title: String,
    val poster: String?,
    val meta: String?,
    val progress: Float? = null,
    val response: SearchResponse?,
    val remove: () -> Unit,
)

private data class LibData(
    val continueWatching: List<LibEntry> = emptyList(),
    val myList: List<LibEntry> = emptyList(),
    val watched: List<LibEntry> = emptyList(),
    val favorites: List<LibEntry> = emptyList(),
    val notInterested: List<LibEntry> = emptyList(),
    val characters: List<MiraFavoriteCharacter> = emptyList(),
    val taste: MiraTasteStats = MiraTasteStats(),
) {
    fun entries(tab: LibTab): List<LibEntry> = when (tab) {
        LibTab.Continue -> continueWatching
        LibTab.MyList -> myList
        LibTab.Watched -> watched
        LibTab.Favorites -> favorites
        LibTab.NotInterested -> notInterested
        else -> emptyList()
    }

    val totalTitles: Int
        get() = continueWatching.size + myList.size + watched.size +
            favorites.size + notInterested.size
}

@Composable
fun MivoLibraryScreen(onOpen: (SearchResponse) -> Unit) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        LibraryBody(onOpen = onOpen)
    }
}

@Composable
private fun LibraryBody(onOpen: (SearchResponse) -> Unit) {
    var tab by remember { mutableStateOf(LibTab.All) }
    var query by remember { mutableStateOf("") }
    var data by remember { mutableStateOf<LibData?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var pendingRemove by remember { mutableStateOf<LibEntry?>(null) }
    var pendingCharacter by remember { mutableStateOf<MiraFavoriteCharacter?>(null) }
    val listRevision by MiraLibraryLists.revision.collectAsState()

    LaunchedEffect(reload, listRevision) {
        data = withContext(Dispatchers.IO) { loadLibrary() }
    }

    val current = data
    val needle = query.trim()
    fun filtered(entries: List<LibEntry>): List<LibEntry> =
        if (needle.isEmpty()) entries
        else entries.filter { it.title.contains(needle, ignoreCase = true) }
    val filteredCharacters = current?.characters.orEmpty().filter {
        needle.isEmpty() || it.name.contains(needle, ignoreCase = true) ||
            (it.fromTitle?.contains(needle, ignoreCase = true) == true)
    }

    pendingRemove?.let { entry ->
        ConfirmRemove(
            title = entry.title,
            onDismiss = { pendingRemove = null },
            onConfirm = {
                entry.remove()
                pendingRemove = null
                reload++
            },
        )
    }
    pendingCharacter?.let { character ->
        ConfirmRemove(
            title = character.name,
            onDismiss = { pendingCharacter = null },
            onConfirm = {
                MiraLibraryLists.removeFavoriteCharacter(character.name)
                pendingCharacter = null
                reload++
            },
        )
    }

    Column(Modifier.fillMaxSize().background(Obsidian)) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(start = Pad, end = Pad, top = 22.dp, bottom = 6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = "مكتبتي",
                color = Ivory,
                fontSize = 30.sp,
                fontWeight = FontWeight.ExtraBold,
            )
            Text(
                text = when {
                    current == null -> "بنحمّل قوائمك…"
                    current.totalTitles == 0 && current.characters.isEmpty() ->
                        "لسه مفيش حاجة محفوظة"
                    else -> "${current.totalTitles} عنوان محفوظ" +
                        if (current.characters.isNotEmpty()) {
                            " · ${current.characters.size} شخصية مفضلة"
                        } else {
                            ""
                        }
                },
                color = Muted,
                fontSize = 13.sp,
            )
            Spacer(Modifier.height(8.dp))
            SearchField(query = query, onQuery = { query = it })
            Spacer(Modifier.height(6.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(LibTab.entries, key = { it.name }) { option ->
                    val count = when (option) {
                        LibTab.All -> null
                        LibTab.Characters -> current?.characters?.size
                        else -> current?.entries(option)?.size
                    }
                    Chip(
                        label = if (count != null && count > 0) {
                            "${option.label} · $count"
                        } else {
                            option.label
                        },
                        active = tab == option,
                    ) { tab = option }
                }
            }
        }

        when {
            current == null -> Box(
                Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator(color = AccentRed)
            }

            tab == LibTab.All -> LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 48.dp),
            ) {
                val shelves = listOf(
                    LibTab.Continue, LibTab.MyList, LibTab.Watched,
                    LibTab.Favorites, LibTab.NotInterested,
                )
                var anyShelf = false
                shelves.forEach { shelf ->
                    val entries = filtered(current.entries(shelf))
                    if (entries.isNotEmpty()) {
                        anyShelf = true
                        item(key = "head:${shelf.name}") {
                            SectionHeader(shelf.label, entries.size)
                        }
                        item(key = "shelf:${shelf.name}") {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = Pad),
                                horizontalArrangement = Arrangement.spacedBy(14.dp),
                            ) {
                                items(entries, key = { it.key }) { entry ->
                                    TitleCard(
                                        entry = entry,
                                        showRemove = false,
                                        modifier = Modifier.width(128.dp),
                                        onOpen = { entry.response?.let(onOpen) },
                                        onRemove = { pendingRemove = entry },
                                    )
                                }
                            }
                        }
                    }
                }
                if (filteredCharacters.isNotEmpty()) {
                    anyShelf = true
                    item(key = "head:characters") {
                        SectionHeader(LibTab.Characters.label, filteredCharacters.size)
                    }
                    item(key = "shelf:characters") {
                        CharactersRail(
                            characters = filteredCharacters,
                            onOpen = { character ->
                                characterResponse(character)?.let(onOpen)
                            },
                            onRemove = { pendingCharacter = it },
                        )
                    }
                }
                if (!anyShelf) {
                    item {
                        EmptyState(
                            title = if (needle.isEmpty()) {
                                "مكتبتك فاضية لسه"
                            } else {
                                "مفيش نتائج لـ«$needle»"
                            },
                            body = if (needle.isEmpty()) {
                                "ضيف أي فيلم أو مسلسل لقائمتك، أو علّم عليه إنه اتشاف، " +
                                    "وهتلاقيه هنا على طول."
                            } else {
                                "جرّب اسم تاني أو امسح البحث."
                            },
                        )
                    }
                }
                if (needle.isEmpty() && !current.taste.isEmpty) {
                    item(key = "taste") { TasteCard(current.taste) }
                }
            }

            tab == LibTab.Characters -> LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 48.dp),
            ) {
                item { SectionHeader(LibTab.Characters.label, filteredCharacters.size) }
                if (filteredCharacters.isEmpty()) {
                    item {
                        EmptyState(
                            title = "مفيش شخصيات مفضلة لسه",
                            body = "دوس على القلب عند أي حد من طاقم العمل في صفحة " +
                                "العنوان عشان يفضل هنا.",
                        )
                    }
                } else {
                    item {
                        CharactersRail(
                            characters = filteredCharacters,
                            onOpen = { character ->
                                characterResponse(character)?.let(onOpen)
                            },
                            onRemove = { pendingCharacter = it },
                        )
                    }
                }
            }

            else -> {
                val entries = filtered(current.entries(tab))
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(bottom = 48.dp),
                ) {
                    item { SectionHeader(tab.label, entries.size) }
                    if (entries.isEmpty()) {
                        item {
                            EmptyState(
                                title = "مفيش حاجة هنا لسه",
                                body = emptyHint(tab, needle),
                            )
                        }
                    } else {
                        val rows = entries.chunked(3)
                        items(rows.size, key = { "grid:$it" }) { rowIndex ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(
                                        start = Pad, end = Pad, bottom = 20.dp,
                                    ),
                                horizontalArrangement = Arrangement.spacedBy(14.dp),
                            ) {
                                rows[rowIndex].forEach { entry ->
                                    TitleCard(
                                        entry = entry,
                                        showRemove = true,
                                        modifier = Modifier.weight(1f),
                                        onOpen = { entry.response?.let(onOpen) },
                                        onRemove = { pendingRemove = entry },
                                    )
                                }
                                repeat(3 - rows[rowIndex].size) {
                                    Spacer(Modifier.weight(1f))
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun emptyHint(tab: LibTab, needle: String): String {
    if (needle.isNotEmpty()) return "مفيش نتائج لـ«$needle» في القائمة دي."
    return when (tab) {
        LibTab.Continue -> "أي عنوان تبدأه وماتكملوش هيظهر هنا عشان تكمّله."
        LibTab.MyList -> "ضيف أي عنوان لقائمتك من صفحته وهيظهر هنا."
        LibTab.Watched -> "علّم على أي عنوان إنه اتشاف من صفحته وهيظهر هنا."
        LibTab.Favorites -> "دوس على قلب المفضلة في صفحة أي عنوان عشان يفضل هنا."
        LibTab.NotInterested -> "اللي تعلّم عليه «مش ليا» هيقعد هنا بعيد عنك."
        else -> ""
    }
}

/** Read every list from the real stores. Runs on IO. */
private suspend fun loadLibrary(): LibData {
    val bookmarks = runCatching { DataStoreHelper.getAllBookmarkedData() }
        .getOrDefault(emptyList())
        .sortedByDescending { it.latestUpdatedTime }
    val states = bookmarks.associate { entry ->
        entry.id to (entry.id?.let { DataStoreHelper.getResultWatchState(it) }
            ?: WatchType.NONE)
    }
    fun bookmarkEntry(
        entry: DataStoreHelper.BookmarkedData,
        state: WatchType,
    ): LibEntry {
        val id = entry.id
        return LibEntry(
            key = "bookmark:${id}:${entry.url}",
            title = entry.name,
            poster = entry.posterUrl,
            meta = listOfNotNull(
                when (state) {
                    WatchType.WATCHING -> "بتشوفه"
                    WatchType.ONHOLD -> "موقّفه"
                    else -> null
                },
                entry.year?.toString(),
                kindLabel(entry.type),
            ).takeIf { it.isNotEmpty() }?.joinToString(" · "),
            response = entry,
            remove = {
                DataStoreHelper.deleteBookmarkedData(id)
                MainActivity.bookmarksUpdatedEvent(true)
                MainActivity.reloadLibraryEvent(true)
            },
        )
    }

    val myList = bookmarks.filter {
        states[it.id] == WatchType.PLANTOWATCH ||
            states[it.id] == WatchType.WATCHING ||
            states[it.id] == WatchType.ONHOLD
    }.map { bookmarkEntry(it, states[it.id] ?: WatchType.NONE) }

    val watched = bookmarks.filter { states[it.id] == WatchType.COMPLETED }
        .map { bookmarkEntry(it, WatchType.COMPLETED) }

    val favorites = runCatching { DataStoreHelper.getAllFavorites() }
        .getOrDefault(emptyList())
        .sortedByDescending { it.latestUpdatedTime }
        .map { entry ->
            val id = entry.id
            LibEntry(
                key = "favorite:${id}:${entry.url}",
                title = entry.name,
                poster = entry.posterUrl,
                meta = listOfNotNull(entry.year?.toString(), kindLabel(entry.type))
                    .takeIf { it.isNotEmpty() }?.joinToString(" · "),
                response = entry,
                remove = {
                    DataStoreHelper.removeFavoritesData(id)
                    MainActivity.reloadLibraryEvent(true)
                },
            )
        }

    val notInterested = MiraLibraryLists.notInterested().map { entry ->
        LibEntry(
            key = "hidden:${entry.url}:${entry.name}",
            title = entry.name,
            poster = entry.posterUrl,
            meta = listOfNotNull(
                entry.year?.toString(),
                kindLabel(entry.typeName?.let { name ->
                    TvType.entries.firstOrNull { it.name == name }
                }),
            ).takeIf { it.isNotEmpty() }?.joinToString(" · "),
            response = if (entry.url.isNotBlank() && entry.apiName.isNotBlank()) {
                plainResponse(
                    name = entry.name,
                    url = entry.url,
                    apiName = entry.apiName,
                    poster = entry.posterUrl,
                    type = entry.typeName?.let { name ->
                        TvType.entries.firstOrNull { it.name == name }
                    },
                )
            } else {
                null
            },
            remove = { MiraLibraryLists.removeNotInterested(entry.name) },
        )
    }

    val resume = runCatching { HomeViewModel.getResumeWatching() }
        .getOrNull().orEmpty()
        .distinctBy { it.parentId ?: it.url }
    val continueWatching = resume.map { entry ->
        val progress = entry.watchPos?.let { pos ->
            if (pos.duration > 0L) {
                (pos.position.toFloat() / pos.duration.toFloat()).coerceIn(0f, 1f)
            } else {
                null
            }
        }?.takeIf { it in 0.01f..0.99f }
        LibEntry(
            key = "resume:${entry.parentId}:${entry.url}",
            title = entry.name,
            poster = entry.posterUrl,
            meta = when {
                entry.season != null && entry.episode != null ->
                    "الموسم ${entry.season} · الحلقة ${entry.episode}"
                entry.episode != null -> "الحلقة ${entry.episode}"
                progress != null -> "كمّل من حيث وقفت"
                else -> kindLabel(entry.type)
            },
            progress = progress,
            response = entry,
            remove = {
                DataStoreHelper.removeLastWatched(entry.parentId)
                MainActivity.reloadLibraryEvent(true)
            },
        )
    }

    return LibData(
        continueWatching = continueWatching,
        myList = myList,
        watched = watched,
        favorites = favorites,
        notInterested = notInterested,
        characters = MiraLibraryLists.favoriteCharacters(),
        taste = runCatching { MiraLibraryLists.tasteStats() }
            .getOrDefault(MiraTasteStats()),
    )
}

private fun characterResponse(character: MiraFavoriteCharacter): SearchResponse? {
    val url = character.fromUrl?.takeIf { it.isNotBlank() } ?: return null
    val apiName = character.fromApiName?.takeIf { it.isNotBlank() } ?: return null
    return plainResponse(
        name = character.fromTitle?.takeIf { it.isNotBlank() } ?: character.name,
        url = url,
        apiName = apiName,
        poster = character.image,
        type = null,
    )
}

/** A minimal [SearchResponse] for reopening a stored title. */
private fun plainResponse(
    name: String,
    url: String,
    apiName: String,
    poster: String?,
    type: TvType?,
): SearchResponse = object : SearchResponse {
    override val name: String = name
    override val url: String = url
    override val apiName: String = apiName
    override var type: TvType? = type
    override var posterUrl: String? = poster
    override var posterHeaders: Map<String, String>? = null
    override var id: Int? = null
    override var quality: SearchQuality? = null
    override var score: Score? = null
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

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TitleCard(
    entry: LibEntry,
    showRemove: Boolean,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit,
    onRemove: () -> Unit,
) {
    Column(
        modifier.combinedClickable(
            onClick = onOpen,
            onLongClick = onRemove,
        ),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(12.dp))
                .background(Brush.linearGradient(listOf(Crimson, Graphite, Obsidian)))
                .border(1.dp, Line, RoundedCornerShape(12.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = entry.title.firstOrNull()?.toString() ?: "",
                color = Ivory.copy(alpha = 0.55f),
                fontSize = 28.sp,
                fontWeight = FontWeight.ExtraBold,
            )
            AsyncImage(
                model = entry.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            entry.progress?.let { progress ->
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
            if (showRemove) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .size(26.dp)
                        .clip(CircleShape)
                        .background(Obsidian.copy(alpha = 0.78f))
                        .border(1.dp, Line, CircleShape)
                        .clickable(onClick = onRemove),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_baseline_close_24),
                        contentDescription = "شيله من القائمة",
                        tint = Ivory,
                        modifier = Modifier.size(14.dp),
                    )
                }
            }
        }
        Text(
            text = entry.title,
            color = Ivory,
            fontSize = 13.sp,
            lineHeight = 17.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        entry.meta?.let {
            Text(
                text = it,
                color = Muted,
                fontSize = 11.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun CharactersRail(
    characters: List<MiraFavoriteCharacter>,
    onOpen: (MiraFavoriteCharacter) -> Unit,
    onRemove: (MiraFavoriteCharacter) -> Unit,
) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = Pad),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        items(characters, key = { it.name }) { character ->
            Column(
                Modifier
                    .width(92.dp)
                    .clickable { onOpen(character) },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Box {
                    Box(
                        Modifier
                            .size(80.dp)
                            .clip(CircleShape)
                            .background(Brush.linearGradient(listOf(Crimson, Graphite)))
                            .border(1.dp, Line, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = character.name.firstOrNull()?.toString() ?: "",
                            color = Ivory.copy(alpha = 0.7f),
                            fontSize = 22.sp,
                            fontWeight = FontWeight.ExtraBold,
                        )
                        AsyncImage(
                            model = character.image,
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize().clip(CircleShape),
                        )
                    }
                    Box(
                        Modifier
                            .align(Alignment.BottomEnd)
                            .size(28.dp)
                            .clip(CircleShape)
                            .background(Obsidian.copy(alpha = 0.88f))
                            .border(1.dp, Line, CircleShape)
                            .clickable { onRemove(character) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_baseline_favorite_24),
                            contentDescription = "شيلها من المفضلة",
                            tint = AccentRed,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
                Text(
                    text = character.name,
                    color = Ivory,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 2,
                    textAlign = TextAlign.Center,
                )
                val sub = character.role?.takeIf { it.isNotBlank() }
                    ?: character.fromTitle?.takeIf { it.isNotBlank() }
                        ?.let { "من $it" }
                sub?.let {
                    Text(
                        text = it,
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

@Composable
private fun TasteCard(taste: MiraTasteStats) {
    Column(
        Modifier
            .padding(start = Pad, end = Pad, top = 36.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(
                Brush.linearGradient(
                    listOf(Crimson.copy(alpha = 0.55f), Panel, Panel),
                ),
            )
            .border(1.dp, Line, RoundedCornerShape(18.dp))
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(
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
                text = "ذوقك السينمائي",
                color = Ivory,
                fontSize = 19.sp,
                fontWeight = FontWeight.ExtraBold,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            StatTile(taste.totalTitles, "محفوظ", Modifier.weight(1f))
            StatTile(taste.watchedCount, "اتشاف", Modifier.weight(1f))
            StatTile(taste.plannedCount, "في قائمتك", Modifier.weight(1f))
            StatTile(taste.favoritesCount, "مفضّل", Modifier.weight(1f))
        }
        if (taste.totalTitles > 0) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = "خلصت ${taste.watchedCount} من ${taste.totalTitles} عنوان محفوظ",
                    color = Muted,
                    fontSize = 12.sp,
                )
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(6.dp)
                        .clip(RoundedCornerShape(50))
                        .background(Ivory.copy(alpha = 0.12f)),
                ) {
                    Box(
                        Modifier
                            .fillMaxWidth(taste.watchedFraction)
                            .height(6.dp)
                            .clip(RoundedCornerShape(50))
                            .background(AccentRed),
                    )
                }
            }
        }
        val kinds = listOfNotNull(
            taste.kindCounts[MiraTasteKind.MOVIE]?.takeIf { it > 0 }
                ?.let { "أفلام $it" },
            taste.kindCounts[MiraTasteKind.SERIES]?.takeIf { it > 0 }
                ?.let { "مسلسلات $it" },
            taste.kindCounts[MiraTasteKind.ANIME]?.takeIf { it > 0 }
                ?.let { "أنمي $it" },
        )
        if (kinds.isNotEmpty()) {
            Text(
                text = kinds.joinToString(" · "),
                color = Muted,
                fontSize = 13.sp,
            )
        }
        if (taste.topTags.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "بتميل لـ",
                    color = Ivory,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                )
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(taste.topTags, key = { it.first }) { (tag, count) ->
                        Box(
                            Modifier
                                .clip(RoundedCornerShape(50))
                                .background(Ivory.copy(alpha = 0.08f))
                                .padding(horizontal = 12.dp, vertical = 5.dp),
                        ) {
                            Text(
                                text = "$tag · $count",
                                color = Ivory,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
        }
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(Obsidian.copy(alpha = 0.45f))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                text = "حصاد الشهر",
                color = Ivory,
                fontSize = 14.sp,
                fontWeight = FontWeight.ExtraBold,
            )
            Text(
                text = if (taste.addedThisMonth == 0 && taste.watchedThisMonth == 0) {
                    "لسه مفيش حاجة الشهر ده — حصادك بيبدأ مع أول عنوان تحفظه."
                } else {
                    "الشهر ده: ضفت ${taste.addedThisMonth} · شفت ${taste.watchedThisMonth}" +
                        (taste.topTagThisMonth?.let { " · نوع الشهر: $it" } ?: "")
                },
                color = Muted,
                fontSize = 13.sp,
                lineHeight = 19.sp,
            )
        }
    }
}

@Composable
private fun StatTile(value: Int, label: String, modifier: Modifier = Modifier) {
    Column(
        modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Obsidian.copy(alpha = 0.45f))
            .padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            text = value.toString(),
            color = Ivory,
            fontSize = 20.sp,
            fontWeight = FontWeight.ExtraBold,
        )
        Text(text = label, color = Muted, fontSize = 11.sp, maxLines = 1)
    }
}

@Composable
private fun SectionHeader(title: String, count: Int) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = Pad, end = Pad, top = 30.dp, bottom = 14.dp),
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
            modifier = Modifier.weight(1f, fill = false),
        )
        if (count > 0) {
            Box(
                Modifier
                    .clip(RoundedCornerShape(50))
                    .background(Graphite)
                    .padding(horizontal = 9.dp, vertical = 2.dp),
            ) {
                Text(
                    text = count.toString(),
                    color = Muted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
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
private fun SearchField(query: String, onQuery: (String) -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(48.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(Graphite)
            .border(1.dp, Line, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            painter = painterResource(R.drawable.search_icon),
            contentDescription = null,
            tint = Muted,
            modifier = Modifier.size(18.dp),
        )
        Spacer(Modifier.width(10.dp))
        Box(Modifier.weight(1f)) {
            BasicTextField(
                value = query,
                onValueChange = onQuery,
                singleLine = true,
                textStyle = TextStyle(color = Ivory, fontSize = 15.sp),
                cursorBrush = SolidColor(AccentRed),
                modifier = Modifier.fillMaxWidth(),
            )
            if (query.isBlank()) {
                Text(
                    text = "دوّر في مكتبتك",
                    color = Faint,
                    fontSize = 15.sp,
                )
            }
        }
        if (query.isNotEmpty()) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_close_24),
                contentDescription = "امسح البحث",
                tint = Muted,
                modifier = Modifier
                    .size(18.dp)
                    .clickable { onQuery("") },
            )
        }
    }
}

@Composable
private fun EmptyState(title: String, body: String) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 32.dp, vertical = 36.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier
                .size(76.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(Graphite),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_bookmark_border_24),
                contentDescription = null,
                tint = Muted,
                modifier = Modifier.size(32.dp),
            )
        }
        Text(
            text = title,
            color = Ivory,
            fontSize = 18.sp,
            fontWeight = FontWeight.ExtraBold,
            textAlign = TextAlign.Center,
        )
        Text(
            text = body,
            color = Muted,
            fontSize = 14.sp,
            lineHeight = 21.sp,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun ConfirmRemove(
    title: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Panel,
        shape = RoundedCornerShape(18.dp),
        title = {
            Text(
                text = "تشيل «$title»؟",
                color = Ivory,
                fontSize = 17.sp,
                fontWeight = FontWeight.ExtraBold,
            )
        },
        text = {
            Text(
                text = "هيتشال من القائمة دي بس، وتقدر ترجّعه في أي وقت من صفحة العنوان.",
                color = Muted,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        },
        confirmButton = {
            Box(
                Modifier
                    .clip(RoundedCornerShape(50))
                    .background(AccentRed)
                    .clickable(onClick = onConfirm)
                    .padding(horizontal = 18.dp, vertical = 9.dp),
            ) {
                Text(
                    text = "شيله",
                    color = Color.White,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.ExtraBold,
                )
            }
        },
        dismissButton = {
            Box(
                Modifier
                    .clip(RoundedCornerShape(50))
                    .background(Graphite)
                    .clickable(onClick = onDismiss)
                    .padding(horizontal = 18.dp, vertical = 9.dp),
            ) {
                Text(
                    text = "لأ، خلّيه",
                    color = Ivory,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        },
    )
}
