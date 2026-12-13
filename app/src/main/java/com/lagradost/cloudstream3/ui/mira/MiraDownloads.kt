/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import com.mira.app.R
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.res.stringResource
import coil3.compose.AsyncImage
import androidx.compose.material3.CircularProgressIndicator

/**
 * One downloaded title as the screen needs it. The fragment maps its downloader types into this,
 * so the screen itself never reaches into the download subsystem and cannot drift from it.
 */
data class MiraDownloadRow(
    val id: Int,
    val name: String,
    val poster: String?,
    val detail: String,
    val progress: Float?,
    val status: String? = null,
    val failed: Boolean = false,
    val selected: Boolean,
)

/**
 * التحميلات: what is on the phone, how much room it takes, and the same delete flow the old
 * screen had. Red appears only on the one destructive action, as everywhere else in MIRA.
 */
@Composable
fun MiraDownloads(
    rows: List<MiraDownloadRow>,
    loading: Boolean = false,
    usedText: String,
    freeText: String,
    appText: String,
    usedFraction: Float,
    emptyTitle: String,
    emptyBody: String,
    selectedCount: Int,
    allSelected: Boolean,
    onOpen: (Int) -> Unit,
    onToggleSelect: (Int) -> Unit,
    onDeleteSelected: () -> Unit,
    onCancelSelection: () -> Unit,
    onToggleAll: () -> Unit,
) {
    val selecting = selectedCount > 0
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiraColors.Obsidian)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(
                    start = MiraSpace.Screen,
                    end = MiraSpace.Screen,
                    top = MiraSpace.Block,
                    bottom = 8.dp
                )
        ) {
            MiraText(text = stringResource(R.string.mira_downloads_title), style = MiraType.Screen)
            Spacer(Modifier.height(6.dp))
            MiraText(
                text = if (selecting) stringResource(R.string.mira_downloads_selected, selectedCount) else usedText,
                style = MiraType.Meta,
            )
        }

        if (selecting) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MiraSpace.Screen, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MiraPillButton(text = stringResource(R.string.mira_downloads_delete), onClick = onDeleteSelected)
                MiraPillButton(
                    text = if (allSelected) stringResource(R.string.mira_downloads_deselect_all) else stringResource(R.string.mira_downloads_select_all),
                    onClick = onToggleAll,
                    filled = false,
                )
                Spacer(Modifier.weight(1f))
                MiraText(
                    text = stringResource(R.string.mira_downloads_cancel),
                    style = MiraType.Button,
                    color = MiraColors.Muted,
                    modifier = Modifier
                        .clip(MiraShape.Pill)
                        .clickable(onClick = onCancelSelection)
                        .padding(horizontal = 12.dp, vertical = 8.dp)
                )
            }
        } else {
            StorageCard(usedText = usedText, freeText = freeText, appText = appText, fraction = usedFraction)
        }

        if (loading && rows.isEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MiraSpace.Screen, vertical = 48.dp),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CircularProgressIndicator(
                    color = MiraColors.Red,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(Modifier.width(12.dp))
                MiraText(
                    text = stringResource(R.string.mira_downloads_loading),
                    style = MiraType.Body,
                    color = MiraColors.Muted,
                )
            }
        } else if (rows.isEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = MiraSpace.Screen, vertical = 48.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                MiraText(text = emptyTitle, style = MiraType.Section)
                Spacer(Modifier.height(8.dp))
                MiraText(
                    text = emptyBody,
                    style = MiraType.Body,
                    color = MiraColors.Muted,
                )
            }
        } else {
            LazyColumn(modifier = Modifier.fillMaxSize()) {
                items(rows, key = { it.id }) { row ->
                    DownloadRow(
                        row = row,
                        selecting = selecting,
                        onOpen = { onOpen(row.id) },
                        onToggle = { onToggleSelect(row.id) },
                    )
                }
            }
        }
    }
}

@Composable
private fun StorageCard(
    usedText: String,
    freeText: String,
    appText: String,
    fraction: Float,
) {
    MiraCard(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MiraSpace.Screen, vertical = 8.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            MiraText(text = usedText, style = MiraType.RowTitle)
            Spacer(Modifier.height(10.dp))
            MiraProgressBar(fraction = fraction)
            Spacer(Modifier.height(10.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                MiraText(text = freeText, style = MiraType.Meta)
                MiraText(text = appText, style = MiraType.Meta)
            }
        }
    }
}

@Composable
private fun DownloadRow(
    row: MiraDownloadRow,
    selecting: Boolean,
    onOpen: () -> Unit,
    onToggle: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .combinedClickable(
                onClick = { if (selecting) onToggle() else onOpen() },
                onLongClick = onToggle,
            )
            .padding(horizontal = MiraSpace.Screen, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(width = 56.dp, height = 84.dp)
                .clip(MiraShape.Poster)
                .background(MiraColors.Graphite)
        ) {
            if (!row.poster.isNullOrBlank()) {
                AsyncImage(
                    model = row.poster,
                    contentDescription = row.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            MiraText(
                text = row.name,
                style = MiraType.RowTitle,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(4.dp))
            MiraText(text = row.detail, style = MiraType.Meta, maxLines = 1)
            if (!row.status.isNullOrBlank()) {
                Spacer(Modifier.height(2.dp))
                MiraText(
                    text = row.status,
                    style = MiraType.Meta,
                    color = if (row.failed) MiraColors.Red else MiraColors.Muted,
                    maxLines = 1,
                )
            }
            if (row.progress != null) {
                Spacer(Modifier.height(8.dp))
                MiraProgressBar(fraction = row.progress)
            }
        }
        Spacer(Modifier.width(12.dp))
        if (row.selected) {
            Box(
                modifier = Modifier
                    .size(14.dp)
                    .clip(CircleShape)
                    .background(MiraColors.Red)
            )
        }
    }
}
