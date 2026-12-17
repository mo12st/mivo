/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.settings

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.integerArrayResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import androidx.fragment.app.FragmentActivity
import androidx.preference.PreferenceManager
import com.mira.app.BuildConfig
import com.mira.app.R
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.AllLanguagesName
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.CommonActivity
import com.lagradost.cloudstream3.CommonActivity.activity
import com.lagradost.cloudstream3.CommonActivity.showToast
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.UnsafeSSL
import com.lagradost.cloudstream3.app
import com.lagradost.cloudstream3.insecureApp
import com.lagradost.cloudstream3.mvvm.logError
import com.lagradost.cloudstream3.network.initClient
import com.lagradost.cloudstream3.services.BackupWorkManager
import com.lagradost.cloudstream3.ui.mira.MiraAppIcon
import com.lagradost.cloudstream3.ui.mira.MiraAvatar
import com.lagradost.cloudstream3.ui.mira.MiraGemMark
import com.lagradost.cloudstream3.ui.mira.MiraColors
import com.lagradost.cloudstream3.ui.mira.MiraContentFilter
import com.lagradost.cloudstream3.ui.mira.MiraPillButton
import com.lagradost.cloudstream3.ui.mira.MiraShape
import com.lagradost.cloudstream3.ui.mira.MiraSpace
import com.lagradost.cloudstream3.ui.mira.MiraText
import com.lagradost.cloudstream3.ui.mira.MiraType
import com.lagradost.cloudstream3.ui.settings.Globals.updateTv
import com.lagradost.cloudstream3.ui.settings.SettingsFragmentScreen.launchSafe
import com.lagradost.cloudstream3.ui.settings.SettingsProvidersScreen.toStringRes
import com.lagradost.cloudstream3.utils.BackupUtils
import com.lagradost.cloudstream3.utils.BackupUtils.restorePrompt
import com.lagradost.cloudstream3.utils.BatteryOptimizationChecker.isAppRestricted
import com.lagradost.cloudstream3.utils.BatteryOptimizationChecker.showRequestIgnoreBatteryOptDialog
import com.lagradost.cloudstream3.utils.BiometricAuthenticator.authCallback
import com.lagradost.cloudstream3.utils.BiometricAuthenticator.biometricPrompt
import com.lagradost.cloudstream3.utils.BiometricAuthenticator.deviceHasPasswordPinLock
import com.lagradost.cloudstream3.utils.BiometricAuthenticator.promptInfo
import com.lagradost.cloudstream3.utils.BiometricAuthenticator.startBiometricAuthentication
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.lagradost.cloudstream3.utils.GitInfo.currentCommitHash
import com.lagradost.cloudstream3.utils.InAppUpdater.checkForMiraUpdateNow
import com.lagradost.cloudstream3.utils.SubtitleHelper.fromTagToLanguageName
import com.lagradost.cloudstream3.utils.SubtitleHelper.getNameNextToFlagEmoji
import com.lagradost.cloudstream3.utils.UIHelper.clipboardHelper
import com.lagradost.cloudstream3.utils.UIHelper.navigate
import com.lagradost.cloudstream3.utils.txt
import com.lagradost.safefile.SafeFile
import com.mihon.common.preference.PreferenceData
import com.mihon.presentation.settings.collectAsState
import com.mira.shared.AppSettings
import com.mira.shared.SoftwareDecoding
import com.mira.shared.rememberAppSettings

/** One real control in the center. [id] doubles as an English search keyword. */
private data class CenterRow(
    val id: String,
    val title: String,
    val description: String? = null,
    /** Whole-row entry action for navigation rows (same destination as the chevron). */
    val onClick: (() -> Unit)? = null,
    val content: @Composable () -> Unit,
)

private data class CenterSection(
    val id: String,
    val title: String,
    val glyph: Int,
    val rows: List<CenterRow>,
)

/**
 * The Mivo Settings Center (phone). Searchable categorized sections; every control writes the
 * same preference the stock screens write (via [AppSettings] / [MiraContentFilter]), so nothing
 * here is a placeholder and nothing changes meaning for the rest of the app. Sections with no
 * real backing preference on Android (e.g. keyboard remapping, notification channels) are not
 * faked: Controls carries the real seek/remote amounts, Notifications the real update alerts.
 */
