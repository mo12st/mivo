/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import com.lagradost.cloudstream3.TvType
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The hiding rule, without a Context: the switch, the source's own NSFW type, and the word list
 * after Arabic normalisation. Every case here is one the filter got wrong at some point or could
 * get wrong silently, because a filter that half works looks like it works.
 */
class MiraContentFilterTest {

    @Test
    fun switchOffHidesNothingEvenWhenTheSourceSaysNsfw() {
        assertFalse(MiraContentFilter.isHiddenBy(false, "Anything", TvType.NSFW, listOf("anything")))
    }

    @Test
    fun switchOnHidesTheSourcesOwnNsfwType() {
        assertTrue(MiraContentFilter.isHiddenBy(true, "Some title", TvType.NSFW, emptyList()))
    }

    @Test
    fun anOrdinaryTitleIsNotHidden() {
        assertFalse(MiraContentFilter.isHiddenBy(true, "Breaking Bad", TvType.TvSeries, listOf("porn")))
    }

    @Test
    fun aListedWordHidesAnyTitleContainingIt() {
        assertTrue(MiraContentFilter.isHiddenBy(true, "Big Adult Movie 2", TvType.Movie, listOf("adult")))
    }

    @Test
    fun matchingIgnoresCase() {
        assertTrue(MiraContentFilter.isHiddenBy(true, "BIG ADULT MOVIE", TvType.Movie, listOf("adult")))
    }

    @Test
    fun aBlankWordNeverMatchesEverything() {
        assertFalse(MiraContentFilter.isHiddenBy(true, "Breaking Bad", TvType.TvSeries, listOf("   ")))
    }

    @Test
    fun arabicAlefFormsMatchEachOther() {
        // A word typed with أ must catch a title written with ا, and the reverse.
        assertTrue(MiraContentFilter.isHiddenBy(true, "فيلم اباحي", TvType.Movie, listOf("إباحي")))
        assertTrue(MiraContentFilter.isHiddenBy(true, "فيلم إباحي", TvType.Movie, listOf("اباحي")))
    }

    @Test
    fun arabicTaMarbutaMatchesHa() {
        assertTrue(MiraContentFilter.isHiddenBy(true, "قصة ساخنه", TvType.Movie, listOf("ساخنة")))
    }

    @Test
    fun arabicAlefMaksuraMatchesYa() {
        assertTrue(MiraContentFilter.isHiddenBy(true, "حكايه علي", TvType.Movie, listOf("على")))
    }

    @Test
    fun diacriticsInTheTitleDoNotStopTheMatch() {
        assertTrue(MiraContentFilter.isHiddenBy(true, "عَرَبِيّ", TvType.Movie, listOf("عربي")))
    }

    @Test
    fun anEmptyWordListHidesOnlyNsfwTypes() {
        assertFalse(MiraContentFilter.isHiddenBy(true, "Breaking Bad", TvType.TvSeries, emptyList()))
        assertTrue(MiraContentFilter.isHiddenBy(true, "Breaking Bad", TvType.NSFW, emptyList()))
    }
}
