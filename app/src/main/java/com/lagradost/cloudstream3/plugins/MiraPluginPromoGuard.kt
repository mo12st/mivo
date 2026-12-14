/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.plugins

import android.app.Activity
import android.util.Log
import androidx.fragment.app.DialogFragment
import androidx.fragment.app.FragmentActivity

/**
 * A downloaded extension can put a full-screen page over the app from its own load(), and one did:
 * the first run that installed 205 of them ended on an advert asking for a monthly donation, with
 * the app's own navigation buried under it.
 *
 * Mivo's identity has no ads and no donation screens, and nothing a source brings with it may take
 * the screen. This closes any dialog that did not come from the app itself. It runs while the first
 * run is installing, which is when a plugin's load() fires on its own, and not afterwards, so a
 * dialog the person opened by hand is never closed under them.
 */
object MiraPluginPromoGuard {
    private const val TAG = "MiraPromoGuard"

    private fun isOurs(className: String): Boolean =
        className.startsWith("com.lagradost.cloudstream3.") ||
            className.startsWith("com.mivo.") ||
            className.startsWith("android.") ||
            className.startsWith("androidx.")

    /** Must be called on the main thread: it touches the fragment manager. */
    fun closeForeignDialogs(activity: Activity?) {
        val fragmentActivity = activity as? FragmentActivity ?: return
        val fragments = runCatching { fragmentActivity.supportFragmentManager.fragments }
            .getOrNull() ?: return
        fragments.filterIsInstance<DialogFragment>().forEach { dialog ->
            val name = dialog.javaClass.name
            if (isOurs(name)) return@forEach
            Log.i(TAG, "closing a dialog a source opened: $name")
            runCatching { dialog.dismissAllowingStateLoss() }
        }
    }
}
