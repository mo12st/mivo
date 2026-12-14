package com.lagradost.cloudstream3.ui.settings

import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import androidx.annotation.StringRes
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.core.content.edit
import androidx.core.view.children
import androidx.core.view.updateLayoutParams
import androidx.fragment.app.Fragment
import androidx.preference.Preference
import androidx.preference.PreferenceManager
import androidx.preference.PreferenceFragmentCompat
import com.google.android.material.appbar.AppBarLayout
import com.google.android.material.appbar.MaterialToolbar
import com.mira.app.BuildConfig
import com.mira.app.R
import com.mira.app.databinding.MainSettingsBinding
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.CommonActivity
import com.lagradost.cloudstream3.mvvm.logError
import com.lagradost.cloudstream3.mvvm.safe
import com.lagradost.cloudstream3.syncproviders.AccountManager
import com.lagradost.cloudstream3.syncproviders.AuthRepo
import com.lagradost.cloudstream3.ui.BaseFragment
import com.lagradost.cloudstream3.ui.home.HomeFragment.Companion.errorProfilePic
import com.lagradost.cloudstream3.ui.mira.MiraContentFilter
import com.lagradost.cloudstream3.ui.mira.MiraSettingGroup
import com.lagradost.cloudstream3.ui.mira.MiraSettings
import com.lagradost.cloudstream3.ui.settings.Globals.EMULATOR
import com.lagradost.cloudstream3.ui.settings.Globals.PHONE
import com.lagradost.cloudstream3.ui.settings.Globals.TV
import com.lagradost.cloudstream3.ui.settings.Globals.isLandscape
import com.lagradost.cloudstream3.ui.settings.Globals.isLayout
import com.lagradost.cloudstream3.ui.settings.Globals.updateTv
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.lagradost.cloudstream3.utils.InAppUpdater.checkForMiraUpdateNow
import com.lagradost.cloudstream3.utils.GitInfo.currentCommitHash
import com.lagradost.cloudstream3.utils.ImageLoader.loadImage
import com.lagradost.cloudstream3.utils.UIHelper.clipboardHelper
import com.lagradost.cloudstream3.utils.UIHelper.fixSystemBarsPadding
import com.lagradost.cloudstream3.utils.UIHelper.navigate
import com.lagradost.cloudstream3.utils.UIHelper.toPx
import com.lagradost.cloudstream3.utils.getImageFromDrawable
import com.lagradost.cloudstream3.utils.txt
import java.io.File
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class SettingsFragment : BaseFragment<MainSettingsBinding>(
    BaseFragment.BindingCreator.Inflate(MainSettingsBinding::inflate)
) {
    companion object {
        fun PreferenceFragmentCompat?.getPref(id: Int): Preference? {
            if (this == null) return null
            return try {
                findPreference(getString(id))
            } catch (e: Exception) {
                logError(e)
                null
            }
        }

        /**
         * Hide many Preferences on selected layouts.
         **/
        fun PreferenceFragmentCompat?.hidePrefs(ids: List<Int>, layoutFlags: Int) {
            if (this == null) return

            try {
                ids.forEach {
                    getPref(it)?.isVisible = !isLayout(layoutFlags)
                }
            } catch (e: Exception) {
                logError(e)
            }
        }

        /**
         * Hide the [Preference] on selected layouts.
         * @return [Preference] if visible otherwise null.
         *
         * [hideOn] is usually followed by some actions on the preference which are mostly
         * unnecessary when the preference is disabled for the said layout thus returning null.
         **/
        fun Preference?.hideOn(layoutFlags: Int): Preference? {
            if (this == null) return null
            this.isVisible = !isLayout(layoutFlags)
            return if(this.isVisible) this else null
        }

        /**
         * On TV you cannot properly scroll to the bottom of settings, this fixes that.
         * */
        fun PreferenceFragmentCompat.setPaddingBottom() {
            if (isLayout(TV or EMULATOR)) {
                listView?.setPadding(0, 0, 0, 100.toPx)
            }
        }

        fun PreferenceFragmentCompat.setToolBarScrollFlags() {
            if (isLayout(TV or EMULATOR)) {
                val settingsAppbar = view?.findViewById<MaterialToolbar>(R.id.settings_toolbar)

                settingsAppbar?.updateLayoutParams<AppBarLayout.LayoutParams> {
                    scrollFlags = AppBarLayout.LayoutParams.SCROLL_FLAG_NO_SCROLL
                }
            }
        }

        fun Fragment?.setToolBarScrollFlags() {
            if (isLayout(TV or EMULATOR)) {
                val settingsAppbar = this?.view?.findViewById<MaterialToolbar>(R.id.settings_toolbar)

                settingsAppbar?.updateLayoutParams<AppBarLayout.LayoutParams> {
                    scrollFlags = AppBarLayout.LayoutParams.SCROLL_FLAG_NO_SCROLL
                }
            }
        }

        fun Fragment?.setUpToolbar(title: String) {
            if (this == null) return
            val settingsToolbar = view?.findViewById<MaterialToolbar>(R.id.settings_toolbar) ?: return

            settingsToolbar.apply {
                setTitle(title)
                if (isLayout(PHONE or EMULATOR)) {
                    setNavigationIcon(R.drawable.ic_baseline_arrow_back_24)
                    setNavigationOnClickListener {
                        activity?.onBackPressedDispatcher?.onBackPressed()
                    }
                }
            }
        }

        fun Fragment?.setUpToolbar(@StringRes title: Int) {
            if (this == null) return
            val settingsToolbar = view?.findViewById<MaterialToolbar>(R.id.settings_toolbar) ?: return

            settingsToolbar.apply {
                setTitle(title)
                if (isLayout(PHONE or EMULATOR)) {
                    setNavigationIcon(R.drawable.ic_baseline_arrow_back_24)
                    children.firstOrNull { it is ImageView }?.tag = getString(R.string.tv_no_focus_tag)
                    setNavigationOnClickListener {
                        safe { activity?.onBackPressedDispatcher?.onBackPressed() }
                    }
                }
            }
        }

        fun Fragment.setSystemBarsPadding() {
            view?.let {
                fixSystemBarsPadding(
                    it,
                    padLeft = isLayout(TV or EMULATOR),
                    padBottom = isLandscape()
                )
            }
        }

        fun getFolderSize(dir: File): Long {
            var size: Long = 0
            dir.listFiles()?.let {
                for (file in it) {
                    size += if (file.isFile) {
                        // System.out.println(file.getName() + " " + file.length());
                        file.length()
                    } else getFolderSize(file)
                }
            }

            return size
        }
    }

    override fun fixLayout(view: View) {
        fixSystemBarsPadding(
            view,
            padBottom = isLandscape(),
            padLeft = isLayout(TV or EMULATOR)
        )
    }

    /**
     * The phone settings screen is the identity's one page of groups: appearance open, everything
     * else one tap away. The three controls write the same preference keys the old screen wrote, so
     * nothing the app already reads changes meaning.
     */
    private fun showComposeSettings(binding: MainSettingsBinding) {
        val ctx = context ?: return
        val prefs = PreferenceManager.getDefaultSharedPreferences(ctx)
        val layoutKey = getString(R.string.app_layout_key)
        val posterKey = getString(R.string.poster_size_key)
        val weakKey = "hide_weak_titles_key"
        val layoutChoices = intArrayOf(0, -1, 1) // phone, auto, tv
        val posterChoices = intArrayOf(0, 7, 15) // small, medium, large on the 0..15 scale

        var layoutIndex by mutableIntStateOf(
            layoutChoices.indexOf(prefs.getInt(layoutKey, -1)).let { if (it < 0) 1 else it }
        )
        var posterIndex by mutableIntStateOf(
            posterChoices.indexOf(prefs.getInt(posterKey, 0)).let { if (it < 0) 0 else it }
        )
        var hideWeak by mutableStateOf(prefs.getBoolean(weakKey, true))
        var languageTag by mutableStateOf(getCurrentLocale(ctx))
        var filterOn by mutableStateOf(MiraContentFilter.isEnabled(ctx))
        var filterWords by mutableStateOf(MiraContentFilter.words(ctx))

        fun open(id: Int) {
            activity?.navigate(id, Bundle())
        }

        val groups = listOf(
            MiraSettingGroup(
                getString(R.string.settings_group_playback),
                getString(R.string.settings_group_playback_desc),
                R.drawable.ic_set_play,
            ) { open(R.id.action_navigation_global_to_navigation_settings_player) },
            MiraSettingGroup(
                getString(R.string.settings_group_sources),
                getString(R.string.settings_group_sources_desc),
                R.drawable.ic_set_sources,
            ) { open(R.id.action_navigation_global_to_navigation_settings_providers) },
            MiraSettingGroup(
                getString(R.string.settings_group_downloads),
                getString(R.string.settings_group_downloads_desc),
                R.drawable.ic_set_downloads,
            ) { open(R.id.action_navigation_global_to_navigation_settings_general) },
            MiraSettingGroup(
                getString(R.string.settings_group_accounts),
                getString(R.string.settings_group_accounts_desc),
                R.drawable.ic_set_accounts,
            ) { open(R.id.action_navigation_global_to_navigation_settings_account) },
            MiraSettingGroup(
                getString(R.string.settings_group_updates),
                getString(R.string.settings_group_updates_desc, BuildConfig.VERSION_NAME),
                R.drawable.ic_set_check,
            ) { activity?.checkForMiraUpdateNow() },
            MiraSettingGroup(
                getString(R.string.settings_group_about),
                getString(R.string.settings_group_about_desc),
                R.drawable.ic_set_about,
            ) { CloudStreamApp.openBrowser("https://github.com/mo12st/mivo") },
        )

        val compose = ComposeView(ctx).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setContent {
                MiraSettings(
                    layoutIndex = layoutIndex,
                    posterStep = posterIndex,
                    hideWeakTitles = hideWeak,
                    languageTag = languageTag,
                    onLanguage = { tag ->
                        languageTag = tag
                        prefs.edit { putString(getString(R.string.locale_key), tag) }
                        CommonActivity.setLocale(activity, tag)
                        activity?.recreate()
                    },
                    contentFilterOn = filterOn,
                    contentFilterWords = filterWords,
                    onContentFilter = { value ->
                        filterOn = value
                        MiraContentFilter.setEnabled(ctx, value)
                    },
                    onAddFilterWord = { word ->
                        MiraContentFilter.addWord(ctx, word)
                        filterWords = MiraContentFilter.words(ctx)
                    },
                    onRemoveFilterWord = { word ->
                        MiraContentFilter.removeWord(ctx, word)
                        filterWords = MiraContentFilter.words(ctx)
                    },
                    onLayout = { index ->
                        layoutIndex = index
                        prefs.edit { putInt(layoutKey, layoutChoices[index]) }
                        activity?.updateTv()
                        activity?.recreate()
                    },
                    onPosterStep = { index ->
                        posterIndex = index
                        prefs.edit { putInt(posterKey, posterChoices[index]) }
                    },
                    onHideWeakTitles = { value ->
                        hideWeak = value
                        prefs.edit { putBoolean(weakKey, value) }
                    },
                    groups = groups,
                )
            }
        }

        (binding.root as? ViewGroup)?.removeAllViews()
        (binding.root as? ViewGroup)?.addView(compose)
    }

    override fun onBindingCreated(binding: MainSettingsBinding) {
        if (isLayout(PHONE)) {
            showComposeSettings(binding)
            return
        }

        fun navigate(id: Int) {
            activity?.navigate(id, Bundle())
        }

        /** used to debug leaks
        showToast(activity,"${VideoDownloadManager.downloadStatusEvent.size} :
        ${VideoDownloadManager.downloadProgressEvent.size}") **/

        fun hasProfilePictureFromAccountManagers(accountManagers: Array<AuthRepo>): Boolean {
            for (syncApi in accountManagers) {
                val login = syncApi.authUser()
                val pic = login?.profilePicture ?: continue

                binding.settingsProfilePic.let { imageView ->
                    imageView.loadImage(pic) {
                        // Fallback to random error drawable
                        error { getImageFromDrawable(context ?: return@error null, errorProfilePic) }
                    }
                }
                binding.settingsProfileText.text = login.name
                return true // sync profile exists
            }
            return false // not syncing
        }

        // display local account information if not syncing
        if (!hasProfilePictureFromAccountManagers(AccountManager.allApis)) {
            val activity = activity ?: return
            val currentAccount = try {
                DataStoreHelper.accounts.firstOrNull {
                    it.keyIndex == DataStoreHelper.selectedKeyIndex
                } ?: activity.let { DataStoreHelper.getDefaultAccount(activity) }

            } catch (t: IllegalStateException) {
                Log.e("AccountManager", "Activity not found", t)
                null
            }

            binding.settingsProfilePic.loadImage(currentAccount?.image)
            binding.settingsProfileText.text = currentAccount?.name
        }

        binding.apply {
            listOf(
                settingsGeneral to R.id.action_navigation_global_to_navigation_settings_general,
                settingsPlayer to R.id.action_navigation_global_to_navigation_settings_player,
                settingsCredits to R.id.action_navigation_global_to_navigation_settings_account,
                settingsUi to R.id.action_navigation_global_to_navigation_settings_ui,
                settingsProviders to R.id.action_navigation_global_to_navigation_settings_providers,
                settingsUpdates to R.id.action_navigation_global_to_navigation_settings_updates,
                settingsExtensions to R.id.action_navigation_global_to_navigation_settings_extensions,
            ).forEach { (view, navigationId) ->
                view.apply {
                    setOnClickListener {
                        navigate(navigationId)
                    }
                    if (isLayout(TV)) {
                        isFocusable = true
                        isFocusableInTouchMode = true
                    }
                }
            }

            // Default focus on TV
            if (isLayout(TV)) {
                settingsGeneral.requestFocus()
            }
        }

        val appVersion = BuildConfig.VERSION_NAME
        val commitHash = activity?.currentCommitHash() ?: ""
        val buildTimestamp = SimpleDateFormat.getDateTimeInstance(DateFormat.LONG, DateFormat.MEDIUM,
            Locale.getDefault()
        ).apply { timeZone = TimeZone.getTimeZone("UTC")
        }.format(Date(BuildConfig.BUILD_DATE)).replace("UTC", "")

        binding.appVersion.text = appVersion
        binding.buildDate.text = buildTimestamp
        binding.commitHash.text = commitHash
        binding.appVersionInfo.setOnLongClickListener {
            clipboardHelper(txt(R.string.extension_version), "$appVersion $commitHash $buildTimestamp")
            true
        }
    }
}
