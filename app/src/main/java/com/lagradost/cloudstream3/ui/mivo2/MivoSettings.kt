/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 *
 * New Android settings center (mivo2), desktop-like and Arabic-first RTL:
 * twelve searchable categories; tapping one opens its page, searching shows
 * matching rows across every category. Every control writes the same real
 * preference the stock screens write (AppSettings / MiraContentFilter /
 * MiraAppIcon), so nothing here is a placeholder and nothing changes
 * meaning for the rest of the app. Rows whose backing screen lives outside
 * this surface (subtitles editor, accounts, provider priority) are not
 * faked; Extensions is the one navigation row, via [onExtensions].
 */
package com.lagradost.cloudstream3.ui.mivo2

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.integerArrayResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.edit
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.AllLanguagesName
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.CommonActivity
import com.lagradost.cloudstream3.CommonActivity.activity
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.UnsafeSSL
import com.lagradost.cloudstream3.app
import com.lagradost.cloudstream3.insecureApp
import com.lagradost.cloudstream3.mvvm.logError
import com.lagradost.cloudstream3.network.initClient
import com.lagradost.cloudstream3.services.BackupWorkManager
import com.lagradost.cloudstream3.ui.mira.MiraAppIcon
import com.lagradost.cloudstream3.ui.mira.MiraContentFilter
import com.lagradost.cloudstream3.ui.settings.Globals.updateTv
import com.lagradost.cloudstream3.ui.settings.getCurrentLocale
import com.lagradost.cloudstream3.utils.BackupUtils
import com.lagradost.cloudstream3.utils.BackupUtils.restorePrompt
import com.lagradost.cloudstream3.utils.GitInfo.currentCommitHash
import com.lagradost.cloudstream3.utils.InAppUpdater.checkForMiraUpdateNow
import com.lagradost.cloudstream3.utils.SubtitleHelper.fromTagToLanguageName
import com.lagradost.cloudstream3.utils.SubtitleHelper.getNameNextToFlagEmoji
import com.lagradost.safefile.SafeFile
import com.mihon.common.preference.PreferenceData
import com.mihon.presentation.settings.collectAsState
import com.mira.app.BuildConfig
import com.mira.app.R
import com.mira.shared.AppSettings
import com.mira.shared.SoftwareDecoding
import com.mira.shared.rememberAppSettings

private val Obsidian = Color(0xFF101012)
private val Panel = Color(0xFF151518)
private val Graphite = Color(0xFF202024)
private val AccentRed = Color(0xFFF04452)
private val Ivory = Color(0xFFF2EEEE)
private val Muted = Ivory.copy(alpha = 0.62f)
private val Faint = Ivory.copy(alpha = 0.42f)
private val Line = Ivory.copy(alpha = 0.07f)
private val Pad = 20.dp

/** One real control. [id] doubles as English search keywords. */
private data class SetRow(
    val id: String,
    val title: String,
    val description: String? = null,
    val onClick: (() -> Unit)? = null,
    val fullWidth: Boolean = false,
    val content: @Composable () -> Unit,
)

private data class SetCategory(
    val id: String,
    val title: String,
    val subtitle: String,
    val icon: Int,
    val rows: List<SetRow>,
)

@Composable
fun MivoSettingsScreen(onExtensions: () -> Unit) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        SettingsBody(onExtensions = onExtensions)
    }
}

