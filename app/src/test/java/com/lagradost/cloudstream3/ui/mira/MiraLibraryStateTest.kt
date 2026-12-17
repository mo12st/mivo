/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.syncproviders.SyncAPI
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What the library screen decides before it draws: which shelves a chip shows, and whether there
 * is anything at all to show. These are the two rules that decide between the shelves, the empty
 * card and a blank page.
 */
class MiraLibraryStateTest {

    private fun item(name: String) = SyncAPI.LibraryItem(
        name = name,
        url = "https://example.com/$name",
        syncId = name,
        episodesCompleted = null,
        episodesTotal = null,
        personalRating = null,
        lastUpdatedUnixTime = null,
        apiName = "test",
        type = TvType.Movie,
        posterUrl = null,
        posterHeaders = null,
        quality = null,
        releaseDate = null,
    )

    private fun shelf(title: String, items: List<SyncAPI.LibraryItem> = emptyList()) =
        MiraLibrarySection(title = title, count = items.size.toString(), items = items)

    @Test
    fun aNewStateIsEmptyAndNotLoading() {
        val state = MiraLibraryState()
        assertFalse(state.loading)
        assertTrue(state.nothingAtAll)
        assertTrue(state.sectionsFor(null).isEmpty())
    }

    @Test
    fun theAllChipShowsOnlyShelvesThatHaveTitles() {
        val state = MiraLibraryState(
            sections = listOf(shelf("Watched", listOf(item("a"))), shelf("Planned")),
        )
        assertEquals(listOf("Watched"), state.sectionsFor(null).map { it.title })
    }

    @Test
    fun aPickedChipShowsItsOwnShelfEvenWhenEmpty() {
        val state = MiraLibraryState(sections = listOf(shelf("Watched"), shelf("Planned")))
        assertEquals(listOf("Planned"), state.sectionsFor("Planned").map { it.title })
    }

    @Test
    fun oneSavedTitleIsEnoughToShowTheShelves() {
        val state = MiraLibraryState(sections = listOf(shelf("Watched", listOf(item("a")))))
        assertFalse(state.nothingAtAll)
    }

    @Test
    fun aFavouriteCharacterAloneIsNotAnEmptyLibrary() {
        val state = MiraLibraryState(
            favoriteCharacters = listOf(MiraFavoriteCharacter(name = "Spike")),
        )
        assertFalse(state.nothingAtAll)
    }

    @Test
    fun tasteStatsAloneAreNotAnEmptyLibrary() {
        val state = MiraLibraryState(taste = MiraTasteStats(totalTitles = 3))
        assertFalse(state.nothingAtAll)
    }

    @Test
    fun emptyTasteStatsDoNotCountAsContent() {
        val state = MiraLibraryState(taste = MiraTasteStats())
        assertTrue(state.nothingAtAll)
    }
}
