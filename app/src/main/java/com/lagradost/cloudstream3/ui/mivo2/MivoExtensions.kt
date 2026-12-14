/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 *
 * New Android extensions surface (mivo2), desktop-like and Arabic-first RTL.
 * It drives the same ExtensionsViewModel2 + AndroidRepositoryManager the
 * stock screen drives, so installing, removing, updating and adding
 * repositories go through the existing plugin manager untouched. There is
 * deliberately no enable/disable switch: the plugin manager has no
 * user-level enable/disable API — an author-disabled plugin
 * (status == PROVIDER_STATUS_DOWN) is shown as a badge instead of a fake
 * toggle. Extension/repository names appear here because this is their
 * management surface; they are not shown anywhere else in the app.
 */
package com.lagradost.cloudstream3.ui.mivo2

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import coil3.compose.AsyncImage
import com.lagradost.cloudstream3.InternalAPI
import com.lagradost.cloudstream3.PROVIDER_STATUS_DOWN
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.ui.settings.extensions.AndroidRepositoryManager
import com.lagradost.cloudstream3.utils.SubtitleHelper.getNameNextToFlagEmoji
import com.mira.app.R
import com.mira.shared.rememberAppSettings
import com.mira.shared.viewmodels.AddRepositoryDialog
import com.mira.shared.viewmodels.ExtensionsAction
import com.mira.shared.viewmodels.ExtensionsState
import com.mira.shared.viewmodels.ExtensionsViewModel2
import com.mira.shared.viewmodels.Plugin
import com.mira.shared.viewmodels.PluginStatus
import com.mira.shared.viewmodels.Repository
import com.mira.shared.viewmodels.RepositoryStatus
import kotlin.uuid.Uuid

private val Obsidian = Color(0xFF101012)
private val Panel = Color(0xFF151518)
private val Graphite = Color(0xFF202024)
private val AccentRed = Color(0xFFF04452)
private val Ivory = Color(0xFFF2EEEE)
private val Muted = Ivory.copy(alpha = 0.62f)
private val Faint = Ivory.copy(alpha = 0.42f)
private val Line = Ivory.copy(alpha = 0.07f)
private val Pad = 20.dp

private enum class ExtTab(val label: String) {
    Installed("المثبتة"),
    All("الكل"),
    NotInstalled("مش مثبتة"),
    Repositories("المستودعات"),
}

@OptIn(InternalAPI::class)
@Composable
fun MivoExtensionsScreen(onBack: () -> Unit) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        val settings = rememberAppSettings()
        val viewModel = viewModel<ExtensionsViewModel2> {
            ExtensionsViewModel2(
                manager = AndroidRepositoryManager,
                settings = settings,
            )
        }
        LaunchedEffect(Unit) {
            viewModel.onAction(ExtensionsAction.Init)
        }
        val state by viewModel.state.collectAsState()
        ExtensionsBody(state = state, onAction = viewModel::onAction, onBack = onBack)
    }
}