@Composable
private fun SettingsBody(onExtensions: () -> Unit) {
    val context = LocalContext.current
    val settings = rememberAppSettings()
    var query by remember { mutableStateOf("") }
    var openCategory by remember { mutableStateOf<String?>(null) }
    BackHandler(enabled = openCategory != null) { openCategory = null }

    // Folder pickers: same contract + same prefs as the stock screens.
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

    val categories = buildCategories(
        settings = settings,
        onExtensions = onExtensions,
        onPickDownloadFolder = { downloadFolderPicker.launch(null) },
        onPickBackupFolder = { backupFolderPicker.launch(null) },
    )

    val needle = query.trim().lowercase()
    val searching = needle.isNotEmpty()
    fun matches(row: SetRow): Boolean =
        row.title.lowercase().contains(needle) ||
            (row.description?.lowercase()?.contains(needle) == true) ||
            row.id.lowercase().contains(needle)

    Column(Modifier.fillMaxSize().background(Obsidian)) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(start = Pad, end = Pad, top = 22.dp, bottom = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            val open = categories.firstOrNull { it.id == openCategory }
            if (open != null && !searching) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(
                        Modifier
                            .size(40.dp)
                            .clip(CircleShape)
                            .background(Graphite)
                            .border(1.dp, Line, CircleShape)
                            .clickable { openCategory = null },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(
                                R.drawable.ic_baseline_arrow_back_24,
                            ),
                            contentDescription = "رجوع للإعدادات",
                            tint = Ivory,
                            modifier = Modifier.size(20.dp)
                                .scale(scaleX = -1f, scaleY = 1f),
                        )
                    }
                    Column {
                        Text(
                            text = open.title,
                            color = Ivory,
                            fontSize = 26.sp,
                            fontWeight = FontWeight.ExtraBold,
                        )
                        Text(text = open.subtitle, color = Muted, fontSize = 13.sp)
                    }
                }
            } else {
                Text(
                    text = "الإعدادات",
                    color = Ivory,
                    fontSize = 30.sp,
                    fontWeight = FontWeight.ExtraBold,
                )
                Text(
                    text = "كل حاجة في Mivo من مكان واحد",
                    color = Muted,
                    fontSize = 13.sp,
                )
            }
            Spacer(Modifier.height(8.dp))
            SearchField(query = query, onQuery = { query = it })
        }

        when {
            searching -> {
                val groups = categories.mapNotNull { category ->
                    val rows = category.rows.filter(::matches)
                    if (rows.isEmpty()) null else category to rows
                }
                if (groups.isEmpty()) {
                    EmptyText("مفيش إعداد بيطابق «${query.trim()}».")
                } else {
                    LazyColumn(
                        Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(bottom = 48.dp),
                    ) {
                        groups.forEach { (category, rows) ->
                            item(key = "search-head:${category.id}") {
                                SectionHeader(category.title)
                            }
                            item(key = "search-rows:${category.id}") {
                                RowsCard(rows)
                            }
                        }
                    }
                }
            }

            openCategory != null -> {
                val category = categories.first { it.id == openCategory }
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(bottom = 48.dp),
                ) {
                    item { Spacer(Modifier.height(10.dp)) }
                    item { RowsCard(category.rows) }
                }
            }

            else -> LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(
                    start = Pad, end = Pad, top = 10.dp, bottom = 48.dp,
                ),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(categories, key = { it.id }) { category ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(Panel)
                            .border(1.dp, Line, RoundedCornerShape(16.dp))
                            .clickable { openCategory = category.id }
                            .padding(horizontal = 16.dp, vertical = 15.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        Box(
                            Modifier
                                .size(44.dp)
                                .clip(RoundedCornerShape(13.dp))
                                .background(AccentRed.copy(alpha = 0.13f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                painter = painterResource(category.icon),
                                contentDescription = null,
                                tint = AccentRed,
                                modifier = Modifier.size(22.dp),
                            )
                        }
                        Column(Modifier.weight(1f)) {
                            Text(
                                text = category.title,
                                color = Ivory,
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                            )
                            Text(
                                text = category.subtitle,
                                color = Muted,
                                fontSize = 12.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Icon(
                            painter = painterResource(
                                R.drawable.ic_baseline_arrow_forward_24,
                            ),
                            contentDescription = null,
                            tint = Faint,
                            modifier = Modifier.size(18.dp)
                                .scale(scaleX = -1f, scaleY = 1f),
                        )
                    }
                }
            }
        }
    }
}

/** Build every category (always, in the same order, so the preference
 *  subscriptions inside the row factories stay stable). */