@Composable
fun MivoSettingsCenter() {
    val context = LocalContext.current
    val settings = rememberAppSettings()
    var query by remember { mutableStateOf("") }
    var selectedSection by remember { mutableStateOf<String?>(null) }

    val accountFlow by DataStoreHelper.selectedAccountNumberFlow.collectAsState()
    val account = remember(accountFlow) {
        DataStoreHelper.getCurrentAccount() ?: DataStoreHelper.getDefaultAccount(context)
    }

    // Folder pickers: same contract + same prefs as the stock general/updates screens.
    val downloadFolderPicker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
            if (uri == null) return@rememberLauncherForActivityResult
            try {
                val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                context.contentResolver.takePersistableUriPermission(uri, flags)
                val visual = SafeFile.fromUri(context, uri)?.filePath() ?: uri.toString()
                settings.general.downloadPath.set(uri.toString())
                settings.general.downloadPathVisual.set(visual)
            } catch (t: Throwable) {
                logError(t)
            }
        }
    val backupFolderPicker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
            if (uri == null) return@rememberLauncherForActivityResult
            try {
                val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                context.contentResolver.takePersistableUriPermission(uri, flags)
                val visual = SafeFile.fromUri(context, uri)?.filePath() ?: uri.toString()
                settings.backup.path.set(uri.toString())
                settings.backup.visualPath.set(visual)
            } catch (t: Throwable) {
                logError(t)
            }
        }

    var showBatteryDialog by remember { mutableStateOf(false) }
    if (showBatteryDialog) {
        AlertDialog(
            onDismissRequest = { showBatteryDialog = false },
            containerColor = MiraColors.Elevated,
            shape = RoundedCornerShape(18.dp),
            title = { MiraText(stringResource(R.string.mivo_set_battery), style = MiraType.CardTitle) },
            text = {
                MiraText(
                    stringResource(R.string.mivo_set_battery_desc),
                    style = MiraType.Body,
                    color = MiraColors.Muted,
                )
            },
            confirmButton = {
                MiraPillButton(text = stringResource(R.string.ok), onClick = {
                    showBatteryDialog = false
                    context.showRequestIgnoreBatteryOptDialog()
                })
            },
            dismissButton = {
                MiraPillButton(text = stringResource(R.string.cancel), filled = false, onClick = {
                    showBatteryDialog = false
                    settings.general.batterOptimization.set(false)
                })
            },
        )
    }

    var showLogcat by remember { mutableStateOf(false) }
    if (showLogcat) {
        com.lagradost.cloudstream3.ui.settings.logcat.LogcatDialog { showLogcat = false }
    }

    val sections = buildSections(
        settings = settings,
        onPickDownloadFolder = { downloadFolderPicker.launchSafe(Uri.EMPTY) },
        onPickBackupFolder = { backupFolderPicker.launchSafe(Uri.EMPTY) },
        onBattery = {
            if (isAppRestricted(context)) showBatteryDialog = true
            else showToast(R.string.mivo_set_battery_ok)
        },
        onLogcat = { showLogcat = true },
    )

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiraColors.Obsidian)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = MiraSpace.Screen),
        verticalArrangement = Arrangement.spacedBy(MiraSpace.CardGap),
    ) {
        Spacer(Modifier.height(20.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            MiraText(
                text = stringResource(R.string.settings_title),
                style = MiraType.Screen,
                color = MiraColors.Ivory,
            )
            MiraGemMark(width = 76.dp)
        }
        MiraText(
            text = stringResource(R.string.settings_subtitle),
            style = MiraType.Body,
            color = MiraColors.Muted,
        )
        Spacer(Modifier.height(2.dp))
        SearchField(query = query, onQuery = { query = it })

        val trimmed = query.trim()
        when {
            trimmed.isNotEmpty() -> {
                val matches = sections.map { section ->
                    section to section.rows.filter { row ->
                        row.title.contains(trimmed, ignoreCase = true) ||
                            (row.description?.contains(trimmed, ignoreCase = true) == true) ||
                            section.title.contains(trimmed, ignoreCase = true) ||
                            row.id.contains(trimmed, ignoreCase = true)
                    }
                }.filter { it.second.isNotEmpty() }
                if (matches.isEmpty()) {
                    MiraText(
                        text = stringResource(R.string.mivo_set_no_results),
                        style = MiraType.Body,
                        color = MiraColors.Muted,
                        modifier = Modifier.padding(vertical = 16.dp),
                    )
                } else {
                    matches.forEach { (section, rows) ->
                        SectionHeading(section.title)
                        RowsCard(rows)
                    }
                }
            }

            selectedSection == null -> {
                ProfileCard(
                    name = account.name,
                    onClick = {
                        activity?.navigate(
                            R.id.accountSelectActivity,
                            Bundle().apply { putBoolean("isFromMainActivity", true) },
                        )
                    },
                )
                sections.forEach { section ->
                    SectionCard(section = section, onClick = { selectedSection = section.id })
                }
                MiraText(
                    text = BuildConfig.VERSION_NAME,
                    style = MiraType.Label,
                    color = MiraColors.Muted,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }

            else -> {
                val section = sections.firstOrNull { it.id == selectedSection }
                if (section == null) {
                    selectedSection = null
                } else {
                    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
                    Row(
                        modifier = Modifier
                            .clip(MiraShape.Pill)
                            .background(MiraColors.Graphite)
                            .border(1.dp, MiraColors.Line, MiraShape.Pill)
                            .clickable { selectedSection = null }
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_set_chevron),
                            contentDescription = null,
                            tint = MiraColors.Muted,
                            modifier = Modifier
                                .size(16.dp)
                                // Glyph points to inline-end (forward);
                                // back is the opposite direction.
                                .scale(scaleX = if (rtl) -1f else 1f, scaleY = 1f),
                        )
                        Spacer(Modifier.width(6.dp))
                        MiraText(
                            text = stringResource(R.string.settings_title),
                            style = MiraType.Body,
                            color = MiraColors.Muted,
                        )
                    }
                    SectionHeading(section.title)
                    RowsCard(section.rows)
                }
            }
        }
        Spacer(Modifier.height(MiraSpace.Bottom))
    }
}

