/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.preference.PreferenceManager
import com.mira.app.R

/**
 * Selectable Mivo gem launcher icons. Each colour is an <activity-alias>
 * in the manifest targeting AccountSelectActivity2; exactly one alias is
 * enabled at a time (crimson by default). Switching enables the new alias
 * first, then disables the rest, with DONT_KILL_APP so the running app
 * is not restarted. Launchers may take a few seconds to refresh, and a
 * home-screen shortcut pinned to the old alias may need re-adding.
 */
object MiraAppIcon {
    const val PREF_KEY = "mivo_app_icon"

    data class Choice(
        val id: String,
        val alias: String,
        val foreground: Int,
        val label: Int,
    )

    val choices = listOf(
        Choice("crimson", "com.lagradost.cloudstream3.LauncherCrimson",
            R.drawable.ic_launcher_foreground_crimson, R.string.mivo_icon_crimson),
        Choice("red", "com.lagradost.cloudstream3.LauncherRed",
            R.drawable.ic_launcher_foreground, R.string.mivo_icon_red),
        Choice("purple", "com.lagradost.cloudstream3.LauncherPurple",
            R.drawable.ic_launcher_foreground_purple, R.string.mivo_icon_purple),
        Choice("gold", "com.lagradost.cloudstream3.LauncherGold",
            R.drawable.ic_launcher_foreground_gold, R.string.mivo_icon_gold),
        Choice("blue", "com.lagradost.cloudstream3.LauncherBlue",
            R.drawable.ic_launcher_foreground_blue, R.string.mivo_icon_blue),
        Choice("green", "com.lagradost.cloudstream3.LauncherGreen",
            R.drawable.ic_launcher_foreground_green, R.string.mivo_icon_green),
    )

    /** Current choice: the enabled alias wins; the saved pref is the fallback. */
    fun current(context: Context): String {
        val pm = context.packageManager
        for (choice in choices) {
            val state = pm.getComponentEnabledSetting(
                ComponentName(context.packageName, choice.alias)
            )
            if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return choice.id
        }
        val saved = PreferenceManager.getDefaultSharedPreferences(context)
            .getString(PREF_KEY, "crimson")
        return if (choices.any { it.id == saved }) saved!! else "crimson"
    }

    fun select(context: Context, id: String) {
        val target = choices.firstOrNull { it.id == id } ?: return
        val pm = context.packageManager
        // Enable the new alias first so there is never a moment with no
        // launcher entry, then disable the others.
        pm.setComponentEnabledSetting(
            ComponentName(context.packageName, target.alias),
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP,
        )
        for (choice in choices) {
            if (choice.id == id) continue
            pm.setComponentEnabledSetting(
                ComponentName(context.packageName, choice.alias),
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP,
            )
        }
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit().putString(PREF_KEY, id).apply()
    }
}