@Composable
private fun ExtensionsBody(
    state: ExtensionsState,
    onAction: (ExtensionsAction) -> Unit,
    onBack: () -> Unit,
) {
    var tab by remember { mutableStateOf(ExtTab.Installed) }
    var query by remember { mutableStateOf("") }
    var pluginToRemove by remember { mutableStateOf<Plugin?>(null) }
    var repositoryToDelete by remember { mutableStateOf<Repository?>(null) }
    // Local repository filter: deliberately not the view-model's search
    // mode, so leaving this screen never leaves another screen filtered.
    var repositoryFilter by remember { mutableStateOf<Uuid?>(null) }

    val allPlugins = remember(state.plugins.data) {
        state.plugins.data.values.sortedBy { it.info.name.lowercase() }
    }
    val installed = allPlugins.filter { it.downloadLocation != null }
    val repositories = remember(state.repositories.data) {
        state.repositories.data.values.sortedBy { it.info.name.lowercase() }
    }
    val needle = query.trim()
    fun matches(plugin: Plugin): Boolean =
        needle.isEmpty() ||
            plugin.info.name.contains(needle, ignoreCase = true) ||
            (plugin.info.description?.contains(needle, ignoreCase = true) == true)
    val inRepository = allPlugins.filter {
        repositoryFilter == null || it.repository == repositoryFilter
    }
    val visiblePlugins = when (tab) {
        ExtTab.All -> inRepository.filter(::matches)
        ExtTab.Installed -> inRepository
            .filter { it.downloadLocation != null }.filter(::matches)
        ExtTab.NotInstalled -> inRepository
            .filter { it.downloadLocation == null }.filter(::matches)
        ExtTab.Repositories -> emptyList()
    }
    val visibleRepositories = repositories.filter {
        needle.isEmpty() || it.info.name.contains(needle, ignoreCase = true)
    }
    val loading = repositories.any { it.status is RepositoryStatus.Loading }

    AddRepositoryDialogUi(dialog = state.addDialog, onAction = onAction)
    UpdateAllDialogUi(state = state, onAction = onAction)

    pluginToRemove?.let { plugin ->
        ConfirmDialog(
            title = "تشيل «${plugin.info.name}»؟",
            body = "الإضافة هتتشال من جهازك، وتقدر تثبّتها تاني في أي وقت.",
            confirm = "شيلها",
            onDismiss = { pluginToRemove = null },
            onConfirm = {
                onAction(ExtensionsAction.DeletePlugin(plugin.uuid))
                pluginToRemove = null
            },
        )
    }
    repositoryToDelete?.let { repository ->
        ConfirmDialog(
            title = "تمسح مستودع «${repository.info.name}»؟",
            body = "المستودع هيتشال من القائمة. الإضافات المثبتة منه هتفضل " +
                "شغالة لحد ما تشيلها بنفسك.",
            confirm = "امسحه",
            onDismiss = { repositoryToDelete = null },
            onConfirm = {
                onAction(ExtensionsAction.DeleteRepository(repository.uuid))
                if (repositoryFilter == repository.uuid) repositoryFilter = null
                repositoryToDelete = null
            },
        )
    }

    LazyColumn(
        Modifier.fillMaxSize().background(Obsidian),
        contentPadding = PaddingValues(bottom = 48.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Column(
                Modifier.padding(start = Pad, end = Pad, top = 20.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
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
                            .clickable(onClick = onBack),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(
                                R.drawable.ic_baseline_arrow_back_24,
                            ),
                            contentDescription = "رجوع",
                            tint = Ivory,
                            modifier = Modifier.size(20.dp)
                                .scale(scaleX = -1f, scaleY = 1f),
                        )
                    }
                    Column {
                        Text(
                            text = "الإضافات",
                            color = Ivory,
                            fontSize = 28.sp,
                            fontWeight = FontWeight.ExtraBold,
                        )
                        Text(
                            text = "مثبت ${installed.size} من ${allPlugins.size} إضافة" +
                                " · ${repositories.size} مستودع",
                            color = Muted,
                            fontSize = 13.sp,
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
                SearchField(query = query, onQuery = { query = it })
                Spacer(Modifier.height(6.dp))
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    ExtTab.entries.forEach { option ->
                        val count = when (option) {
                            ExtTab.Installed -> installed.size
                            ExtTab.All -> allPlugins.size
                            ExtTab.NotInstalled -> allPlugins.size - installed.size
                            ExtTab.Repositories -> repositories.size
                        }
                        Chip(
                            label = "${option.label} · $count",
                            active = tab == option,
                        ) { tab = option }
                    }
                }
                repositoryFilter?.let { filter ->
                    val name = repositories.firstOrNull { it.uuid == filter }
                        ?.info?.name
                    if (name != null && tab != ExtTab.Repositories) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Chip(label = name, active = true) {
                                repositoryFilter = null
                            }
                            Icon(
                                painter = painterResource(
                                    R.drawable.ic_baseline_close_24,
                                ),
                                contentDescription = "شيل فلتر المستودع",
                                tint = Muted,
                                modifier = Modifier
                                    .size(18.dp)
                                    .clickable { repositoryFilter = null },
                            )
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PillButton(label = "ضيف مستودع", filled = true) {
                        onAction(
                            ExtensionsAction.SetRepositoryDialog(
                                AddRepositoryDialog(url = ""),
                            ),
                        )
                    }
                    PillButton(label = "حدّث الكل", filled = false) {
                        onAction(ExtensionsAction.UpdateAllPlugins)
                    }
                }
                if (loading) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        CircularProgressIndicator(
                            color = AccentRed,
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(18.dp),
                        )
                        Text(
                            text = "بنحمّل المستودعات…",
                            color = Muted,
                            fontSize = 13.sp,
                        )
                    }
                }
                Spacer(Modifier.height(2.dp))
            }
        }

        if (tab == ExtTab.Repositories) {
            if (visibleRepositories.isEmpty() && !loading) {
                item {
                    EmptyText(
                        if (needle.isEmpty()) {
                            "مفيش مستودعات لسه — ضيف مستودع عشان تبدأ تثبّت إضافات."
                        } else {
                            "مفيش مستودع بيطابق «$needle»."
                        },
                    )
                }
            }
            items(visibleRepositories, key = { it.uuid.toString() }) { repository ->
                RepositoryCard(
                    repository = repository,
                    pluginCount = state.plugins.state
                        .repositories[repository.uuid]?.total,
                    modifier = Modifier.padding(horizontal = Pad),
                    onReload = {
                        onAction(ExtensionsAction.ReloadRepository(repository.uuid))
                    },
                    onDelete = { repositoryToDelete = repository },
                    onOpen = {
                        repositoryFilter = repository.uuid
                        tab = ExtTab.All
                    },
                )
            }
        } else {
            if (visiblePlugins.isEmpty() && !loading) {
                item {
                    EmptyText(
                        when {
                            needle.isNotEmpty() ->
                                "مفيش إضافة بتطابق «$needle»."
                            tab == ExtTab.Installed ->
                                "مفيش إضافات مثبتة لسه — روح لتبويب «الكل» وثبّت اللي يعجبك."
                            else -> "مفيش إضافات هنا."
                        },
                    )
                }
            }
            items(visiblePlugins, key = { it.uuid.toString() }) { plugin ->
                PluginCard(
                    plugin = plugin,
                    modifier = Modifier.padding(horizontal = Pad),
                    onInstall = {
                        onAction(ExtensionsAction.DownloadPlugin(plugin.uuid))
                    },
                    onRemove = { pluginToRemove = plugin },
                    onCancelDownload = {
                        onAction(
                            ExtensionsAction.CancelPluginDownloader(plugin.uuid),
                        )
                    },
                )
            }
        }
    }
}

