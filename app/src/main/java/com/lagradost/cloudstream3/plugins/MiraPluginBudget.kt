/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.plugins

import android.content.Context
import com.lagradost.cloudstream3.plugins.RepositoryManager.ONLINE_PLUGINS_FOLDER
import java.io.File

/**
 * How much room the extensions are allowed to take on the device.
 *
 * His number: 20 MB, as a hard cap on everything installed, not only on a first run. A repository
 * offers 745 extensions and 160 MB, so the cap is what decides what fits rather than a hand-picked
 * list: install in the order that matters (Arabic first, then English, then the smallest first so
 * the budget buys the most extensions) and stop cleanly when the next one does not fit.
 */
object MiraPluginBudget {
    /** The cap, in bytes. */
    const val MAX_BYTES = 20L * 1024L * 1024L

    /** Where the downloaded extensions live, one folder per repository. */
    private fun pluginsDir(context: Context) =
        File("${context.filesDir}/${ONLINE_PLUGINS_FOLDER}")

    /** What is actually on the device right now, which is the only figure the cap can trust. */
    fun installedBytes(context: Context): Long {
        val dir = pluginsDir(context)
        if (!dir.exists()) return 0
        return dir.walkTopDown().filter { it.isFile }.sumOf { it.length() }
    }

    fun installedCount(context: Context): Int {
        val dir = pluginsDir(context)
        if (!dir.exists()) return 0
        return dir.walkTopDown().count { it.isFile }
    }

    fun remainingBytes(context: Context): Long =
        (MAX_BYTES - installedBytes(context)).coerceAtLeast(0)

    /** True when this extension is already downloaded from this repository. */
    fun isInstalled(context: Context, internalName: String, repositoryUrl: String): Boolean =
        runCatching {
            PluginManager.getPluginPath(context, internalName, repositoryUrl).exists()
        }.getOrDefault(false)
}