@Composable
private fun buildCategories(
    settings: AppSettings,
    onExtensions: () -> Unit,
    onPickDownloadFolder: () -> Unit,
    onPickBackupFolder: () -> Unit,
): List<SetCategory> {
    val context = LocalContext.current
    val prefs = remember { PreferenceManager.getDefaultSharedPreferences(context) }

    // --- عام ---
    var languageTag by remember { mutableStateOf(getCurrentLocale(context)) }
    val general = SetCategory(
        id = "general",
        title = "عام",
        subtitle = "اللغة والبحث",
        icon = R.drawable.ic_baseline_language_24,
        rows = listOf(
            SetRow(
                id = "language locale arabic english",
                title = "لغة التطبيق",
                description = "العربية أو الإنجليزية — التطبيق هيعيد تشغيل نفسه",
            ) {
                Segmented(
                    options = listOf("العربية", "English"),
                    selected = if (languageTag.startsWith("ar")) 0 else 1,
                    onSelect = { index ->
                        val tag = if (index == 0) "arz" else "en"
                        languageTag = tag
                        prefs.edit {
                            putString(context.getString(R.string.locale_key), tag)
                        }
                        CommonActivity.setLocale(activity, tag)
                        activity?.recreate()
                    },
                )
            },
            switchRow(
                settings.ui.advancedSearch, "بحث متقدم",
                "فلاتر أكتر في شاشة البحث",
            ),
            switchRow(
                settings.ui.searchSuggestions, "اقتراحات البحث",
                "اقترح عناوين وانت بتكتب",
            ),
        ),
    )

    // --- المظهر ---
    val layoutChoices = intArrayOf(0, -1, 1) // phone, auto, tv (stock values)
    val layoutValue by settings.ui.layout.collectAsState()
    val posterChoices = intArrayOf(0, 7, 15) // small, medium, large
    val posterValue by settings.ui.posterSize.collectAsState()
    var appIcon by remember { mutableStateOf(MiraAppIcon.current(context)) }
    val appearance = SetCategory(
        id = "appearance",
        title = "المظهر",
        subtitle = "أيقونة التطبيق والبوسترات",
        icon = R.drawable.palette_24px,
        rows = listOf(
            SetRow(
                id = "app icon gem launcher",
                title = "أيقونة التطبيق",
                description = "اختار لون الجوهرة على شاشتك الرئيسية. " +
                    "اللانشر ممكن ياخد ثواني عشان يحدّثها.",
                fullWidth = true,
            ) {
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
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
                                Modifier
                                    .size(54.dp)
                                    .clip(RoundedCornerShape(15.dp))
                                    .background(
                                        if (selected) {
                                            AccentRed.copy(alpha = 0.15f)
                                        } else {
                                            Graphite
                                        },
                                    )
                                    .border(
                                        width = if (selected) 2.dp else 1.dp,
                                        color = if (selected) AccentRed else Line,
                                        shape = RoundedCornerShape(15.dp),
                                    ),
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(
                                    painter = painterResource(choice.foreground),
                                    contentDescription = stringResource(choice.label),
                                    tint = Color.Unspecified,
                                    modifier = Modifier.size(45.dp),
                                )
                            }
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = stringResource(choice.label),
                                color = if (selected) Ivory else Muted,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }
                }
            },
            SetRow(
                id = "layout phone tv",
                title = "تخطيط الشاشة",
                description = "موبايل أو تلفزيون — التطبيق هيعيد تشغيل نفسه",
            ) {
                Segmented(
                    options = listOf("موبايل", "تلقائي", "تلفزيون"),
                    selected = layoutChoices.indexOf(layoutValue)
                        .let { if (it < 0) 1 else it },
                    onSelect = { index ->
                        settings.ui.layout.set(layoutChoices[index])
                        activity?.updateTv()
                        activity?.recreate()
                    },
                )
            },
            SetRow(
                id = "poster size",
                title = "حجم البوستر",
                description = "حجم البوسترات في القوائم",
            ) {
                Segmented(
                    options = listOf("صغير", "متوسط", "كبير"),
                    selected = posterChoices.indexOf(posterValue)
                        .let { if (it < 0) 0 else it },
                    onSelect = { index ->
                        settings.ui.posterSize.set(posterChoices[index])
                    },
                )
            },
            switchRow(
                settings.ui.hideWeakTitles, "إخفاء العناوين الضعيفة",
                "قلّل ظهور العناوين اللي بياناتها ناقصة",
            ),
            switchRow(settings.ui.posterShowRating, "التقييم على البوستر"),
            switchRow(settings.ui.posterShowTitle, "العنوان على البوستر"),
            switchRow(settings.ui.posterShowEpisode, "معلومة الحلقة على البوستر"),
            switchRow(settings.ui.posterShowHd, "علامة HD على البوستر"),
            switchRow(
                settings.ui.bottomTitle, "العناوين تحت البوسترات",
                "اظهر العنوان تحت كل بوستر في الشبكات",
            ),
            switchRow(
                settings.ui.trailersEnabled, "الإعلانات التشويقية",
                "اظهر أزرار التريلر في صفحات العناوين",
            ),
            switchRow(
                settings.ui.castEnabled, "طاقم العمل",
                "اظهر طاقم العمل في صفحات العناوين",
            ),
            switchRow(
                settings.ui.fillersEnabled, "علامات الفيلر",
                "علّم على حلقات الفيلر في الأنمي",
            ),
        ),
    )

    // --- التشغيل ---
    val playback = SetCategory(
        id = "playback",
        title = "التشغيل",
        subtitle = "التشغيل التلقائي وتخطي المقدمة",
        icon = R.drawable.ic_set_play,
        rows = listOf(
            switchRow(settings.player.autoPlayEnabled, "تشغيل الحلقة اللي جاية تلقائيًا"),
            switchRow(
                settings.player.skipOpEnabled, "تخطي المقدمة",
                "استخدم توقيتات المقدمة المعروفة لما تكون متاحة",
            ),
            switchRow(
                settings.player.startPaused, "ابدأ موقّف",
                "افتح المشغّل موقّف بدل ما يشغّل على طول",
            ),
            switchRow(
                settings.player.episodeSync, "مزامنة الحلقات",
                "خلّي تقدم الحلقات متزامن",
            ),
            switchRow(
                settings.player.speedEnabled, "التحكم في السرعة",
                "اظهر خيار السرعة في المشغّل",
            ),
            switchRow(
                settings.player.compressorEnabled, "تسوية الصوت",
                "وازِن بين الأجزاء العالية والهادية",
            ),
            switchRow(
                settings.player.pipEnabled, "صورة داخل صورة",
                "كمّل التشغيل في نافذة صغيرة",
            ),
            switchRow(
                settings.player.resizeEnabled, "تغيير حجم الفيديو",
                "اسمح بتغيير طريقة ملء الفيديو للشاشة",
            ),
            switchRow(settings.player.autoRotateEnabled, "تدوير الشاشة تلقائيًا"),
        ),
    )

    // --- المشغّل ---
    val player = SetCategory(
        id = "player",
        title = "المشغّل",
        subtitle = "الإيماءات وأزرار التحكم",
        icon = R.drawable.ic_baseline_play_arrow_24,
        rows = listOf(
            switchRow(
                settings.player.previewBarEnabled, "شريط المعاينة",
                "معاينة المشهد وانت بتقدّم",
            ),
            switchRow(
                settings.player.swipeHorizontalEnabled, "السحب للتقديم",
                "اسحب يمين وشمال عشان تقدّم وترجّع",
            ),
            switchRow(
                settings.player.swipeVerticalEnabled, "السحب للصوت والسطوع",
                "اسحب لفوق وتحت عشان تغيّر الصوت والسطوع",
            ),
            switchRow(settings.player.doubleTapToSeekEnabled, "دوس مرتين للتقديم"),
            switchRow(settings.player.doubleTapToPauseEnabled, "دوس مرتين للإيقاف"),
            switchRow(
                settings.player.rotateButtonEnabled, "زرار التدوير",
                "اظهر زرار تدوير الشاشة في المشغّل",
            ),
            switchRow(
                settings.player.extraBrightnessEnabled, "سطوع إضافي",
                "اسمح بسطوع أعلى من سطوع النظام",
            ),
            switchRow(
                settings.player.showResolution, "إظهار الدقة",
                "اظهر دقة الفيديو في المشغّل",
            ),
            switchRow(settings.player.showMediaInfo, "إظهار معلومات الوسائط"),
            switchRow(settings.player.hidePlayerControlNames, "إخفاء أسماء أزرار التحكم"),
        ),
    )

    // --- التنزيلات ---
    val downloadPathVisual by settings.general.downloadPathVisual.collectAsState()
    val downloads = SetCategory(
        id = "downloads",
        title = "التنزيلات",
        subtitle = "المجلد وعدد التنزيلات المتوازية",
        icon = R.drawable.ic_set_downloads,
        rows = listOf(
            SetRow(
                id = "download folder path",
                title = "مجلد التنزيل",
                description = downloadPathVisual.ifBlank {
                    "اختار المجلد اللي التنزيلات هتتحفظ فيه"
                },
                onClick = onPickDownloadFolder,
            ) { Chevron() },
            stepperRow(settings.general.parallelDownloads, "تنزيلات متوازية", 1..10),
            stepperRow(settings.general.concurrentConnections, "اتصالات متزامنة", 1..10),
        ),
    )

    // --- التحكم ---
    val controls = SetCategory(
        id = "controls",
        title = "التحكم",
        subtitle = "مقادير التقديم والترجيع",
        icon = R.drawable.ic_baseline_tune_24,
        rows = listOf(
            stepperRow(
                settings.player.doubleTapTime, "تقديم بالدوس مرتين", 5..60,
                step = 5, unit = "ثانية",
            ),
            stepperRow(
                settings.player.tvSeekOnTime, "تقديم الريموت (شغال)", 5..60,
                step = 5, unit = "ثانية",
            ),
            stepperRow(
                settings.player.tvSeekOffTime, "تقديم الريموت (مطفي)", 5..60,
                step = 5, unit = "ثانية",
            ),
        ),
    )

    // --- المكتبة والبيانات ---
    val backupPathVisual by settings.backup.visualPath.collectAsState()
    val library = SetCategory(
        id = "library",
        title = "المكتبة والبيانات",
        subtitle = "النسخ الاحتياطي واستعادته",
        icon = R.drawable.ic_baseline_bookmark_24,
        rows = listOf(
            switchRow(
                settings.ui.randomButtonEnabled, "زرار العشوائي",
                "اظهر زرار اختيار عنوان عشوائي",
            ),
            navRow("backup now", "نسخ احتياطي دلوقتي", "احفظ نسخة من بياناتك") {
                BackupUtils.backup(activity)
            },
            navRow("restore backup", "استعادة نسخة احتياطية", null) {
                activity?.restorePrompt()
            },
            choiceRow(
                preference = settings.backup.frequency,
                title = "النسخ الاحتياطي التلقائي",
                entries = integerArrayResource(R.array.periodic_work_values).toList()
                    .zip(stringArrayResource(R.array.periodic_work_names).toList()),
                onChosen = { value ->
                    BackupWorkManager.enqueuePeriodicWork(
                        CloudStreamApp.context, value.toLong(),
                    )
                },
            ),
            SetRow(
                id = "backup folder path",
                title = "مجلد النسخ الاحتياطي",
                description = backupPathVisual.ifBlank {
                    "اختار مجلد حفظ النسخ الاحتياطية"
                },
                onClick = onPickBackupFolder,
            ) { Chevron() },
        ),
    )

    // --- الشبكة والإضافات ---
    val extensionLanguages by settings.provider.extensionLanguages.collectAsState()
    val preferredMedia by settings.provider.preferredMedia.collectAsState()
    val languages = remember {
        APIHolder.apis.withLock { APIHolder.apis.map { it.lang }.distinct() }
            .sortedBy { fromTagToLanguageName(it) ?: it }
    }
    val mediaEntries = TvType.entries
        .filter { it != TvType.AnimeMovie }
        .associate { it.ordinal.toString() to mediaLabel(it) }
    val network = SetCategory(
        id = "network",
        title = "الشبكة والإضافات",
        subtitle = "الإضافات وDNS ولغات المصادر",
        icon = R.drawable.ic_set_sources,
        rows = listOf(
            navRow(
                "extensions repositories plugins",
                "الإضافات والمستودعات",
                "ثبّت وشيل الإضافات وأدر المستودعات",
            ) { onExtensions() },
            choiceRow(
                preference = settings.general.dns,
                title = "DNS",
                description = "مزود DNS للاتصالات",
                entries = integerArrayResource(R.array.dns_pref_values).toList()
                    .zip(stringArrayResource(R.array.dns_pref).toList()),
                onChosen = {
                    CloudStreamApp.context?.let { ctx ->
                        app.initClient(ctx, ignoreSSL = false)
                        @OptIn(UnsafeSSL::class)
                        insecureApp.initClient(ctx, ignoreSSL = true)
                    }
                },
            ),
            switchRow(
                settings.general.jsdelivrProxy, "بروكسي jsDelivr",
                "استخدم jsDelivr لتحميل ملفات المستودعات",
            ),
            SetRow(
                id = "extension languages",
                title = "لغات الإضافات",
                description = "اللغات اللي الإضافات هتظهر بيها",
            ) {
                MultiChoiceButton(
                    entries = mapOf(AllLanguagesName to "كل اللغات") +
                        languages.associateWith {
                            getNameNextToFlagEmoji(it) ?: it
                        },
                    selected = extensionLanguages,
                    onApply = { settings.provider.extensionLanguages.set(it) },
                )
            },
            SetRow(
                id = "preferred media types",
                title = "أنواع المحتوى المفضلة",
                description = "الأنواع اللي هتظهر في الرئيسية والاكتشاف",
            ) {
                MultiChoiceButton(
                    entries = mediaEntries,
                    selected = preferredMedia,
                    onApply = { diff ->
                        // Movie and AnimeMovie move together (stock behavior).
                        if (diff.contains(TvType.Movie.ordinal.toString())) {
                            settings.provider.preferredMedia.set(
                                diff + TvType.AnimeMovie.ordinal.toString(),
                            )
                        } else {
                            settings.provider.preferredMedia.set(
                                diff - TvType.AnimeMovie.ordinal.toString(),
                            )
                        }
                    },
                )
            },
            switchRow(
                settings.provider.enableNsfwOnProviders, "محتوى الكبار في المصادر",
                "اسمح للمصادر بعرض محتوى الكبار",
            ),
        ),
    )

    // --- التنبيهات ---
    val notifications = SetCategory(
        id = "notifications",
        title = "التنبيهات",
        subtitle = "تنبيهات التحديثات",
        icon = R.drawable.ic_baseline_notifications_active_24,
        rows = listOf(
            switchRow(
                settings.updates.showAppUpdates, "تنبيهات تحديث التطبيق",
                "نبّهني لما يبقى في إصدار جديد",
            ),
            switchRow(
                settings.plugins.autoUpdate, "تحديث الإضافات تلقائيًا",
                "حدّث الإضافات المثبتة لوحدها",
            ),
        ),
    )

    // --- الخصوصية والأمان ---
    var filterOn by remember { mutableStateOf(MiraContentFilter.isEnabled(context)) }
    var filterWords by remember { mutableStateOf(MiraContentFilter.words(context)) }
    val privacy = SetCategory(
        id = "privacy",
        title = "الخصوصية والأمان",
        subtitle = "فلتر المحتوى والحسابات",
        icon = R.drawable.mira_ic_lock,
        rows = listOf(
            SetRow(
                id = "content filter block words",
                title = "فلتر المحتوى",
                description = "اخفي أي عنوان فيه كلمة من كلماتك من الرئيسية " +
                    "والاكتشاف والبحث والمكتبة",
                fullWidth = true,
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
            switchRow(
                settings.security.skipAccountSelection, "تخطي اختيار الحساب",
                "ادخل على طول من غير شاشة اختيار الحساب",
            ),
        ),
    )

    // --- متقدم ---
    val decodingEntries = listOf(
        SoftwareDecoding.Automatic to "تلقائي",
        SoftwareDecoding.Hardware to "هاردوير",
        SoftwareDecoding.SoftwareThenHardware to "سوفتوير ثم هاردوير",
        SoftwareDecoding.HardwareThenSoftware to "هاردوير ثم سوفتوير",
    )
    val advanced = SetCategory(
        id = "advanced",
        title = "متقدم",
        subtitle = "البفر وفك التشفير",
        icon = R.drawable.build_24px,
        rows = listOf(
            choiceRow(
                preference = settings.player.bufferTimeSec,
                title = "مدة البفر",
                entries = integerArrayResource(R.array.video_buffer_length_values)
                    .toList()
                    .zip(stringArrayResource(R.array.video_buffer_length_names).toList()),
            ),
            choiceRow(
                preference = settings.player.bufferDiskMB,
                title = "بفر القرص",
                entries = integerArrayResource(R.array.video_buffer_size_values)
                    .toList()
                    .zip(stringArrayResource(R.array.video_buffer_size_names).toList()),
            ),
            choiceRow(
                preference = settings.player.bufferRamMB,
                title = "بفر الرام",
                entries = integerArrayResource(R.array.video_buffer_size_values)
                    .toList()
                    .zip(stringArrayResource(R.array.video_buffer_size_names).toList()),
            ),
            switchRow(
                settings.player.tunneledPlayback, "تشغيل موجّه (Tunneled)",
                "ممكن يحسّن الأداء على بعض الأجهزة",
            ),
            enumChoiceRow(
                settings.player.videoSoftwareDecoding, "فك تشفير الفيديو",
                decodingEntries,
            ),
            enumChoiceRow(
                settings.player.audioSoftwareDecoding, "فك تشفير الصوت",
                decodingEntries,
            ),
            choiceRow(
                preference = settings.updates.apkInstaller,
                title = "مثبّت التحديثات",
                entries = integerArrayResource(R.array.apk_installer_values).toList()
                    .zip(stringArrayResource(R.array.apk_installer_pref).toList()),
            ),
        ),
    )

    // --- حول ---
    val commit = remember { activity?.currentCommitHash() ?: "" }
    val clipboard = LocalClipboardManager.current
    val about = SetCategory(
        id = "about",
        title = "حول Mivo",
        subtitle = "الإصدار والتحديثات والترخيص",
        icon = R.drawable.ic_outline_info_24,
        rows = listOf(
            SetRow(
                id = "version build",
                title = "الإصدار",
                description = listOf(BuildConfig.VERSION_NAME, commit.take(8))
                    .filter { it.isNotBlank() }.joinToString(" · "),
                onClick = {
                    clipboard.setText(
                        AnnotatedString("${BuildConfig.VERSION_NAME} $commit"),
                    )
                },
            ) { Chevron() },
            navRow("check update", "التحقق من التحديثات", null) {
                activity?.checkForMiraUpdateNow()
            },
            navRow("project github", "المشروع على GitHub", "github.com/mo12st/mivo") {
                CloudStreamApp.openBrowser("https://github.com/mo12st/mivo")
            },
            SetRow(
                id = "legal gpl license",
                title = "الترخيص",
                description = "Mivo نسخة مشتقة من CloudStream ومرخّصة تحت " +
                    "GNU GPL v3 — النص الكامل في ملف LICENSE مع الكود المصدري.",
            ) { },
        ),
    )

    return listOf(
        general, appearance, playback, player, downloads, controls,
        library, network, notifications, privacy, advanced, about,
    )
}

