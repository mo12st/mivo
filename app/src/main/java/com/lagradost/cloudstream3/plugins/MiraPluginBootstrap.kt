/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.plugins

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Where the first run is, for the one line the setup screens show.
 *
 * The run itself lives in [MiraFirstRun], which owns it for the whole process; this is only the
 * surface it publishes to. Null means nothing is installing, which is what hides the line.
 */
object MiraPluginBootstrap {
    /**
     * The order the cap is spent in: the Arabic general and streaming providers first, then the
     * English general ones, then everything else by size. Names here are the curated head of each
     * group; the rest of the group follows by size.
     */
    val PREFERRED_ARABIC = listOf(
        "EgyBest", "Faselhd", "MyCimaProvider", "Shahid4u", "Wecima", "Cimalight",
        "StarDima", "cinemana", "Anime4up",
    )

    val PREFERRED_ENGLISH = listOf("SuperStream", "CineStream", "JustPlay")

    /** Extensions in, bytes of the cap used. */
    data class Progress(val installed: Int, val usedBytes: Long)

    private val _progress = MutableStateFlow<Progress?>(null)

    val progress: StateFlow<Progress?> = _progress.asStateFlow()

    fun publishProgress(installed: Int, usedBytes: Long) {
        _progress.value = Progress(installed, usedBytes)
    }

    fun publishProgress(done: Progress?) {
        _progress.value = done
    }
}