@Composable
private fun buildSections(
    settings: AppSettings,
    onPickDownloadFolder: () -> Unit,
    onPickBackupFolder: () -> Unit,
    onBattery: () -> Unit,
    onLogcat: () -> Unit,
): List<CenterSection> {
    val context = LocalContext.current
    fun nav(id: Int) {
        activity?.navigate(id, Bundle())
    }

    // --- General ---
    val prefs = remember { PreferenceManager.getDefaultSharedPreferences(context) }
    var languageTag by remember { mutableStateOf(getCurrentLocale(context)) }
    // Read the pref key through composition so lint's LocalContextGetResourceValueCall
    // check is satisfied and the value follows a Configuration change.
    val localeKey = stringResource(R.string.locale_key)
    val general = CenterSection(
        id = "general",
        title = stringResource(R.string.mivo_set_sec_general),
        glyph = R.drawable.ic_set_about,
        rows = listOf(
            CenterRow(
                id = "language locale",
                title = stringResource(R.string.settings_language_title),
                description = stringResource(R.string.settings_language_desc),
            ) {
                Segmented(
                    options = listOf(
                        stringResource(R.string.settings_language_arabic),
                        stringResource(R.string.settings_language_english),
                    ),
                    selected = if (languageTag.startsWith("ar")) 0 else 1,
                    onSelect = { index ->
                        val tag = if (index == 0) "arz" else "en"
                        languageTag = tag
                        prefs.edit { putString(localeKey, tag) }
                        CommonActivity.setLocale(activity, tag)
                        activity?.recreate()
                    },
                )
            },
            switchRow(settings.ui.advancedSearch, R.string.mivo_set_advanced_search, R.string.mivo_set_advanced_search_desc),
            switchRow(settings.ui.searchSuggestions, R.string.mivo_set_search_suggestions, R.string.mivo_set_search_suggestions_desc),
            navRow("redo setup", R.string.mivo_set_redo_setup, R.string.mivo_set_redo_setup_desc) {
                nav(R.id.navigation_setup_language)
            },
        ),
    )

    // --- Appearance ---
    val layoutChoices = intArrayOf(0, -1, 1) // phone, auto, tv (same values as stock)
    val layoutValue by settings.ui.layout.collectAsState()
    val posterChoices = intArrayOf(0, 7, 15) // small, medium, large on the 0..15 scale
    val posterValue by settings.ui.posterSize.collectAsState()
    var appIcon by remember { mutableStateOf(MiraAppIcon.current(context)) }
    val appearance = CenterSection(
        id = "appearance",
        title = stringResource(R.string.mivo_set_sec_appearance),
        glyph = R.drawable.ic_set_about,
        rows = listOf(
            CenterRow(
                id = "app icon gem launcher",
                title = stringResource(R.string.mivo_set_app_icon),
                description = stringResource(R.string.mivo_set_app_icon_desc),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    MiraAppIcon.choices.forEach { choice ->
                        val selected = appIcon == choice.id
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier.clickable {
                                MiraAppIcon.select(context, choice.id)
                                appIcon = choice.id
                            },
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(52.dp)
                                    .clip(RoundedCornerShape(14.dp))
                                    .background(
                                        if (selected) MiraColors.RedSoft
                                        else MiraColors.Graphite
                                    )
                                    .border(
                                        width = if (selected) 2.dp else 1.dp,
                                        color = if (selected) MiraColors.Red else MiraColors.Line,
                                        shape = RoundedCornerShape(14.dp),
                                    ),
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(
                                    painter = painterResource(choice.foreground),
                                    contentDescription = stringResource(choice.label),
                                    tint = Color.Unspecified,
                                    modifier = Modifier.size(44.dp),
                                )
                            }
                            Spacer(Modifier.height(4.dp))
                            MiraText(
                                text = stringResource(choice.label),
                                style = MiraType.Label,
                                color = if (selected) MiraColors.Ivory else MiraColors.Muted,
                            )
                        }
                    }
                }
            },
            CenterRow(
                id = "layout phone tv",
                title = stringResource(R.string.settings_layout_title),
                description = stringResource(R.string.settings_layout_desc),
            ) {
                Segmented(
                    options = listOf(
                        stringResource(R.string.settings_layout_phone),
                        stringResource(R.string.settings_layout_auto),
                        stringResource(R.string.settings_layout_tv),
                    ),
                    selected = layoutChoices.indexOf(layoutValue).let { if (it < 0) 1 else it },
                    onSelect = { index ->
                        settings.ui.layout.set(layoutChoices[index])
                        activity?.updateTv()
                        activity?.recreate()
                    },
                )
            },
            CenterRow(
                id = "poster size",
                title = stringResource(R.string.settings_poster_title),
                description = stringResource(R.string.settings_poster_desc),
            ) {
                Segmented(
                    options = listOf(
                        stringResource(R.string.settings_poster_small),
                        stringResource(R.string.settings_poster_medium),
                        stringResource(R.string.settings_poster_large),
                    ),
                    selected = posterChoices.indexOf(posterValue).let { if (it < 0) 0 else it },
                    onSelect = { index -> settings.ui.posterSize.set(posterChoices[index]) },
                )
            },
            switchRow(settings.ui.hideWeakTitles, R.string.settings_weak_title, R.string.settings_weak_desc),
            switchRow(settings.ui.posterShowRating, R.string.mivo_set_poster_rating),
            switchRow(settings.ui.posterShowTitle, R.string.mivo_set_poster_title),
            switchRow(settings.ui.posterShowEpisode, R.string.mivo_set_poster_episode),
            switchRow(settings.ui.posterShowHd, R.string.mivo_set_poster_hd),
            switchRow(settings.ui.bottomTitle, R.string.mivo_set_bottom_title, R.string.mivo_set_bottom_title_desc),
            switchRow(settings.ui.trailersEnabled, R.string.mivo_set_trailers, R.string.mivo_set_trailers_desc),
            switchRow(settings.ui.castEnabled, R.string.mivo_set_cast, R.string.mivo_set_cast_desc),
            switchRow(settings.ui.fillersEnabled, R.string.mivo_set_fillers, R.string.mivo_set_fillers_desc),
        ),
    )

    // --- Playback ---
    val playback = CenterSection(
        id = "playback",
        title = stringResource(R.string.mivo_set_sec_playback),
        glyph = R.drawable.ic_set_play,
        rows = listOf(
            switchRow(settings.player.autoPlayEnabled, R.string.mivo_set_autoplay),
            switchRow(settings.player.skipOpEnabled, R.string.mivo_set_skip_intro, R.string.mivo_set_skip_intro_desc),
            switchRow(settings.player.startPaused, R.string.mivo_set_start_paused, R.string.mivo_set_start_paused_desc),
            switchRow(settings.player.episodeSync, R.string.mivo_set_episode_sync, R.string.mivo_set_episode_sync_desc),
            switchRow(settings.player.speedEnabled, R.string.mivo_set_speed, R.string.mivo_set_speed_desc),
            switchRow(settings.player.compressorEnabled, R.string.mivo_set_compressor, R.string.mivo_set_compressor_desc),
            switchRow(settings.player.pipEnabled, R.string.mivo_set_pip, R.string.mivo_set_pip_desc),
            switchRow(settings.player.resizeEnabled, R.string.mivo_set_resize, R.string.mivo_set_resize_desc),
            switchRow(settings.player.autoRotateEnabled, R.string.mivo_set_auto_rotate),
        ),
    )

    // --- Player ---
    val player = CenterSection(
        id = "player",
        title = stringResource(R.string.mivo_set_sec_player),
        glyph = R.drawable.ic_set_play,
        rows = listOf(
            switchRow(settings.player.previewBarEnabled, R.string.mivo_set_preview_bar, R.string.mivo_set_preview_bar_desc),
            switchRow(settings.player.swipeHorizontalEnabled, R.string.mivo_set_swipe_seek, R.string.mivo_set_swipe_seek_desc),
            switchRow(settings.player.swipeVerticalEnabled, R.string.mivo_set_swipe_change, R.string.mivo_set_swipe_change_desc),
            switchRow(settings.player.doubleTapToSeekEnabled, R.string.mivo_set_double_tap_seek),
            switchRow(settings.player.doubleTapToPauseEnabled, R.string.mivo_set_double_tap_pause),
            switchRow(settings.player.rotateButtonEnabled, R.string.mivo_set_rotate_button, R.string.mivo_set_rotate_button_desc),
            switchRow(settings.player.extraBrightnessEnabled, R.string.mivo_set_extra_brightness, R.string.mivo_set_extra_brightness_desc),
            switchRow(settings.player.showResolution, R.string.mivo_set_show_resolution, R.string.mivo_set_show_resolution_desc),
            switchRow(settings.player.showMediaInfo, R.string.mivo_set_show_media_info),
            switchRow(settings.player.hidePlayerControlNames, R.string.mivo_set_hide_control_names),
            navRow("subtitles", R.string.mivo_set_subtitles, R.string.mivo_set_subtitles_desc) {
                nav(R.id.navigation_subtitles)
            },
        ),
    )

    // --- Downloads ---
    val downloadPathVisual by settings.general.downloadPathVisual.collectAsState()
    val downloads = CenterSection(
        id = "downloads",
        title = stringResource(R.string.mivo_set_sec_downloads),
        glyph = R.drawable.ic_set_downloads,
        rows = listOf(
            CenterRow(
                id = "download folder path",
                title = stringResource(R.string.mivo_set_download_path),
                description = downloadPathVisual.ifBlank {
                    stringResource(R.string.mivo_set_download_path_desc)
                },
            ) { ChevronButton(onPickDownloadFolder) },
            stepperRow(settings.general.parallelDownloads, R.string.mivo_set_parallel_downloads, 1..10),
            stepperRow(settings.general.concurrentConnections, R.string.mivo_set_concurrent, 1..10),
            navRow("battery optimisation", R.string.mivo_set_battery, R.string.mivo_set_battery_desc, onClick = onBattery),
            navRow("my downloads", R.string.mivo_set_open_downloads, R.string.mivo_set_open_downloads_desc) {
                nav(R.id.navigation_downloads)
            },
        ),
    )

    // --- Keyboard & Controls: the real seek amounts; there is no key-remapping pref on Android. ---
    val seconds = stringResource(R.string.mivo_set_seconds)
    val controls = CenterSection(
        id = "controls keyboard remote",
        title = stringResource(R.string.mivo_set_sec_controls),
        glyph = R.drawable.ic_set_play,
        rows = listOf(
            stepperRow(settings.player.doubleTapTime, R.string.mivo_set_double_tap_time, 5..60, step = 5, unit = seconds),
            stepperRow(settings.player.tvSeekOnTime, R.string.mivo_set_tv_seek_on, 5..60, step = 5, unit = seconds),
            stepperRow(settings.player.tvSeekOffTime, R.string.mivo_set_tv_seek_off, 5..60, step = 5, unit = seconds),
        ),
    )

    // --- Library & Data ---
    val backupPathVisual by settings.backup.visualPath.collectAsState()
    val library = CenterSection(
        id = "library data backup",
        title = stringResource(R.string.mivo_set_sec_library),
        glyph = R.drawable.ic_set_accounts,
        rows = listOf(
            switchRow(settings.ui.randomButtonEnabled, R.string.mivo_set_random, R.string.mivo_set_random_desc),
            navRow("backup now", R.string.mivo_set_backup_now, R.string.mivo_set_backup_now_desc) {
                BackupUtils.backup(activity)
            },
            navRow("restore backup", R.string.mivo_set_restore) {
                activity?.restorePrompt()
            },
            choiceRow(
                preference = settings.backup.frequency,
                titleRes = R.string.mivo_set_backup_freq,
                entries = integerArrayResource(R.array.periodic_work_values).toList()
                    .zip(stringArrayResource(R.array.periodic_work_names).toList()),
                onChosen = { value ->
                    BackupWorkManager.enqueuePeriodicWork(CloudStreamApp.context, value.toLong())
                },
            ),
            CenterRow(
                id = "backup folder path",
                title = stringResource(R.string.mivo_set_backup_path),
                description = backupPathVisual.ifBlank {
                    stringResource(R.string.mivo_set_backup_path_desc)
                },
            ) { ChevronButton(onPickBackupFolder) },
        ),
    )

    // --- Network & Extensions ---
    val extensionLanguages by settings.provider.extensionLanguages.collectAsState()
    val preferredMedia by settings.provider.preferredMedia.collectAsState()
    val languages = remember {
        APIHolder.apis.withLock { APIHolder.apis.map { it.lang }.distinct() }
            .sortedBy { fromTagToLanguageName(it) ?: it }
    }
    val allLanguagesLabel = stringResource(R.string.mivo_set_all_languages)
    val mediaEntries = TvType.entries
        .filter { it != TvType.AnimeMovie }
        .associate { it.ordinal.toString() to stringResource(it.toStringRes()) }
    val network = CenterSection(
        id = "network extensions dns",
        title = stringResource(R.string.mivo_set_sec_network),
        glyph = R.drawable.ic_set_sources,
        rows = listOf(
            navRow("extensions repositories", R.string.mivo_set_extensions, R.string.mivo_set_extensions_desc) {
                nav(R.id.action_navigation_global_to_navigation_settings_extensions)
            },
            navRow("playback priority providers", R.string.mivo_set_providers, R.string.mivo_set_providers_desc) {
                nav(R.id.action_navigation_global_to_navigation_settings_providers)
            },
            choiceRow(
                preference = settings.general.dns,
                titleRes = R.string.mivo_set_dns,
                descriptionRes = R.string.mivo_set_dns_desc,
                entries = integerArrayResource(R.array.dns_pref_values).toList()
                    .zip(stringArrayResource(R.array.dns_pref).toList()),
                onChosen = {
                    // Value is already set by choiceRow before this runs, as initClient reads it.
                    CloudStreamApp.context?.let { ctx ->
                        app.initClient(ctx, ignoreSSL = false)
                        @OptIn(UnsafeSSL::class)
                        insecureApp.initClient(ctx, ignoreSSL = true)
                    }
                },
            ),
            switchRow(settings.general.jsdelivrProxy, R.string.mivo_set_jsdelivr, R.string.mivo_set_jsdelivr_desc),
            CenterRow(
                id = "extension languages",
                title = stringResource(R.string.mivo_set_ext_languages),
                description = stringResource(R.string.mivo_set_ext_languages_desc),
            ) {
                MultiChoiceButton(
                    entries = mapOf(AllLanguagesName to allLanguagesLabel) +
                        languages.associateWith { getNameNextToFlagEmoji(it) ?: it },
                    selected = extensionLanguages,
                    onApply = { settings.provider.extensionLanguages.set(it) },
                )
            },
            CenterRow(
                id = "preferred media types",
                title = stringResource(R.string.mivo_set_preferred_media),
                description = stringResource(R.string.mivo_set_preferred_media_desc),
            ) {
                MultiChoiceButton(
                    entries = mediaEntries,
                    selected = preferredMedia,
                    onApply = { diff ->
                        // Movie and AnimeMovie move together, exactly as the stock screen does.
                        if (diff.contains(TvType.Movie.ordinal.toString())) {
                            settings.provider.preferredMedia.set(diff + TvType.AnimeMovie.ordinal.toString())
                        } else {
                            settings.provider.preferredMedia.set(diff - TvType.AnimeMovie.ordinal.toString())
                        }
                    },
                )
            },
            switchRow(settings.provider.enableNsfwOnProviders, R.string.mivo_set_nsfw_providers, R.string.mivo_set_nsfw_providers_desc),
        ),
    )

    // --- Notifications: only the real update alerts exist as prefs. ---
    val notifications = CenterSection(
        id = "notifications updates alerts",
        title = stringResource(R.string.mivo_set_sec_notifications),
        glyph = R.drawable.ic_set_check,
        rows = listOf(
            switchRow(settings.updates.showAppUpdates, R.string.mivo_set_update_alerts, R.string.mivo_set_update_alerts_desc),
            switchRow(settings.plugins.autoUpdate, R.string.mivo_set_plugin_updates, R.string.mivo_set_plugin_updates_desc),
        ),
    )

    // --- Privacy & Security ---
    var filterOn by remember { mutableStateOf(MiraContentFilter.isEnabled(context)) }
    var filterWords by remember { mutableStateOf(MiraContentFilter.words(context)) }
    val hasSecurity = remember(context) {
        try {
            deviceHasPasswordPinLock(context)
        } catch (_: Throwable) {
            false
        }
    }
    val biometrics by settings.security.biometrics.collectAsState()
    val privacyRows = mutableListOf(
        CenterRow(
            id = "content filter",
            title = stringResource(R.string.settings_filter_title),
            description = stringResource(R.string.settings_filter_desc),
        ) {
            ContentFilterControl(
                enabled = filterOn,
                words = filterWords,
                onEnabled = { value ->
                    filterOn = value
                    MiraContentFilter.setEnabled(context, value)
                },
                onAddWord = { word ->
                    MiraContentFilter.addWord(context, word)
                    filterWords = MiraContentFilter.words(context)
                },
                onRemoveWord = { word ->
                    MiraContentFilter.removeWord(context, word)
                    filterWords = MiraContentFilter.words(context)
                },
            )
        },
        switchRow(settings.security.skipAccountSelection, R.string.mivo_set_skip_account, R.string.mivo_set_skip_account_desc),
        navRow("accounts sync", R.string.mivo_set_accounts, R.string.mivo_set_accounts_desc) {
            nav(R.id.action_navigation_global_to_navigation_settings_account)
        },
    )
    if (hasSecurity) {
        // Same auth flow as the stock account screen: the pref only flips after authentication
        // (SettingsAccountScreen is the callback), never directly from the switch.
        privacyRows.add(
            1,
            CenterRow(
                id = "biometrics lock fingerprint",
                title = stringResource(R.string.mivo_set_biometrics),
                description = stringResource(R.string.mivo_set_biometrics_desc),
            ) {
                MivoSwitch(checked = biometrics, onCheckedChange = {
                    val fragmentActivity = activity as? FragmentActivity
                        ?: return@MivoSwitch
                    if (deviceHasPasswordPinLock(fragmentActivity)) {
                        startBiometricAuthentication(
                            fragmentActivity,
                            R.string.biometric_authentication_title,
                            false,
                        )
                        promptInfo?.let {
                            authCallback = SettingsAccountScreen
                            biometricPrompt?.authenticate(it)
                        }
                    }
                })
            },
        )
    }
    val privacy = CenterSection(
        id = "privacy security",
        title = stringResource(R.string.mivo_set_sec_privacy),
        glyph = R.drawable.ic_set_accounts,
        rows = privacyRows,
    )

    // --- Advanced ---
    val decodingEntries = listOf(
        SoftwareDecoding.Automatic to stringResource(R.string.mivo_set_decode_auto),
        SoftwareDecoding.Hardware to stringResource(R.string.mivo_set_decode_hw),
        SoftwareDecoding.SoftwareThenHardware to stringResource(R.string.mivo_set_decode_sw_hw),
        SoftwareDecoding.HardwareThenSoftware to stringResource(R.string.mivo_set_decode_hw_sw),
    )
    val advanced = CenterSection(
        id = "advanced buffer decoding",
        title = stringResource(R.string.mivo_set_sec_advanced),
        glyph = R.drawable.ic_set_about,
        rows = listOf(
            choiceRow(
                preference = settings.player.bufferTimeSec,
                titleRes = R.string.mivo_set_buffer_time,
                entries = integerArrayResource(R.array.video_buffer_length_values).toList()
                    .zip(stringArrayResource(R.array.video_buffer_length_names).toList()),
            ),
            choiceRow(
                preference = settings.player.bufferDiskMB,
                titleRes = R.string.mivo_set_buffer_disk,
                entries = integerArrayResource(R.array.video_buffer_size_values).toList()
                    .zip(stringArrayResource(R.array.video_buffer_size_names).toList()),
            ),
            choiceRow(
                preference = settings.player.bufferRamMB,
                titleRes = R.string.mivo_set_buffer_ram,
                entries = integerArrayResource(R.array.video_buffer_size_values).toList()
                    .zip(stringArrayResource(R.array.video_buffer_size_names).toList()),
            ),
            switchRow(settings.player.tunneledPlayback, R.string.mivo_set_tunneled, R.string.mivo_set_tunneled_desc),
            enumChoiceRow(settings.player.videoSoftwareDecoding, R.string.mivo_set_decoding_video, decodingEntries),
            enumChoiceRow(settings.player.audioSoftwareDecoding, R.string.mivo_set_decoding_audio, decodingEntries),
            choiceRow(
                preference = settings.updates.apkInstaller,
                titleRes = R.string.mivo_set_apk_installer,
                entries = integerArrayResource(R.array.apk_installer_values).toList()
                    .zip(stringArrayResource(R.array.apk_installer_pref).toList()),
            ),
            navRow("test extensions", R.string.mivo_set_test_extensions, R.string.mivo_set_test_extensions_desc) {
                nav(R.id.navigation_test_providers)
            },
            navRow("logs logcat", R.string.mivo_set_logcat, R.string.mivo_set_logcat_desc, onClick = onLogcat),
        ),
    )

    // --- About ---
    val commit = remember { activity?.currentCommitHash() ?: "" }
    val about = CenterSection(
        id = "about version legal",
        title = stringResource(R.string.mivo_set_sec_about),
        glyph = R.drawable.ic_set_about,
        rows = listOf(
            CenterRow(
                id = "version build",
                title = stringResource(R.string.mivo_set_version),
                description = listOf(BuildConfig.VERSION_NAME, commit.take(8))
                    .filter { it.isNotBlank() }.joinToString(" · "),
            ) {
                ChevronButton {
                    clipboardHelper(
                        txt(R.string.extension_version),
                        "${BuildConfig.VERSION_NAME} $commit",
                    )
                }
            },
            navRow("check update", R.string.mivo_set_check_update) {
                activity?.checkForMiraUpdateNow()
            },
            navRow("project github", R.string.mivo_set_github, description = "github.com/mo12st/mivo") {
                CloudStreamApp.openBrowser("https://github.com/mo12st/mivo")
            },
            CenterRow(
                id = "legal gpl license",
                title = stringResource(R.string.settings_group_about),
                description = stringResource(R.string.mivo_set_legal),
            ) { },
        ),
    )

    return listOf(
        general, appearance, playback, player, downloads, controls,
        library, network, notifications, privacy, advanced, about,
    )
}

