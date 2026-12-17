/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import android.content.Context
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.TvType
import java.text.Normalizer

/**
 * Hiding adult titles, in both halves that a filter needs.
 *
 * A source's own NSFW type only catches the titles that source bothered to mark, so the switch
 * also carries a word list for the ones that are mislabelled. One switch turns both on: a filter
 * that only did one half would look like it worked and let the rest through.
 */
object MiraContentFilter {
    const val ENABLED_KEY = "mira_content_filter_enabled"
    const val WORDS_KEY = "mira_content_filter_words"

    private fun prefs(context: Context) = PreferenceManager.getDefaultSharedPreferences(context)

    fun isEnabled(context: Context): Boolean = prefs(context).getBoolean(ENABLED_KEY, false)

    fun setEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(ENABLED_KEY, enabled).apply()
    }

    fun words(context: Context): List<String> =
        (prefs(context).getStringSet(WORDS_KEY, emptySet()) ?: emptySet()).sorted()

    fun addWord(context: Context, word: String) {
        val clean = word.trim()
        if (clean.isEmpty()) return
        val next = words(context).toMutableSet().apply { add(clean) }
        prefs(context).edit().putStringSet(WORDS_KEY, next).apply()
    }

    fun removeWord(context: Context, word: String) {
        val next = words(context).toMutableSet().apply { remove(word) }
        prefs(context).edit().putStringSet(WORDS_KEY, next).apply()
    }

    /** A title the source marks as adult, or one whose name carries a word he listed. */
    fun isHidden(context: Context, name: String, type: TvType?): Boolean =
        isHiddenBy(isEnabled(context), name, type, words(context))

    /**
     * The whole rule without a Context, so it can be tested: with the switch off nothing is
     * hidden, an NSFW type is hidden, and a listed word hides any title containing it after
     * normalisation. Blank words are ignored rather than matching everything.
     */
    fun isHiddenBy(enabled: Boolean, name: String, type: TvType?, words: List<String>): Boolean {
        if (!enabled) return false
        if (type == TvType.NSFW) return true
        val title = normalise(name)
        return words.any { word ->
            val needle = normalise(word)
            needle.isNotEmpty() && title.contains(needle)
        }
    }

    /**
     * Arabic spelling drifts between أ/ا, ة/ه and ى/ي, and a title copied from a source often
     * carries diacritics. The match drifts with it, so a word he adds once catches all of them.
     */
    private fun normalise(text: String): String =
        Normalizer.normalize(text.lowercase(), Normalizer.Form.NFKD)
            .replace(Regex("\\p{Mn}+"), "")
            .replace('أ', 'ا')
            .replace('إ', 'ا')
            .replace('آ', 'ا')
            .replace('ة', 'ه')
            .replace('ى', 'ي')
            .trim()
}