private fun mediaLabel(type: TvType): String = when (type) {
    TvType.Movie -> "أفلام"
    TvType.TvSeries -> "مسلسلات"
    TvType.Anime -> "أنمي"
    TvType.Cartoon -> "كرتون"
    TvType.OVA -> "OVA"
    TvType.Documentary -> "وثائقيات"
    TvType.AsianDrama -> "دراما آسيوية"
    TvType.Live -> "بث مباشر"
    TvType.Torrent -> "تورنت"
    TvType.NSFW -> "محتوى كبار"
    TvType.Music -> "موسيقى"
    TvType.AudioBook -> "كتب صوتية"
    TvType.Audio -> "صوتيات"
    TvType.Podcast -> "بودكاست"
    TvType.Video -> "فيديو"
    TvType.CustomMedia -> "وسائط مخصصة"
    TvType.Others -> "أخرى"
    TvType.AnimeMovie -> "أفلام أنمي"
}

// --- Row factories: each binds straight to the real preference. ---

@Composable
private fun switchRow(
    preference: PreferenceData<Boolean>,
    title: String,
    description: String? = null,
): SetRow {
    val value by preference.collectAsState()
    return SetRow(
        id = preference.key(),
        title = title,
        description = description,
    ) {
        MivoSwitch(checked = value, onCheckedChange = { preference.set(it) })
    }
}