// --- Row factories: each binds straight to the real preference. ---

@Composable
private fun switchRow(
    preference: PreferenceData<Boolean>,
    titleRes: Int,
    descriptionRes: Int? = null,
): CenterRow {
    val value by preference.collectAsState()
    return CenterRow(
        id = preference.key(),
        title = stringResource(titleRes),
        description = descriptionRes?.let { stringResource(it) },
    ) {
        MivoSwitch(checked = value, onCheckedChange = { preference.set(it) })
    }
}

@Composable
private fun stepperRow(
    preference: PreferenceData<Int>,
    titleRes: Int,
    range: IntRange,
    step: Int = 1,
    unit: String? = null,
): CenterRow {
    val value by preference.collectAsState()
    return CenterRow(
        id = preference.key(),
        title = stringResource(titleRes),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            StepButton(text = "−") {
                preference.set((value - step).coerceIn(range.first, range.last))
            }
            MiraText(
                text = if (unit == null) "$value" else "$value $unit",
                style = MiraType.Body,
                color = MiraColors.Ivory,
                modifier = Modifier.padding(horizontal = 10.dp),
            )
            StepButton(text = "+") {
                preference.set((value + step).coerceIn(range.first, range.last))
            }
        }
    }
}

@Composable
private fun choiceRow(
    preference: PreferenceData<Int>,
    titleRes: Int,
    descriptionRes: Int? = null,
    entries: List<Pair<Int, String>>,
    onChosen: (Int) -> Unit = {},
): CenterRow {
    val value by preference.collectAsState()
    val currentLabel = entries.firstOrNull { it.first == value }?.second ?: value.toString()
    return CenterRow(
        id = preference.key(),
        title = stringResource(titleRes),
        description = descriptionRes?.let { stringResource(it) },
    ) {
        ChoiceButton(currentLabel = currentLabel, entries = entries, selected = value) { chosen ->
            preference.set(chosen)
            onChosen(chosen)
        }
    }
}

