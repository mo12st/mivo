/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.settings.extensions

import androidx.compose.foundation.background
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.mira.app.R
import com.lagradost.cloudstream3.PROVIDER_STATUS_DOWN
import com.lagradost.cloudstream3.ui.mira.MiraColors
import com.lagradost.cloudstream3.ui.mira.MiraPillButton
import com.lagradost.cloudstream3.ui.mira.MiraShape
import com.lagradost.cloudstream3.ui.mira.MiraSpace
import com.lagradost.cloudstream3.ui.mira.MiraText
import com.lagradost.cloudstream3.ui.mira.MiraType
import com.lagradost.cloudstream3.utils.SubtitleHelper.getNameNextToFlagEmoji
import com.mira.shared.viewmodels.AddRepositoryDialog
import com.mira.shared.viewmodels.ExtensionsAction
import com.mira.shared.viewmodels.ExtensionsState
import com.mira.shared.viewmodels.Plugin
import com.mira.shared.viewmodels.PluginStatus
import com.mira.shared.viewmodels.Repository
import com.mira.shared.viewmodels.RepositoryStatus
import kotlin.uuid.Uuid

private enum class ExtTab { All, Installed, NotInstalled, Repositories }

/**
 * The Mivo extensions surface (phone), replacing the stock English screen. It drives the exact
 * same [ExtensionsState]/[ExtensionsAction] view-model as the stock screen, so installing,
 * removing, updating and adding repositories go through the existing plugin manager untouched.
 *
 * There is deliberately no enable/disable switch: the plugin manager has no user-level
 * enable/disable API — a plugin's disabled state is set by its author (status ==
 * [PROVIDER_STATUS_DOWN]) — so that state is shown as a badge instead of a fake toggle.
 * Extension/repository names appear here because this is their management surface; they are
 * not shown anywhere else in the app.
 */