@Composable
private fun stepperRow(
    preference: PreferenceData<Int>,
    title: String,
    range: IntRange,
    step: Int = 1,
    unit: String? = null,
): SetRow {
    val value by preference.collectAsState()
    return SetRow(id = preference.key(), title = title) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            StepButton("−") {
                preference.set((value - step).coerceIn(range.first, range.last))
            }
            Text(
                text = if (unit == null) "$value" else "$value $unit",
                color = Ivory,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(horizontal = 10.dp),
            )
            StepButton("+") {
                preference.set((value + step).coerceIn(range.first, range.last))
            }
        }
    }
}

@Composable
private fun choiceRow(
    preference: PreferenceData<Int>,
    title: String,
    description: String? = null,
    entries: List<Pair<Int, String>>,
    onChosen: (Int) -> Unit = {},
): SetRow {
    val value by preference.collectAsState()
    val currentLabel = entries.firstOrNull { it.first == value }?.second
        ?: value.toString()
    return SetRow(
        id = preference.key(),
        title = title,
        description = description,
    ) {
        ChoiceButton(title, currentLabel, entries, value) { chosen ->
            preference.set(chosen)
            onChosen(chosen)
        }
    }
}

@Composable
private fun enumChoiceRow(
    preference: PreferenceData<SoftwareDecoding>,
    title: String,
    entries: List<Pair<SoftwareDecoding, String>>,
): SetRow {
    val value by preference.collectAsState()
    val currentLabel = entries.firstOrNull { it.first == value }?.second
        ?: value.name
    return SetRow(id = preference.key(), title = title) {
        ChoiceButton(title, currentLabel, entries, value) { chosen ->
            preference.set(chosen)
        }
    }
}