@Composable
private fun enumChoiceRow(
    preference: PreferenceData<SoftwareDecoding>,
    titleRes: Int,
    entries: List<Pair<SoftwareDecoding, String>>,
): CenterRow {
    val value by preference.collectAsState()
    val currentLabel = entries.firstOrNull { it.first == value }?.second ?: value.name
    return CenterRow(
        id = preference.key(),
        title = stringResource(titleRes),
    ) {
        ChoiceButton(currentLabel = currentLabel, entries = entries, selected = value) { chosen ->
            preference.set(chosen)
        }
    }
}

@Composable
private fun navRow(
    id: String,
    titleRes: Int,
    descriptionRes: Int? = null,
    description: String? = null,
    onClick: () -> Unit,
): CenterRow = CenterRow(
    id = id,
    title = stringResource(titleRes),
    description = description ?: descriptionRes?.let { stringResource(it) },
    onClick = onClick,
) { ChevronButton(onClick) }

// --- Pieces ---

@Composable
private fun SearchField(query: String, onQuery: (String) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(48.dp)
            .background(MiraColors.Graphite, MiraShape.Input)
            .border(1.dp, MiraColors.Line, MiraShape.Input)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            painter = painterResource(R.drawable.search_icon),
            contentDescription = null,
            tint = MiraColors.Muted,
            modifier = Modifier.size(18.dp),
        )
        Spacer(Modifier.width(10.dp))
        Box(Modifier.weight(1f)) {
            BasicTextField(
                value = query,
                onValueChange = onQuery,
                singleLine = true,
                textStyle = MiraType.Body,
                cursorBrush = SolidColor(MiraColors.Red),
                modifier = Modifier.fillMaxWidth(),
            )
            if (query.isBlank()) {
                MiraText(
                    text = stringResource(R.string.mivo_set_search_hint),
                    style = MiraType.Body,
                    color = MiraColors.Muted,
                )
            }
        }
        if (query.isNotEmpty()) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_close_24),
                contentDescription = null,
                tint = MiraColors.Muted,
                modifier = Modifier.size(16.dp).clickable { onQuery("") },
            )
        }
    }
}

