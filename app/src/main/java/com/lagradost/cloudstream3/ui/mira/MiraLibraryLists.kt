/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import com.fasterxml.jackson.annotation.JsonProperty
import com.lagradost.cloudstream3.CloudStreamApp.Companion.getKey
import com.lagradost.cloudstream3.CloudStreamApp.Companion.getKeys
import com.lagradost.cloudstream3.CloudStreamApp.Companion.removeKey
import com.lagradost.cloudstream3.CloudStreamApp.Companion.setKey
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.ui.WatchType
import com.lagradost.cloudstream3.utils.DataStoreHelper
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.security.MessageDigest
import java.text.Normalizer
import java.util.Calendar

/** A title he said he does not want to see again. The source name is stored
 *  only so the title can be reopened from Library; it is never drawn. */
@Serializable
data class MiraNotInterestedTitle(
    @JsonProperty("name") @SerialName("name") val name: String,
    @JsonProperty("url") @SerialName("url") val url: String = "",
    @JsonProperty("apiName") @SerialName("apiName") val apiName: String = "",
    @JsonProperty("posterUrl") @SerialName("posterUrl") val posterUrl: String? = null,
    @JsonProperty("year") @SerialName("year") val year: Int? = null,
    @JsonProperty("typeName") @SerialName("typeName") val typeName: String? = null,
    @JsonProperty("tags") @SerialName("tags") val tags: List<String> = emptyList(),
    @JsonProperty("addedTime") @SerialName("addedTime") val addedTime: Long = 0L,
)

/** A person/character he hearted from a cast rail, with the title he found
 *  them in so the Library card can say where they came from. */
@Serializable
data class MiraFavoriteCharacter(
    @JsonProperty("name") @SerialName("name") val name: String,
    @JsonProperty("image") @SerialName("image") val image: String? = null,
    @JsonProperty("role") @SerialName("role") val role: String? = null,
    @JsonProperty("fromTitle") @SerialName("fromTitle") val fromTitle: String? = null,
    @JsonProperty("fromUrl") @SerialName("fromUrl") val fromUrl: String? = null,
    @JsonProperty("fromApiName") @SerialName("fromApiName") val fromApiName: String? = null,
    @JsonProperty("addedTime") @SerialName("addedTime") val addedTime: Long = 0L,
)

enum class MiraTasteKind { MOVIE, SERIES, ANIME, OTHER }

/** Taste DNA + this month's Wrapped, counted only from what is really
 *  stored on the phone: bookmarks/watch states, favorites and the two
 *  lists above. Nothing here is estimated or invented. */
data class MiraTasteStats(
    val totalTitles: Int = 0,
    val watchedCount: Int = 0,
    val watchingCount: Int = 0,
    val plannedCount: Int = 0,
    val favoritesCount: Int = 0,
    val notInterestedCount: Int = 0,
    val favoriteCharactersCount: Int = 0,
    /** Real genre/tag counts from saved titles, most-saved first. */
    val topTags: List<Pair<String, Int>> = emptyList(),
    val kindCounts: Map<MiraTasteKind, Int> = emptyMap(),
    /** Titles first saved in the current calendar month. */
    val addedThisMonth: Int = 0,
    val watchedThisMonth: Int = 0,
    val topTagThisMonth: String? = null,
) {
    val isEmpty: Boolean
        get() = totalTitles == 0 && favoritesCount == 0 &&
            notInterestedCount == 0 && favoriteCharactersCount == 0

    /** Watched share of everything saved, for the Taste DNA bar.
     *  Zero when nothing is saved — never an invented proportion. */
    val watchedFraction: Float
        get() = if (totalTitles <= 0) 0f
        else (watchedCount.toFloat() / totalTitles.toFloat()).coerceIn(0f, 1f)
}

/**
 * The two Library lists CloudStream never had — Not Interested and
 * Favorite Characters — persisted next to the existing bookmark storage
 * (same account-scoped key/value store DataStoreHelper uses), so they
 * survive restarts and account switches the same way bookmarks do.
 *
 * Watched is deliberately NOT duplicated here: it already exists as
 * [WatchType.COMPLETED] with real bookmarked data behind it, and the
 * Library shelf + Details toggle read/write that one source of truth.
 *
 * Home/search hiding: call [hideNotInterested] (or [isNotInterested])
 * on any list of titles before drawing it. Matching is by normalised
 * title (Arabic spelling variants folded, like MiraContentFilter) or
 * by exact URL, because the same title arrives from different sources
 * under different URLs.
 */