private fun navRow(
    id: String,
    title: String,
    description: String?,
    onClick: () -> Unit,
): SetRow = SetRow(
    id = id,
    title = title,
    description = description,
    onClick = onClick,
) { Chevron() }

// --- Pieces ---

@Composable
private fun RowsCard(rows: List<SetRow>) {
    Column(
        Modifier
            .padding(horizontal = Pad)
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Panel)
            .border(1.dp, Line, RoundedCornerShape(16.dp)),
    ) {
        rows.forEachIndexed { index, row ->
            if (index > 0) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp)
                        .height(1.dp)
                        .background(Line),
                )
            }
            if (row.fullWidth) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    RowText(row)
                    row.content()
                }
            } else {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .then(
                            if (row.onClick != null) {
                                Modifier.clickable(onClick = row.onClick)
                            } else {
                                Modifier
                            },
                        )
                        .padding(horizontal = 16.dp, vertical = 13.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    Box(Modifier.weight(1f)) { RowText(row) }
                    row.content()
                }
            }
        }
    }
}

@Composable
private fun RowText(row: SetRow) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            text = row.title,
            color = Ivory,
            fontSize = 15.sp,
            fontWeight = FontWeight.Bold,
        )
        row.description?.let {
            Text(
                text = it,
                color = Muted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
        }
    }
}