@Composable
private fun ProfileCard(name: String, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(MiraShape.Card)
            .background(
                Brush.linearGradient(
                    listOf(MiraColors.Graphite, MiraColors.Bg2, MiraColors.Crimson)
                )
            )
            .border(1.dp, MiraColors.Line, MiraShape.Card)
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        MiraAvatar(initial = name.trim().take(1).uppercase(), size = 52.dp)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            MiraText(name, style = MiraType.CardTitle, color = MiraColors.Ivory)
            MiraText(
                text = stringResource(R.string.mivo_set_profile_desc),
                style = MiraType.Label,
                color = MiraColors.Muted,
            )
        }
        Chevron()
    }
}

@Composable
private fun SectionCard(section: CenterSection, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(MiraShape.Card)
            .background(MiraColors.Bg2)
            .border(1.dp, MiraColors.Line, MiraShape.Card)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Desktop .snav: the section glyph sits red on a graphite tile.
        Box(
            modifier = Modifier
                .size(38.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(MiraColors.Graphite)
                .border(1.dp, MiraColors.Line, RoundedCornerShape(10.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(section.glyph),
                contentDescription = null,
                tint = MiraColors.Red,
                modifier = Modifier.size(20.dp),
            )
        }
        Spacer(Modifier.width(13.dp))
        MiraText(
            text = section.title,
            style = MiraType.CardTitle,
            color = MiraColors.Ivory,
            modifier = Modifier.weight(1f),
        )
        Box(
            modifier = Modifier
                .clip(MiraShape.Pill)
                .background(MiraColors.Graphite)
                .padding(horizontal = 8.dp, vertical = 2.dp)
        ) {
            MiraText(
                text = section.rows.size.toString(),
                style = MiraType.Label,
                color = MiraColors.Muted,
            )
        }
        Spacer(Modifier.width(8.dp))
        Chevron()
    }
}

@Composable
private fun SectionHeading(title: String) {
    MiraText(
        text = title,
        style = MiraType.Section,
        color = MiraColors.Ivory,
        modifier = Modifier.padding(top = 14.dp, bottom = 2.dp),
    )
}

@Composable
private fun RowsCard(rows: List<CenterRow>) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(MiraShape.Card)
            .background(MiraColors.Bg2)
            .border(1.dp, MiraColors.Line, MiraShape.Card)
            .padding(horizontal = 18.dp, vertical = 4.dp),
    ) {
        rows.forEachIndexed { index, row ->
            if (index > 0) {
                Box(
                    Modifier.fillMaxWidth().height(1.dp).background(MiraColors.Line),
                )
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .then(
                        row.onClick?.let { rowClick ->
                            Modifier
                                .clip(RoundedCornerShape(12.dp))
                                .clickable(onClick = rowClick)
                                .padding(horizontal = 6.dp)
                        } ?: Modifier
                    )
                    .padding(vertical = 15.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    MiraText(row.title, style = MiraType.CardTitle, color = MiraColors.Ivory)
                    row.description?.let { description ->
                        Spacer(Modifier.height(2.dp))
                        MiraText(description, style = MiraType.Label, color = MiraColors.Muted)
                    }
                }
                Spacer(Modifier.width(12.dp))
                row.content()
            }
        }
    }
}

