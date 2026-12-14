/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text of the GNU General Public License.
 */
package com.lagradost.cloudstream3.plugins

import java.io.File
import java.util.zip.ZipFile

/**
 * The vendor's advert, refused wherever it is packaged.
 *
 * The first rule named one class path, com/allforu/Announcer, and it stopped the eighteen sources
 * that carried the class under that name. It did not stop AllOtt v14 from the same vendor's repo,
 * which ships the same thing under its own package as com/allforu/allott/Announcer and puts a
 * full-screen funding dialog over Home until somebody dismisses it.
 *
 * Measured against the 215 plugin files one device had actually loaded: a class named Announcer in
 * any package matches exactly one file, AllOtt, and so does the vendor's donation payload. The
 * vendor prefix com/allforu/ was tried and rejected for this rule because it also matches
 * QuickPlay, a working provider from the same repo with no announcer in it, and taking a source
 * away to catch an advert is the wrong trade.
 *
 * The test is on the plugin file itself, so it holds for every install path, and it does not care
 * what the plugin's name or repository claims.
 */
object MiraPluginFilter {
    /** Markers measured on the device, not guessed. The first is the class AllOtt carried. The other
     * two are the advert's own copy: a dialog that named the raghav repository led to its two
     * plugins, and their dex carries these strings even though it carries no AllForU class, which
     * is why the class test alone let them through. */
    private val MARKERS = listOf(
        "com/allforu/Announcer",
        "Keep The Repo Alive",
        "allforu-goal.pages.dev",
        // A second vendor, found the same way: a dialog naming the phisher repo led to its plugin,
        // whose dex carries this donation manager and the "Support Phisher Repo" copy.
        "com/phisher98/donation/DonationManager",
        "Support Phisher Repo",
        "extensions alive",
    ).map { it.toByteArray(Charsets.UTF_8) }

    /** True when any dex in the plugin carries the advert's code or its own copy. */
    fun carriesAdvert(file: File): Boolean = runCatching {
        ZipFile(file).use { zip ->
            zip.entries().asSequence()
                .filter { it.name.endsWith(".dex", ignoreCase = true) }
                .any { entry ->
                    zip.getInputStream(entry).use { stream ->
                        val bytes = stream.readBytes()
                        MARKERS.any { contains(bytes, it) }
                    }
                }
        }
    }.getOrDefault(false)

    private fun contains(haystack: ByteArray, needle: ByteArray): Boolean {
        if (needle.isEmpty() || haystack.size < needle.size) return false
        val last = haystack.size - needle.size
        outer@ for (i in 0..last) {
            for (j in needle.indices) {
                if (haystack[i + j] != needle[j]) continue@outer
            }
            return true
        }
        return false
    }
}