@Composable
private fun SectionHeader(title: String) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = Pad, end = Pad, top = 26.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier
                .width(3.dp)
                .height(18.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(AccentRed),
        )
        Text(
            text = title,
            color = Ivory,
            fontSize = 18.sp,
            fontWeight = FontWeight.ExtraBold,
        )
    }
}

@Composable
private fun SearchField(query: String, onQuery: (String) -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(48.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(Graphite)
            .border(1.dp, Line, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            painter = painterResource(R.drawable.search_icon),
            contentDescription = null,
            tint = Muted,
            modifier = Modifier.size(18.dp),
        )
        Spacer(Modifier.width(10.dp))
        Box(Modifier.weight(1f)) {
            BasicTextField(
                value = query,
                onValueChange = onQuery,
                singleLine = true,
                textStyle = TextStyle(color = Ivory, fontSize = 15.sp),
                cursorBrush = SolidColor(AccentRed),
                modifier = Modifier.fillMaxWidth(),
            )
            if (query.isBlank()) {
                Text(text = "دوّر في الإعدادات", color = Faint, fontSize = 15.sp)
            }
        }
        if (query.isNotEmpty()) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_close_24),
                contentDescription = "امسح البحث",
                tint = Muted,
                modifier = Modifier
                    .size(18.dp)
                    .clickable { onQuery("") },
            )
        }
    }
}

@Composable
private fun MivoSwitch(checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Switch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        colors = SwitchDefaults.colors(
            checkedThumbColor = Color.White,
            checkedTrackColor = AccentRed,
            checkedBorderColor = Color.Transparent,
            uncheckedThumbColor = Color.White,
            uncheckedTrackColor = Color(0xFF3A3A41),
            uncheckedBorderColor = Color.Transparent,
        ),
    )
}

@Composable
private fun Chevron() {
    Icon(
        painter = painterResource(R.drawable.ic_baseline_arrow_forward_24),
        contentDescription = null,
        tint = Faint,
        modifier = Modifier.size(18.dp).scale(scaleX = -1f, scaleY = 1f),
    )
}

