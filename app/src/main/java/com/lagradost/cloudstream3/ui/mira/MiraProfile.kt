/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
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
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MiraColors.Obsidian)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = MiraSpace.Screen)
    ) {
        Spacer(Modifier.height(20.dp))

        // Desktop brand row: gem lockup, then the page title.
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            MiraText(text = stringResource(R.string.mira_profile_title), style = MiraType.Screen)
            MiraGemMark(width = 76.dp)
        }

        Spacer(Modifier.height(20.dp))

        // Identity card: graphite group with a crimson depth wash at the
        // inline-end corner (desktop .wrap-card), gem-gradient avatar.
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
                .padding(horizontal = 18.dp, vertical = 18.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MiraAvatar(
                initial = name.trim().take(1).uppercase(),
                size = 60.dp,
            )
            Spacer(Modifier.width(14.dp))
            Column(modifier = Modifier.weight(1f)) {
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

        Spacer(Modifier.height(MiraSpace.CardGap))

        // Destinations as one graphite group (desktop .grp): hairline
        // dividers between rows, forward chevron mirrored for RTL/LTR.
        if (rows.isNotEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(MiraShape.Card)
                    .background(MiraColors.Bg2)
                    .border(1.dp, MiraColors.Line, MiraShape.Card)
                    .padding(horizontal = 6.dp, vertical = 4.dp)
            ) {
                rows.forEachIndexed { index, row ->
                    if (index > 0) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp)
                                .height(1.dp)
                                .background(MiraColors.Line)
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(MiraShape.Button)
                            .clickable(onClick = row.onClick)
                            .padding(vertical = 16.dp, horizontal = 12.dp),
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
                        MiraText(
                            text = if (rtl) "\u2039" else "\u203a",
                            style = MiraType.Section,
                            color = MiraColors.Muted,
                        )
                    }
                }
            }
        }

        taste?.takeIf { !it.isEmpty }?.let { stats ->
            MiraTasteWrappedCard(stats, horizontalPadding = 0.dp)
        }

        Spacer(Modifier.height(MiraSpace.Bottom))
    }
}
