/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import android.content.Intent
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.res.stringResource
import androidx.fragment.app.Fragment
import com.lagradost.cloudstream3.ui.account.AccountSelectActivity2
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.lagradost.cloudstream3.utils.UIHelper.navigate
import com.mira.app.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * الملف الشخصي: the ticket, his name, and the rows the identity draws. The name is his and it is
 * stored on the phone. When a provider account exists its name is the starting value; when none
 * does the field is simply empty and asks, rather than showing a placeholder that stays.
 */
class ProfileFragment : Fragment() {
    private val nameKey = "mira_profile_name"
    private val prefsName = "mira_profile"

    private fun prefs() = requireContext().getSharedPreferences(prefsName, 0)

    private fun accountName(): String? = runCatching {
        DataStoreHelper.accounts
            .firstOrNull { it.keyIndex == DataStoreHelper.selectedKeyIndex }
            ?.name
    }.getOrNull()

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ): View {
        val ctx = requireContext()
        return ComposeView(ctx).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setContent {
                var name by remember {
                    mutableStateOf(prefs().getString(nameKey, null) ?: accountName().orEmpty())
                }
                var taste by remember { mutableStateOf<MiraTasteStats?>(null) }
                LaunchedEffect(Unit) {
                    taste = withContext(Dispatchers.IO) {
                        runCatching { MiraLibraryLists.tasteStats() }.getOrNull()
                    }
                }
                MiraProfile(
                    name = name,
                    onNameChange = { value ->
                        name = value
                        prefs().edit().putString(nameKey, value).apply()
                    },
                    hint = stringResource(R.string.mira_profile_name_hint),
                    taste = taste,
                    rows = buildList {
                        add(MiraProfileRow(stringResource(R.string.mira_profile_row_library)) {
                            activity?.navigate(R.id.navigation_library, Bundle())
                        })
                        add(MiraProfileRow(stringResource(R.string.mira_profile_row_history)) {
                            activity?.navigate(R.id.navigation_history, Bundle())
                        })
                        add(MiraProfileRow(stringResource(R.string.mira_profile_row_settings)) {
                            activity?.navigate(R.id.navigation_settings, Bundle())
                        })
                        add(MiraProfileRow(stringResource(R.string.mira_profile_row_accounts)) {
                            startActivity(
                                Intent(ctx, AccountSelectActivity2::class.java).apply {
                                    putExtra(
                                        AccountSelectActivity2.IS_FROM_MAIN_ACTIVITY,
                                        true
                                    )
                                }
                            )
                        })
                    },
                )
            }
        }
    }
}