object MiraLibraryLists {
    private const val NOT_INTERESTED_FOLDER = "mira_not_interested"
    private const val FAVORITE_CHARACTERS_FOLDER = "mira_favorite_characters"

    /** Bumped on every change so a visible Library/Details can redraw. */
    private val _revision = MutableStateFlow(0)
    val revision: StateFlow<Int> = _revision

    private fun bump() {
        _revision.value += 1
    }

    private fun notInterestedFolder() =
        "${DataStoreHelper.currentAccount}/$NOT_INTERESTED_FOLDER"

    private fun favoriteCharactersFolder() =
        "${DataStoreHelper.currentAccount}/$FAVORITE_CHARACTERS_FOLDER"

    /** Stable storage key for a title/person name. */
    private fun keyFor(name: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(normalise(name).toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    /** Arabic spelling drifts between أ/ا, ة/ه and ى/ي, and Latin titles
     *  arrive with punctuation/casing differences per source. Fold both. */
    fun normalise(text: String): String =
        Normalizer.normalize(text.lowercase(), Normalizer.Form.NFKD)
            .replace(Regex("\\p{Mn}+"), "")
            .replace('أ', 'ا')
            .replace('إ', 'ا')
            .replace('آ', 'ا')
            .replace('ة', 'ه')
            .replace('ى', 'ي')
            .replace(Regex("[^\\p{L}\\p{N}]+"), " ")
            .trim()

    // ---------------------------------------------------------- Not Interested

    fun notInterested(): List<MiraNotInterestedTitle> =
        getKeys(notInterestedFolder())
            ?.mapNotNull { getKey<MiraNotInterestedTitle>(it) }
            ?.sortedByDescending { it.addedTime }
            ?: emptyList()

    fun isNotInterested(name: String, url: String? = null): Boolean {
        if (name.isBlank() && url.isNullOrBlank()) return false
        // Fast path: the entry keyed by this exact title.
        if (name.isNotBlank() &&
            getKey<MiraNotInterestedTitle>(notInterestedFolder(), keyFor(name)) != null
        ) return true
        // Same title under a slightly different name but the same URL.
        if (!url.isNullOrBlank()) {
            return notInterested().any { it.url.isNotBlank() && it.url == url }
        }
        return false
    }

    /** Adds the title if absent, removes it if present.
     *  Returns true when it is now hidden (in the list). */
    fun toggleNotInterested(title: MiraNotInterestedTitle): Boolean {
        if (title.name.isBlank()) return false
        val folder = notInterestedFolder()
        val key = keyFor(title.name)
        return if (getKey<MiraNotInterestedTitle>(folder, key) != null) {
            removeKey(folder, key)
            bump()
            false
        } else {
            setKey(
                folder,
                key,
                title.copy(
                    addedTime = if (title.addedTime > 0) title.addedTime
                    else System.currentTimeMillis()
                ),
            )
            bump()
            true
        }
    }

    fun removeNotInterested(name: String) {
        if (name.isBlank()) return
        removeKey(notInterestedFolder(), keyFor(name))
        bump()
    }

    /** The one call Home/Discover/search need: drop every hidden title.
     *  Reads the stored list once, then matches in memory. */
    fun <T> hideNotInterested(
        items: List<T>,
        name: (T) -> String,
        url: (T) -> String? = { null },
    ): List<T> {
        val hidden = notInterested()
        if (hidden.isEmpty()) return items
        val hiddenNames = hidden.map { normalise(it.name) }.toSet()
        val hiddenUrls = hidden.mapNotNull { it.url.takeIf { u -> u.isNotBlank() } }.toSet()
        return items.filter { item ->
            normalise(name(item)) !in hiddenNames &&
                (url(item)?.takeIf { it.isNotBlank() } !in hiddenUrls)
        }
    }

    // ------------------------------------------------------ Favorite Characters

    fun favoriteCharacters(): List<MiraFavoriteCharacter> =
        getKeys(favoriteCharactersFolder())
            ?.mapNotNull { getKey<MiraFavoriteCharacter>(it) }
            ?.sortedByDescending { it.addedTime }
            ?: emptyList()

    fun isFavoriteCharacter(name: String): Boolean =
        name.isNotBlank() &&
            getKey<MiraFavoriteCharacter>(favoriteCharactersFolder(), keyFor(name)) != null

    /** Adds the character if absent, removes them if present.
     *  Returns true when they are now a favorite. */
    fun toggleFavoriteCharacter(character: MiraFavoriteCharacter): Boolean {
        if (character.name.isBlank()) return false
        val folder = favoriteCharactersFolder()
        val key = keyFor(character.name)
        return if (getKey<MiraFavoriteCharacter>(folder, key) != null) {
            removeKey(folder, key)
            bump()
            false
        } else {
            setKey(
                folder,
                key,
                character.copy(
                    addedTime = if (character.addedTime > 0) character.addedTime
                    else System.currentTimeMillis()
                ),
            )
            bump()
            true
        }
    }

    fun removeFavoriteCharacter(name: String) {
        if (name.isBlank()) return
        removeKey(favoriteCharactersFolder(), keyFor(name))
        bump()
    }

    // ------------------------------------------------------------ Taste / Wrapped

    fun tasteStats(now: Long = System.currentTimeMillis()): MiraTasteStats {
        val bookmarked = runCatching { DataStoreHelper.getAllBookmarkedData() }
            .getOrDefault(emptyList())
            .mapNotNull { entry ->
                val id = entry.id ?: return@mapNotNull null
                val state = DataStoreHelper.getResultWatchState(id)
                if (state == WatchType.NONE) null else entry to state
            }
        val favorites = runCatching { DataStoreHelper.getAllFavorites() }
            .getOrDefault(emptyList())

        val monthStart = Calendar.getInstance().apply {
            timeInMillis = now
            set(Calendar.DAY_OF_MONTH, 1)
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis

        fun kindOf(type: TvType?): MiraTasteKind = when (type) {
            TvType.Movie, TvType.AnimeMovie -> MiraTasteKind.MOVIE
            TvType.TvSeries, TvType.Cartoon -> MiraTasteKind.SERIES
            TvType.Anime, TvType.OVA -> MiraTasteKind.ANIME
            else -> MiraTasteKind.OTHER
        }

        val tagCounts = mutableMapOf<String, Int>()
        val monthTagCounts = mutableMapOf<String, Int>()
        bookmarked.forEach { (entry, _) ->
            entry.tags.orEmpty().map { it.trim() }.filter { it.isNotEmpty() }
                .distinctBy { it.lowercase() }
                .forEach { tag ->
                    tagCounts[tag] = (tagCounts[tag] ?: 0) + 1
                    if (entry.bookmarkedTime >= monthStart) {
                        monthTagCounts[tag] = (monthTagCounts[tag] ?: 0) + 1
                    }
                }
        }
        favorites.forEach { entry ->
            entry.tags.orEmpty().map { it.trim() }.filter { it.isNotEmpty() }
                .distinctBy { it.lowercase() }
                .forEach { tag -> tagCounts[tag] = (tagCounts[tag] ?: 0) + 1 }
        }

        return MiraTasteStats(
            totalTitles = bookmarked.size,
            watchedCount = bookmarked.count { it.second == WatchType.COMPLETED },
            watchingCount = bookmarked.count { it.second == WatchType.WATCHING },
            plannedCount = bookmarked.count { it.second == WatchType.PLANTOWATCH },
            favoritesCount = favorites.size,
            notInterestedCount = notInterested().size,
            favoriteCharactersCount = favoriteCharacters().size,
            topTags = tagCounts.entries
                .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }
                    .thenBy { it.key.lowercase() })
                .take(6)
                .map { it.key to it.value },
            kindCounts = bookmarked.groupingBy { kindOf(it.first.type) }.eachCount(),
            addedThisMonth = bookmarked.count { it.first.bookmarkedTime >= monthStart },
            // "Watched this month" = a completed title whose bookmark was
            // last touched this month; that timestamp is the real one the
            // watch-status write updates, never an invented watch date.
            watchedThisMonth = bookmarked.count {
                it.second == WatchType.COMPLETED &&
                    it.first.latestUpdatedTime >= monthStart
            },
            topTagThisMonth = monthTagCounts.entries
                .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }
                    .thenBy { it.key.lowercase() })
                .firstOrNull()?.key,
        )
    }
}