@Composable
fun MivoExtensions(state: ExtensionsState, onAction: (ExtensionsAction) -> Unit) {
    var tab by remember { mutableStateOf(ExtTab.Installed) }
    var query by remember { mutableStateOf("") }
    var pluginToRemove by remember { mutableStateOf<Plugin?>(null) }
    var repositoryToDelete by remember { mutableStateOf<Repository?>(null) }
    // Local repository filter: deliberately not the view-model's search mode, so leaving
    // this screen never leaves the stock (TV) screen filtered behind our back.
    var repositoryFilter by remember { mutableStateOf<Uuid?>(null) }

    val allPlugins = remember(state.plugins.data) {
        state.plugins.data.values.sortedBy { it.info.name.lowercase() }
    }
    val installed = allPlugins.filter { it.downloadLocation != null }
    val repositories = remember(state.repositories.data) {
        state.repositories.data.values.sortedBy { it.info.name.lowercase() }
    }
    val trimmed = query.trim()
    fun matches(plugin: Plugin) =
        trimmed.isEmpty() || plugin.info.name.contains(trimmed, ignoreCase = true)
    val inRepository = allPlugins.filter {
        repositoryFilter == null || it.repository == repositoryFilter
    }
    val visiblePlugins = when (tab) {
        ExtTab.All -> inRepository.filter(::matches)
        ExtTab.Installed -> inRepository.filter { it.downloadLocation != null }.filter(::matches)
        ExtTab.NotInstalled -> inRepository.filter { it.downloadLocation == null }.filter(::matches)
        ExtTab.Repositories -> emptyList()
    }
    val visibleRepositories = repositories.filter {
        trimmed.isEmpty() || it.info.name.contains(trimmed, ignoreCase = true)
    }
    val loading = repositories.any { it.status is RepositoryStatus.Loading }

    AddRepositoryDialogMivo(dialog = state.addDialog, onAction = onAction)
    UpdateDialogMivo(state = state, onAction = onAction)

    pluginToRemove?.let { plugin ->
        ConfirmDialog(
            title = stringResource(R.string.mivo_ext_delete_plugin_title),
            description = stringResource(R.string.mivo_ext_delete_plugin_desc),
            confirmText = stringResource(R.string.mivo_ext_remove),
            onDismiss = { pluginToRemove = null },
            onConfirm = {
                onAction(ExtensionsAction.DeletePlugin(plugin.uuid))
                pluginToRemove = null
            },
        )
    }
    repositoryToDelete?.let { repository ->
        ConfirmDialog(
            title = stringResource(R.string.mivo_ext_delete_repo_title),
            description = stringResource(R.string.mivo_ext_delete_repo_desc),
            confirmText = stringResource(R.string.mivo_ext_delete),
            onDismiss = { repositoryToDelete = null },
            onConfirm = {
                onAction(ExtensionsAction.DeleteRepository(repository.uuid))
                repositoryToDelete = null
            },
        )
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MiraColors.Obsidian)
            .padding(horizontal = 16.dp),
        contentPadding = PaddingValues(bottom = MiraSpace.Bottom),
        verticalArrangement = Arrangement.spacedBy(MiraSpace.CardGap),
    ) {
        item {
            Column {
                Spacer(Modifier.height(18.dp))
                MiraText(
                    text = stringResource(R.string.mivo_ext_title),
                    style = MiraType.Screen,
                    color = MiraColors.Ivory,
                )
                MiraText(
                    text = stringResource(R.string.mivo_ext_subtitle),
                    style = MiraType.Body,
                    color = MiraColors.Muted,
                )
                Spacer(Modifier.height(6.dp))
                MiraText(
                    text = "${installed.size} ${stringResource(R.string.mivo_ext_counts)} · ${allPlugins.size}",
                    style = MiraType.Label,
                    color = MiraColors.Muted,
                )
                Spacer(Modifier.height(12.dp))
                SearchField(query = query, onQuery = { query = it })
                Spacer(Modifier.height(12.dp))
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    TabChip(stringResource(R.string.mivo_ext_installed), tab == ExtTab.Installed) {
                        tab = ExtTab.Installed
                    }
                    TabChip(stringResource(R.string.mivo_ext_all), tab == ExtTab.All) {
                        tab = ExtTab.All
                    }
                    TabChip(stringResource(R.string.mivo_ext_not_installed), tab == ExtTab.NotInstalled) {
                        tab = ExtTab.NotInstalled
                    }
                    TabChip(stringResource(R.string.mivo_ext_repositories), tab == ExtTab.Repositories) {
                        tab = ExtTab.Repositories
                    }
                }
                repositoryFilter?.let { filter ->
                    val name = repositories.firstOrNull { it.uuid == filter }?.info?.name
                    if (name != null && tab != ExtTab.Repositories) {
                        Spacer(Modifier.height(12.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            TabChip(name, selected = true) { repositoryFilter = null }
                            Spacer(Modifier.width(8.dp))
                            Icon(
                                painter = painterResource(R.drawable.ic_baseline_close_24),
                                contentDescription = null,
                                tint = MiraColors.Muted,
                                modifier = Modifier.size(16.dp)
                                    .clickable { repositoryFilter = null },
                            )
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    MiraPillButton(
                        text = stringResource(R.string.mivo_ext_add_repository),
                        onClick = {
                            onAction(
                                ExtensionsAction.SetRepositoryDialog(AddRepositoryDialog(url = "")),
                            )
                        },
                    )
                    MiraPillButton(
                        text = stringResource(R.string.mivo_ext_update_all),
                        filled = false,
                        onClick = { onAction(ExtensionsAction.UpdateAllPlugins) },
                    )
                }
                if (loading) {
                    Spacer(Modifier.height(12.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(
                            color = MiraColors.Red,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(Modifier.width(10.dp))
                        MiraText(
                            text = stringResource(R.string.mivo_ext_loading),
                            style = MiraType.Body,
                            color = MiraColors.Muted,
                        )
                    }
                }
            }
        }

        if (tab == ExtTab.Repositories) {
            if (visibleRepositories.isEmpty() && !loading) {
                item { EmptyText(stringResource(R.string.mivo_ext_empty_repos)) }
            }
            items(visibleRepositories, key = { it.uuid.toString() }) { repository ->
                RepositoryCard(
                    repository = repository,
                    pluginCount = state.plugins.state.repositories[repository.uuid]?.total,
                    onReload = { onAction(ExtensionsAction.ReloadRepository(repository.uuid)) },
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
                        stringResource(
                            if (tab == ExtTab.Installed) R.string.mivo_ext_empty_installed
                            else R.string.mivo_ext_empty,
                        ),
                    )
                }
            }
            items(visiblePlugins, key = { it.uuid.toString() }) { plugin ->
                PluginCard(
                    plugin = plugin,
                    onInstall = { onAction(ExtensionsAction.DownloadPlugin(plugin.uuid)) },
                    onRemove = { pluginToRemove = plugin },
                    onCancelDownload = {
                        onAction(ExtensionsAction.CancelPluginDownloader(plugin.uuid))
                    },
                )
            }
        }
    }
}

@Composable
private fun PluginCard(
    plugin: Plugin,
    onInstall: () -> Unit,
    onRemove: () -> Unit,
    onCancelDownload: () -> Unit,
) {
    val isInstalled = plugin.downloadLocation != null
    val disabledByAuthor = plugin.info.status == PROVIDER_STATUS_DOWN
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(MiraColors.Graphite, MiraShape.Card)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(44.dp)
                .clip(MiraShape.Poster)
                .background(MiraColors.Obsidian),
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
                        if (disabledByAuthor) R.drawable.extension_off_24px
                        else R.drawable.extension_24px,
                    ),
                    contentDescription = null,
                    tint = MiraColors.Muted,
                    modifier = Modifier.size(22.dp),
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            MiraText(
                text = plugin.info.name,
                style = MiraType.CardTitle,
                color = MiraColors.Ivory,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val meta = listOfNotNull(
                "v${plugin.info.version}",
                plugin.info.language?.takeIf { it.isNotBlank() }
                    ?.let { getNameNextToFlagEmoji(it) ?: it },
                when {
                    disabledByAuthor -> stringResource(R.string.mivo_ext_disabled_badge)
                    isInstalled -> stringResource(R.string.mivo_ext_installed_badge)
                    else -> null
                },
            ).joinToString(" · ")
            MiraText(meta, style = MiraType.Label, color = MiraColors.Muted, maxLines = 1)
            when (val status = plugin.status) {
                is PluginStatus.Downloading -> {
                    Spacer(Modifier.height(6.dp))
                    val total = status.total
                    if (total != null && total > 0) {
                        LinearProgressIndicator(
                            progress = { (status.progress.toFloat() / total).coerceIn(0f, 1f) },
                            color = MiraColors.Red,
                            trackColor = MiraColors.Line,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    } else {
                        LinearProgressIndicator(
                            color = MiraColors.Red,
                            trackColor = MiraColors.Line,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    MiraText(
                        text = stringResource(R.string.mivo_ext_downloading),
                        style = MiraType.Label,
                        color = MiraColors.Muted,
                    )
                }
                is PluginStatus.Failed -> MiraText(
                    text = stringResource(R.string.mivo_ext_failed),
                    style = MiraType.Label,
                    color = MiraColors.Red,
                )
                PluginStatus.Idle -> Unit
            }
        }
        Spacer(Modifier.width(12.dp))
        when {
            plugin.status is PluginStatus.Downloading -> MiraPillButton(
                text = stringResource(R.string.mivo_ext_cancel),
                filled = false,
                onClick = onCancelDownload,
            )
            isInstalled -> MiraPillButton(
                text = stringResource(R.string.mivo_ext_remove),
                filled = false,
                onClick = onRemove,
            )
            disabledByAuthor -> Unit // author-disabled: nothing honest to offer here
            else -> MiraPillButton(
                text = stringResource(R.string.mivo_ext_install),
                onClick = onInstall,
            )
        }
    }
}

@Composable
private fun RepositoryCard(
    repository: Repository,
    pluginCount: Int?,
    onReload: () -> Unit,
    onDelete: () -> Unit,
    onOpen: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(MiraColors.Graphite, MiraShape.Card)
            .clickable(onClick = onOpen)
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(44.dp)
                    .clip(CircleShape)
                    .background(MiraColors.Obsidian),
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
                        tint = MiraColors.Muted,
                        modifier = Modifier.size(22.dp),
                    )
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                MiraText(
                    text = repository.info.name,
                    style = MiraType.CardTitle,
                    color = MiraColors.Ivory,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                MiraText(
                    text = when (repository.status) {
                        RepositoryStatus.Loading -> stringResource(R.string.mivo_ext_loading)
                        is RepositoryStatus.Failure ->
                            stringResource(R.string.mivo_ext_repo_failed)
                        RepositoryStatus.Success -> pluginCount?.toString().orEmpty()
                    },
                    style = MiraType.Label,
                    color = if (repository.status is RepositoryStatus.Failure) {
                        MiraColors.Red
                    } else {
                        MiraColors.Muted
                    },
                )
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            MiraPillButton(
                text = stringResource(R.string.mivo_ext_reload),
                filled = false,
                onClick = onReload,
            )
            MiraPillButton(
                text = stringResource(R.string.mivo_ext_delete),
                filled = false,
                onClick = onDelete,
            )
        }
    }
}

@Composable
private fun AddRepositoryDialogMivo(
    dialog: AddRepositoryDialog?,
    onAction: (ExtensionsAction) -> Unit,
) {
    if (dialog == null) return
    AlertDialog(
        onDismissRequest = { onAction(ExtensionsAction.SetRepositoryDialog(null)) },
        containerColor = MiraColors.Graphite,
        title = {
            MiraText(
                text = stringResource(R.string.mivo_ext_add_repository),
                style = MiraType.CardTitle,
                color = MiraColors.Ivory,
            )
        },
        text = {
            Column {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MiraColors.Obsidian, MiraShape.Pill)
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                ) {
                    BasicTextField(
                        value = dialog.url,
                        onValueChange = { value ->
                            onAction(
                                ExtensionsAction.SetRepositoryDialog(
                                    dialog.copy(url = value, error = null),
                                ),
                            )
                        },
                        singleLine = true,
                        textStyle = MiraType.Body,
                        cursorBrush = SolidColor(MiraColors.Red),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (dialog.url.isBlank()) {
                        MiraText(
                            text = stringResource(R.string.mivo_ext_repo_url_hint),
                            style = MiraType.Body,
                            color = MiraColors.Muted,
                        )
                    }
                }
                if (dialog.loading) {
                    Spacer(Modifier.height(12.dp))
                    LinearProgressIndicator(
                        color = MiraColors.Red,
                        trackColor = MiraColors.Line,
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else if (dialog.error != null) {
                    Spacer(Modifier.height(12.dp))
                    MiraText(
                        text = stringResource(R.string.mivo_ext_repo_error),
                        style = MiraType.Body,
                        color = MiraColors.Red,
                    )
                }
            }
        },
        confirmButton = {
            MiraPillButton(
                text = stringResource(R.string.mivo_ext_add_repository),
                onClick = {
                    onAction(ExtensionsAction.DownloadRepositoryWithDialog(url = dialog.url))
                },
            )
        },
        dismissButton = {
            MiraPillButton(
                text = stringResource(R.string.mivo_ext_cancel),
                filled = false,
                onClick = { onAction(ExtensionsAction.SetRepositoryDialog(null)) },
            )
        },
    )
}

@Composable
private fun UpdateDialogMivo(state: ExtensionsState, onAction: (ExtensionsAction) -> Unit) {
    val dialog = state.updateAllPluginsDialog ?: return
    AlertDialog(
        onDismissRequest = { onAction(ExtensionsAction.CancelPluginsUpdate) },
        containerColor = MiraColors.Graphite,
        title = {
            MiraText(
                text = stringResource(R.string.mivo_ext_updating),
                style = MiraType.CardTitle,
                color = MiraColors.Ivory,
            )
        },
        text = {
            Column {
                MiraText(
                    text = "${dialog.downloaded} / ${dialog.total}",
                    style = MiraType.Body,
                    color = MiraColors.Muted,
                )
                Spacer(Modifier.height(10.dp))
                if (dialog.total > 0) {
                    LinearProgressIndicator(
                        progress = {
                            (dialog.downloaded.toFloat() / dialog.total).coerceIn(0f, 1f)
                        },
                        color = MiraColors.Red,
                        trackColor = MiraColors.Line,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        },
        confirmButton = {
            MiraPillButton(
                text = stringResource(R.string.mivo_ext_cancel),
                filled = false,
                onClick = { onAction(ExtensionsAction.CancelPluginsUpdate) },
            )
        },
    )
}

@Composable
private fun ConfirmDialog(
    title: String,
    description: String,
    confirmText: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MiraColors.Graphite,
        title = { MiraText(title, style = MiraType.CardTitle, color = MiraColors.Ivory) },
        text = { MiraText(description, style = MiraType.Body, color = MiraColors.Muted) },
        confirmButton = { MiraPillButton(text = confirmText, onClick = onConfirm) },
        dismissButton = {
            MiraPillButton(
                text = stringResource(R.string.mivo_ext_cancel),
                filled = false,
                onClick = onDismiss,
            )
        },
    )
}

@Composable
private fun SearchField(query: String, onQuery: (String) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(MiraColors.Graphite, MiraShape.Pill)
            .padding(horizontal = 14.dp, vertical = 12.dp),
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
                    text = stringResource(R.string.mivo_ext_search_hint),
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
private fun TabChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .background(
                if (selected) MiraColors.Ivory else MiraColors.Graphite,
                MiraShape.Pill,
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
    ) {
        MiraText(
            text = label,
            style = MiraType.Button,
            color = if (selected) MiraColors.Obsidian else MiraColors.Muted,
        )
    }
}

@Composable
private fun EmptyText(text: String) {
    MiraText(
        text = text,
        style = MiraType.Body,
        color = MiraColors.Muted,
        modifier = Modifier.padding(vertical = 16.dp),
    )
}
