/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.foundation.background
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.res.stringResource
import com.mira.app.R

/** One destination on the profile, exactly as the identity draws it: a word and a chevron. */
data class MiraProfileRow(
    val title: String,
    val onClick: () -> Unit,
)

/**
 * الملف الشخصي, from page 17 of the identity: the wordmark as the avatar, the name, and three
 * rows. The name is his and it is editable in place; nothing here is a placeholder that stays.
 */
@Composable
fun MiraProfile(
    name: String,
    onNameChange: (String) -> Unit,
    rows: List<MiraProfileRow>,
    hint: String,
    /** Taste DNA + Cinema Wrapped from the real library; hidden while empty. */
    taste: MiraTasteStats? = null,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiraColors.Obsidian)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = MiraSpace.Screen)
    ) {
        Spacer(Modifier.height(MiraSpace.Block))

        MiraText(text = stringResource(R.string.mira_profile_title), style = MiraType.Screen)

        Spacer(Modifier.height(MiraSpace.Block))

        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(64.dp)
                    .clip(CircleShape)
                    .background(MiraColors.Graphite),
                contentAlignment = Alignment.Center,
            ) {
                // The wordmark drawable is the whole logo; keep its own
                // colours (including the red triangle) instead of tinting
                // it Ivory, and size it wide so the letters stay legible.
                Icon(
                    painter = painterResource(R.drawable.ic_mira_mark_24),
                    contentDescription = null,
                    tint = Color.Unspecified,
                    modifier = Modifier
                        .width(48.dp)
                        .height(21.dp),
                )
            }
            Spacer(Modifier.width(16.dp))
            Column(modifier = Modifier.fillMaxWidth()) {
                BasicTextField(
                    value = name,
                    onValueChange = onNameChange,
                    singleLine = true,
                    textStyle = MiraType.Section.forScript(name).copy(
                        color = MiraColors.Ivory,
                    ),
                    // Every other text field in the app uses the Signal
                    // cursor; without it the caret is invisible on Obsidian.
                    cursorBrush = SolidColor(MiraColors.Red),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (name.isBlank()) {
                    MiraText(text = hint, style = MiraType.Meta)
                }
            }
        }

        Spacer(Modifier.height(MiraSpace.Block))

        rows.forEach { row ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(MiraShape.Card)
                    .clickable(onClick = row.onClick)
                    .padding(vertical = 18.dp, horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                MiraText(
                    text = row.title,
                    style = MiraType.RowTitle,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                MiraText(text = "‹", style = MiraType.RowTitle, color = MiraColors.Muted)
            }
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(MiraColors.Line)
            )
        }

        taste?.takeIf { !it.isEmpty }?.let { stats ->
            MiraTasteWrappedCard(stats, horizontalPadding = 0.dp)
        }

        Spacer(Modifier.height(MiraSpace.Bottom))
    }
}