@Composable
private fun Chevron() {
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Icon(
        painter = painterResource(R.drawable.ic_set_chevron),
        contentDescription = null,
        tint = MiraColors.Muted,
        modifier = Modifier
            .size(16.dp)
            .scale(scaleX = if (rtl) 1f else -1f, scaleY = 1f),
    )
}

@Composable
private fun ChevronButton(onClick: () -> Unit) {
    // Nav rows read as Mivo entries, not stock list rows: graphite disc.
    Box(
        modifier = Modifier
            .size(34.dp)
            .clip(CircleShape)
            .background(MiraColors.Graphite)
            .border(1.dp, MiraColors.Line, CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Chevron() }
}

@Composable
private fun MivoSwitch(checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Switch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        colors = SwitchDefaults.colors(
            checkedThumbColor = Color.White,
            checkedTrackColor = MiraColors.Red,
            checkedBorderColor = Color.Transparent,
            uncheckedThumbColor = Color.White,
            uncheckedTrackColor = Color(0xFF3A3A41),
            uncheckedBorderColor = Color.Transparent,
        ),
    )
}

@Composable
private fun StepButton(text: String, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(32.dp)
            .clip(CircleShape)
            .background(MiraColors.Graphite)
            .border(1.dp, MiraColors.Line, CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        MiraText(text, style = MiraType.CardTitle, color = MiraColors.Ivory)
    }
}