@Composable
private fun PluginCard(
    plugin: Plugin,
    modifier: Modifier = Modifier,
    onInstall: () -> Unit,
    onRemove: () -> Unit,
    onCancelDownload: () -> Unit,
) {
    val isInstalled = plugin.downloadLocation != null
    val disabledByAuthor = plugin.info.status == PROVIDER_STATUS_DOWN
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Panel)
            .border(1.dp, Line, RoundedCornerShape(16.dp))
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier
                .size(46.dp)
                .clip(RoundedCornerShape(13.dp))
                .background(Graphite),
            contentAlignment = Alignment.Center,
        ) {
            if (!plugin.info.iconUrl.isNullOrBlank()) {
                AsyncImage(
                    model = plugin.info.iconUrl,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Icon(
                    painter = painterResource(
                        if (disabledByAuthor) {
                            R.drawable.extension_off_24px
                        } else {
                            R.drawable.extension_24px
                        },
                    ),
                    contentDescription = null,
                    tint = Muted,
                    modifier = Modifier.size(23.dp),
                )
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = plugin.info.name,
                color = Ivory,
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val meta = listOfNotNull(
                "إصدار ${plugin.info.version}",
                plugin.info.language?.takeIf { it.isNotBlank() }
                    ?.let { getNameNextToFlagEmoji(it) ?: it },
                plugin.info.tvTypes.take(3)
                    .mapNotNull { mediaLabel(it) }
                    .takeIf { it.isNotEmpty() }
                    ?.joinToString("، "),
                when {
                    disabledByAuthor -> "موقّفة من صاحبها"
                    isInstalled -> "مثبتة ✓"
                    else -> null
                },
            ).joinToString(" · ")
            Text(
                text = meta,
                color = if (disabledByAuthor) AccentRed else Muted,
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            plugin.info.description?.takeIf { it.isNotBlank() }?.let {
                Text(
                    text = it,
                    color = Faint,
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            when (val status = plugin.status) {
                is PluginStatus.Downloading -> {
                    Spacer(Modifier.height(4.dp))
                    val total = status.total
                    if (total != null && total > 0) {
                        LinearProgressIndicator(
                            progress = {
                                (status.progress.toFloat() / total)
                                    .coerceIn(0f, 1f)
                            },
                            color = AccentRed,
                            trackColor = Line,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    } else {
                        LinearProgressIndicator(
                            color = AccentRed,
                            trackColor = Line,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    Text(
                        text = "بنثبّت…",
                        color = Muted,
                        fontSize = 12.sp,
                    )
                }
                is PluginStatus.Failed -> Text(
                    text = "التثبيت فشل — حاول تاني",
                    color = AccentRed,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                )
                PluginStatus.Idle -> Unit
            }
        }
        when {
            plugin.status is PluginStatus.Downloading ->
                PillButton(label = "إلغاء", filled = false, onClick = onCancelDownload)
            isInstalled ->
                PillButton(label = "شيلها", filled = false, onClick = onRemove)
            disabledByAuthor -> Unit // author-disabled: nothing honest to offer
            else -> PillButton(label = "ثبّت", filled = true, onClick = onInstall)
        }
    }
}

@Composable
private fun RepositoryCard(
    repository: Repository,
    pluginCount: Int?,
    modifier: Modifier = Modifier,
    onReload: () -> Unit,
    onDelete: () -> Unit,
    onOpen: () -> Unit,
) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(Panel)
            .border(1.dp, Line, RoundedCornerShape(16.dp))
            .clickable(onClick = onOpen)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                Modifier
                    .size(46.dp)
                    .clip(CircleShape)
                    .background(Graphite),
                contentAlignment = Alignment.Center,
            ) {
                if (!repository.info.iconUrl.isNullOrBlank()) {
                    AsyncImage(
                        model = repository.info.iconUrl,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    Icon(
                        painter = painterResource(R.drawable.extension_24px),
                        contentDescription = null,
                        tint = Muted,
                        modifier = Modifier.size(23.dp),
                    )
                }
            }
            Column(Modifier.weight(1f)) {
                Text(
                    text = repository.info.name,
                    color = Ivory,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = when (repository.status) {
                        RepositoryStatus.Loading -> "بنحمّل…"
                        is RepositoryStatus.Failure -> "المستودع مردّش — جرّب تحدّثه"
                        RepositoryStatus.Success ->
                            if (pluginCount != null) {
                                "$pluginCount إضافة"
                            } else {
                                "جاهز"
                            }
                    },
                    color = if (repository.status is RepositoryStatus.Failure) {
                        AccentRed
                    } else {
                        Muted
                    },
                    fontSize = 12.sp,
                    maxLines = 1,
                )
                repository.info.description?.takeIf { it.isNotBlank() }?.let {
                    Text(
                        text = it,
                        color = Faint,
                        fontSize = 12.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PillButton(label = "شوف إضافاته", filled = true, onClick = onOpen)
            PillButton(label = "حدّثه", filled = false, onClick = onReload)
            PillButton(label = "امسحه", filled = false, onClick = onDelete)
        }
    }
}

@Composable
private fun AddRepositoryDialogUi(
    dialog: AddRepositoryDialog?,
    onAction: (ExtensionsAction) -> Unit,
) {
    if (dialog == null) return
    // The URL lives in the view-model dialog state, so loading/error
    // updates never reset what was typed.
    val url = dialog.url
    AlertDialog(
        onDismissRequest = {
            if (!dialog.loading) {
                onAction(ExtensionsAction.SetRepositoryDialog(null))
            }
        },
        containerColor = Panel,
        shape = RoundedCornerShape(18.dp),
        title = {
            Text(
                text = "ضيف مستودع",
                color = Ivory,
                fontSize = 18.sp,
                fontWeight = FontWeight.ExtraBold,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "الصق رابط المستودع (رابط GitHub أو ملف repo.json) " +
                        "وهنضيف إضافاته لقائمتك.",
                    color = Muted,
                    fontSize = 13.sp,
                    lineHeight = 19.sp,
                )
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(50.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Graphite)
                        .border(1.dp, Line, RoundedCornerShape(12.dp))
                        .padding(horizontal = 14.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    BasicTextField(
                        value = url,
                        onValueChange = { value ->
                            onAction(
                                ExtensionsAction.SetRepositoryDialog(
                                    dialog.copy(url = value, error = null),
                                ),
                            )
                        },
                        singleLine = true,
                        enabled = !dialog.loading,
                        textStyle = TextStyle(color = Ivory, fontSize = 14.sp),
                        cursorBrush = SolidColor(AccentRed),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (url.isBlank()) {
                        Text(
                            text = "https://…",
                            color = Faint,
                            fontSize = 14.sp,
                        )
                    }
                }
                if (dialog.loading) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        CircularProgressIndicator(
                            color = AccentRed,
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(18.dp),
                        )
                        Text(
                            text = "بنضيف المستودع…",
                            color = Muted,
                            fontSize = 13.sp,
                        )
                    }
                }
                dialog.error?.let { error ->
                    Text(
                        text = "مقدرناش نضيف المستودع ده. اتأكد من الرابط " +
                            "وحاول تاني." +
                            (error.message?.takeIf { it.isNotBlank() }
                                ?.let { "\n$it" } ?: ""),
                        color = AccentRed,
                        fontSize = 13.sp,
                        lineHeight = 19.sp,
                    )
                }
            }
        },
        confirmButton = {
            PillButton(
                label = "ضيفه",
                filled = true,
                enabled = url.isNotBlank() && !dialog.loading,
            ) {
                onAction(ExtensionsAction.DownloadRepositoryWithDialog(url.trim()))
            }
        },
        dismissButton = {
            PillButton(label = "إلغاء", filled = false) {
                onAction(ExtensionsAction.SetRepositoryDialog(null))
            }
        },
    )
}

@Composable
private fun UpdateAllDialogUi(
    state: ExtensionsState,
    onAction: (ExtensionsAction) -> Unit,
) {
    val dialog = state.updateAllPluginsDialog ?: return
    AlertDialog(
        onDismissRequest = { },
        containerColor = Panel,
        shape = RoundedCornerShape(18.dp),
        title = {
            Text(
                text = "بنحدّث الإضافات",
                color = Ivory,
                fontSize = 18.sp,
                fontWeight = FontWeight.ExtraBold,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                LinearProgressIndicator(
                    progress = {
                        if (dialog.total > 0) {
                            (dialog.progress.toFloat() / dialog.total)
                                .coerceIn(0f, 1f)
                        } else {
                            0f
                        }
                    },
                    color = AccentRed,
                    trackColor = Line,
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(
                    text = "خلّصنا ${dialog.progress} من ${dialog.total}" +
                        if (dialog.failed > 0) {
                            " · فشل ${dialog.failed}"
                        } else {
                            ""
                        },
                    color = Muted,
                    fontSize = 13.sp,
                )
            }
        },
        confirmButton = {
            PillButton(label = "إلغاء التحديث", filled = false) {
                onAction(ExtensionsAction.CancelPluginsUpdate)
            }
        },
    )
}

@Composable
private fun ConfirmDialog(
    title: String,
    body: String,
    confirm: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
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
            Text(
                text = body,
                color = Muted,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
        },
        confirmButton = {
            PillButton(label = confirm, filled = true, onClick = onConfirm)
        },
        dismissButton = {
            PillButton(label = "لأ، خلّيها", filled = false, onClick = onDismiss)
        },
    )
}

private fun mediaLabel(type: TvType): String? = when (type) {
    TvType.Movie, TvType.AnimeMovie -> "أفلام"
    TvType.TvSeries -> "مسلسلات"
    TvType.Anime, TvType.OVA -> "أنمي"
    TvType.Cartoon -> "كرتون"
    TvType.Documentary -> "وثائقيات"
    TvType.AsianDrama -> "دراما آسيوية"
    TvType.Live -> "بث مباشر"
    else -> null
}

@Composable
private fun PillButton(
    label: String,
    filled: Boolean,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .clip(RoundedCornerShape(50))
            .background(
                when {
                    !enabled -> Graphite
                    filled -> AccentRed
                    else -> Graphite
                },
            )
            .border(
                width = 1.dp,
                color = if (filled && enabled) Color.Transparent else Line,
                shape = RoundedCornerShape(50),
            )
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 9.dp),
    ) {
        Text(
            text = label,
            color = when {
                !enabled -> Faint
                filled -> Color.White
                else -> Ivory
            },
            fontSize = 13.sp,
            fontWeight = FontWeight.ExtraBold,
            maxLines = 1,
        )
    }
}

@Composable
private fun Chip(label: String, active: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .height(36.dp)
            .clip(RoundedCornerShape(50))
            .background(if (active) AccentRed.copy(alpha = 0.15f) else Graphite)
            .border(
                width = 1.dp,
                color = if (active) AccentRed.copy(alpha = 0.5f) else Color.Transparent,
                shape = RoundedCornerShape(50),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            color = if (active) Ivory else Muted,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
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
                Text(text = "دوّر في الإضافات", color = Faint, fontSize = 15.sp)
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
private fun EmptyText(text: String) {
    Box(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 32.dp, vertical = 36.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            color = Muted,
            fontSize = 14.sp,
            lineHeight = 21.sp,
        )
    }
}