@Composable
private fun Segmented(
    options: List<String>,
    selected: Int,
    onSelect: (Int) -> Unit,
) {
    Row(
        Modifier
            .clip(RoundedCornerShape(11.dp))
            .background(Graphite)
            .border(1.dp, Line, RoundedCornerShape(11.dp))
            .padding(3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        options.forEachIndexed { index, label ->
            val isSelected = index == selected
            Box(
                Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (isSelected) AccentRed else Color.Transparent)
                    .clickable { onSelect(index) }
                    .padding(horizontal = 12.dp, vertical = 7.dp),
            ) {
                Text(
                    text = label,
                    color = if (isSelected) Color.White else Muted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun StepButton(text: String, onClick: () -> Unit) {
    Box(
        Modifier
            .size(34.dp)
            .clip(CircleShape)
            .background(Graphite)
            .border(1.dp, Line, CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            color = Ivory,
            fontSize = 17.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

@Composable
private fun <T> ChoiceButton(
    title: String,
    currentLabel: String,
    entries: List<Pair<T, String>>,
    selected: T,
    onChosen: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box(
        Modifier
            .clip(RoundedCornerShape(11.dp))
            .background(Graphite)
            .border(1.dp, Line, RoundedCornerShape(11.dp))
            .clickable { open = true }
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = currentLabel,
                color = Ivory,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
            )
            Icon(
                painter = painterResource(R.drawable.ic_baseline_keyboard_arrow_down_24),
                contentDescription = null,
                tint = Muted,
                modifier = Modifier.size(16.dp),
            )
        }
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            containerColor = Panel,
            shape = RoundedCornerShape(18.dp),
            title = {
                Text(
                    text = title,
                    color = Ivory,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.ExtraBold,
                )
            },
            text = {
                Column(
                    Modifier
                        .heightIn(max = 420.dp)
                        .verticalScroll(rememberScrollState()),
                ) {
                    entries.forEach { (value, label) ->
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    onChosen(value)
                                    open = false
                                }
                                .padding(horizontal = 10.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Text(
                                text = label,
                                color = Ivory,
                                fontSize = 15.sp,
                                modifier = Modifier.weight(1f),
                            )
                            if (value == selected) {
                                Icon(
                                    painter = painterResource(
                                        R.drawable.ic_baseline_check_24,
                                    ),
                                    contentDescription = null,
                                    tint = AccentRed,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = { },
            dismissButton = {
                DialogButton("إلغاء", filled = false) { open = false }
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
        Modifier
            .clip(RoundedCornerShape(11.dp))
            .background(Graphite)
            .border(1.dp, Line, RoundedCornerShape(11.dp))
            .clickable {
                draft = selected
                open = true
            }
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Text(
            text = "${selected.size} مختار",
            color = Ivory,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
        )
    }
    if (open) {
        AlertDialog(
            onDismissRequest = { open = false },
            containerColor = Panel,
            shape = RoundedCornerShape(18.dp),
            title = {
                Text(
                    text = "اختار",
                    color = Ivory,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.ExtraBold,
                )
            },
            text = {
                Column(
                    Modifier
                        .heightIn(max = 440.dp)
                        .verticalScroll(rememberScrollState()),
                ) {
                    entries.forEach { (value, label) ->
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    draft = if (value in draft) {
                                        draft - value
                                    } else {
                                        draft + value
                                    }
                                }
                                .padding(horizontal = 6.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Checkbox(
                                checked = value in draft,
                                onCheckedChange = { checked ->
                                    draft = if (checked) draft + value else draft - value
                                },
                                colors = CheckboxDefaults.colors(
                                    checkedColor = AccentRed,
                                    checkmarkColor = Color.White,
                                    uncheckedColor = Muted,
                                ),
                            )
                            Text(
                                text = label,
                                color = Ivory,
                                fontSize = 14.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            },
            confirmButton = {
                DialogButton("تمام", filled = true) {
                    onApply(draft)
                    open = false
                }
            },
            dismissButton = {
                DialogButton("إلغاء", filled = false) { open = false }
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
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = if (enabled) "الفلتر شغال" else "الفلتر مطفي",
                color = if (enabled) Ivory else Muted,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
            )
            MivoSwitch(checked = enabled, onCheckedChange = onEnabled)
        }
        if (enabled) {
            if (words.isNotEmpty()) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    words.forEach { word ->
                        Row(
                            Modifier
                                .clip(RoundedCornerShape(50))
                                .background(AccentRed.copy(alpha = 0.13f))
                                .border(
                                    1.dp, AccentRed.copy(alpha = 0.4f),
                                    RoundedCornerShape(50),
                                )
                                .clickable { onRemoveWord(word) }
                                .padding(horizontal = 12.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = word,
                                color = Ivory,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                            )
                            Icon(
                                painter = painterResource(
                                    R.drawable.ic_baseline_close_24,
                                ),
                                contentDescription = "شيل الكلمة",
                                tint = AccentRed,
                                modifier = Modifier.size(13.dp),
                            )
                        }
                    }
                }
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    Modifier
                        .weight(1f)
                        .height(46.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Graphite)
                        .border(1.dp, Line, RoundedCornerShape(12.dp))
                        .padding(horizontal = 14.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    BasicTextField(
                        value = draft,
                        onValueChange = { draft = it },
                        singleLine = true,
                        textStyle = TextStyle(color = Ivory, fontSize = 14.sp),
                        cursorBrush = SolidColor(AccentRed),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (draft.isBlank()) {
                        Text(
                            text = "كلمة عايز تخفيها…",
                            color = Faint,
                            fontSize = 14.sp,
                        )
                    }
                }
                Box(
                    Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .background(if (draft.isBlank()) Graphite else AccentRed)
                        .clickable(enabled = draft.isNotBlank()) {
                            onAddWord(draft.trim())
                            draft = ""
                        }
                        .padding(horizontal = 18.dp, vertical = 13.dp),
                ) {
                    Text(
                        text = "ضيف",
                        color = if (draft.isBlank()) Faint else Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.ExtraBold,
                    )
                }
            }
        }
    }
}

@Composable
private fun DialogButton(label: String, filled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .clip(RoundedCornerShape(50))
            .background(if (filled) AccentRed else Graphite)
            .clickable(onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 9.dp),
    ) {
        Text(
            text = label,
            color = if (filled) Color.White else Ivory,
            fontSize = 13.sp,
            fontWeight = FontWeight.ExtraBold,
        )
    }
}

@Composable
private fun EmptyText(text: String) {
    Box(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 32.dp, vertical = 40.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = text, color = Muted, fontSize = 14.sp)
    }
}