@Composable
private fun Segmented(options: List<String>, selected: Int, onSelect: (Int) -> Unit) {
    Row(
        modifier = Modifier
            .background(MiraColors.Graphite, RoundedCornerShape(11.dp))
            .border(1.dp, MiraColors.Line, RoundedCornerShape(11.dp))
            .padding(3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        options.forEachIndexed { index, label ->
            val isSelected = index == selected
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(
                        if (isSelected) MiraColors.Elevated else Color.Transparent
                    )
                    .then(
                        if (isSelected) {
                            Modifier.border(1.dp, MiraColors.LineStrong, RoundedCornerShape(8.dp))
                        } else {
                            Modifier
                        }
                    )
                    .clickable { onSelect(index) }
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            ) {
                MiraText(
                    text = label,
                    style = MiraType.Button,
                    color = if (isSelected) MiraColors.Ivory else MiraColors.Muted,
                )
            }
        }
    }
}

@Composable
private fun <T> ChoiceButton(
    currentLabel: String,
    entries: List<Pair<T, String>>,
    selected: T,
    onChoose: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box(
        modifier = Modifier
            .clip(MiraShape.Input)
            .background(MiraColors.Graphite)
            .border(1.dp, MiraColors.Line, MiraShape.Input)
            .clickable { open = true }
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            MiraText(currentLabel, style = MiraType.Button, color = MiraColors.Ivory)
            Spacer(Modifier.width(6.dp))
            Chevron()
        }
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            containerColor = MiraColors.Elevated,
            shape = RoundedCornerShape(18.dp),
            title = null,
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    entries.forEach { (value, label) ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(
                                    if (value == selected) MiraColors.RedSoft
                                    else Color.Transparent
                                )
                                .clickable {
                                    onChoose(value)
                                    open = false
                                }
                                .padding(horizontal = 12.dp, vertical = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            MiraText(
                                text = label,
                                style = MiraType.Body,
                                color = MiraColors.Ivory,
                                modifier = Modifier.weight(1f),
                            )
                            if (value == selected) {
                                Icon(
                                    painter = painterResource(R.drawable.ic_baseline_check_24),
                                    contentDescription = null,
                                    tint = MiraColors.Red,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                MiraPillButton(text = stringResource(R.string.cancel), filled = false, onClick = {
                    open = false
                })
            },
        )
    }
}

@Composable
private fun MultiChoiceButton(
    entries: Map<String, String>,
    selected: Set<String>,
    onApply: (Set<String>) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    var draft by remember(selected) { mutableStateOf(selected) }
    Box(
        modifier = Modifier
            .clip(MiraShape.Input)
            .background(MiraColors.Graphite)
            .border(1.dp, MiraColors.Line, MiraShape.Input)
            .clickable {
                draft = selected
                open = true
            }
            .padding(horizontal = 12.dp, vertical = 7.dp),
    ) {
        MiraText(selected.size.toString(), style = MiraType.Button, color = MiraColors.Ivory)
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            containerColor = MiraColors.Elevated,
            shape = RoundedCornerShape(18.dp),
            title = null,
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                ) {
                    entries.forEach { (value, label) ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(
                                    if (value in draft) MiraColors.RedSoft
                                    else Color.Transparent
                                )
                                .clickable {
                                    draft = if (value in draft) draft - value else draft + value
                                }
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(
                                checked = value in draft,
                                onCheckedChange = { checked ->
                                    draft = if (checked) draft + value else draft - value
                                },
                                colors = CheckboxDefaults.colors(
                                    checkedColor = MiraColors.Red,
                                    uncheckedColor = MiraColors.Muted,
                                    checkmarkColor = MiraColors.Ivory,
                                ),
                            )
                            MiraText(label, style = MiraType.Body, color = MiraColors.Ivory)
                        }
                    }
                }
            },
            confirmButton = {
                MiraPillButton(text = stringResource(R.string.ok), onClick = {
                    onApply(draft)
                    open = false
                })
            },
            dismissButton = {
                MiraPillButton(text = stringResource(R.string.cancel), filled = false, onClick = {
                    open = false
                })
            },
        )
    }
}

@Composable
private fun ContentFilterControl(
    enabled: Boolean,
    words: List<String>,
    onEnabled: (Boolean) -> Unit,
    onAddWord: (String) -> Unit,
    onRemoveWord: (String) -> Unit,
) {
    var draft by remember { mutableStateOf("") }
    Column(horizontalAlignment = Alignment.End) {
        MivoSwitch(checked = enabled, onCheckedChange = onEnabled)
        if (enabled) {
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .width(130.dp)
                        .background(MiraColors.Graphite, MiraShape.Input)
                        .border(1.dp, MiraColors.Line, MiraShape.Input)
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                ) {
                    BasicTextField(
                        value = draft,
                        onValueChange = { draft = it },
                        singleLine = true,
                        textStyle = MiraType.Body,
                        cursorBrush = SolidColor(MiraColors.Red),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (draft.isBlank()) {
                        MiraText(
                            text = stringResource(R.string.settings_filter_hint),
                            style = MiraType.Body,
                            color = MiraColors.Muted,
                        )
                    }
                }
                Spacer(Modifier.width(8.dp))
                MiraPillButton(
                    text = stringResource(R.string.settings_filter_add),
                    onClick = {
                        onAddWord(draft)
                        draft = ""
                    },
                )
            }
            if (words.isEmpty()) {
                MiraText(
                    text = stringResource(R.string.settings_filter_empty),
                    style = MiraType.Label,
                    color = MiraColors.Muted,
                    modifier = Modifier.padding(top = 8.dp),
                )
            } else {
                words.forEach { word ->
                    Row(
                        modifier = Modifier
                            .padding(top = 8.dp)
                            .clip(MiraShape.Pill)
                            .background(MiraColors.Graphite)
                            .border(1.dp, MiraColors.Line, MiraShape.Pill)
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        MiraText(word, style = MiraType.Body, color = MiraColors.Ivory)
                        Spacer(Modifier.width(8.dp))
                        Icon(
                            painter = painterResource(R.drawable.ic_baseline_close_24),
                            contentDescription = stringResource(R.string.settings_filter_remove),
                            tint = MiraColors.Muted,
                            modifier = Modifier.size(16.dp).clickable { onRemoveWord(word) },
                        )
                    }
                }
            }
        }
    }
}
