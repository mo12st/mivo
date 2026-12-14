/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Premium bottom navigation, matched to the desktop sidebar (.ni): a
 * near-opaque obsidian bar (blur-like, no blur pass), the active tab washed
 * in the red 17%->4% gradient with a red icon, ivory label and a short red
 * indicator; inactive tabs in desktop muted. Four tabs, one line set on a
 * 24px grid with a 1.8 stroke (desktop svg.i).
 *
 * 68dp is the resting height, not a cap: the bar grows with a larger system
 * font scale instead of clipping a label. The system navigation inset is
 * applied as padding on the host view, not here, because Compose's
 * navigationBars inset resolves to zero inside this view edge-to-edge.
 */
private fun barPath(data: String): Path = PathParser().parsePathString(data).toPath()

private fun DrawScope.mark(data: String, color: Color) {
    drawPath(
        barPath(data),
        color,
        style = Stroke(width = 1.8f, cap = StrokeCap.Round, join = StrokeJoin.Round)
    )
}

/** One icon set, four marks, same grid and weight. */
private fun DrawScope.barMark(index: Int, tint: Color) {
    when (index) {
        0 -> {
            // home: roof over an open body
            mark("M3.9,11.3 L12,4.4 L20.1,11.3", tint)
            mark("M6.4,10.2 V19.6 H17.6 V10.2", tint)
        }
        1 -> {
            // search: a lens and its handle
            drawCircle(color = tint, radius = 6.6f, center = Offset(10.6f, 10.6f), style = Stroke(width = 1.8f))
            mark("M15.4,15.4 L19.6,19.6", tint)
        }
        2 -> {
            // library: a bookmark
            mark("M6.6,4.4 H17.4 V19.6 L12,15.4 L6.6,19.6 Z", tint)
        }
        else -> {
            // you: a head and shoulders
            drawCircle(color = tint, radius = 3.6f, center = Offset(12f, 8.4f), style = Stroke(width = 1.8f))
            mark("M5.4,19.6 C6.2,16.2 9.0,14.4 12.0,14.4 C15.0,14.4 17.8,16.2 18.6,19.6", tint)
        }
    }
}

@Composable
private fun BarTab(
    modifier: Modifier,
    index: Int,
    label: String,
    active: Boolean,
    onClick: () -> Unit,
) {
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    // Desktop .ni.on gradient runs from the inline-start edge; mirror in RTL.
    val activeBrush = if (rtl) {
        Brush.horizontalGradient(
            listOf(MiraColors.Red.copy(alpha = 0.04f), MiraColors.Red.copy(alpha = 0.17f))
        )
    } else {
        MivoNetflix.navActiveBrush
    }
    Column(
        modifier = modifier
            .padding(horizontal = 3.dp, vertical = 6.dp)
            .clip(RoundedCornerShape(12.dp))
            .then(
                if (active) Modifier.background(activeBrush) else Modifier
            )
            .clickable(onClick = onClick)
            .heightIn(min = 56.dp)
            .padding(vertical = 6.dp, horizontal = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Canvas(modifier = Modifier.size(24.dp)) {
            val s = size.minDimension / 24f
            scale(s, s, pivot = Offset.Zero) {
                barMark(index, if (active) MiraToken.signal else MiraToken.textSecondary)
            }
        }
        Spacer(Modifier.height(3.dp))
        MiraText(
            text = label,
            style = MiraTypeTokens.Tab,
            color = if (active) MiraToken.textPrimary else MiraToken.textSecondary,
            maxLines = 1,
            fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
            fontSize = 12.sp,
            letterSpacing = 0.sp,
        )
        Spacer(Modifier.height(4.dp))
        // The red indicator: a short rounded rule, centred under the label.
        Box(
            modifier = Modifier
                .width(18.dp)
                .height(3.dp)
                .clip(RoundedCornerShape(3.dp))
                .background(if (active) MiraToken.signal else Color.Transparent)
        )
    }
}

/**
 * @param items menu id to label, in menu order
 * @param selected the menu id that is showing
 */
@Composable
fun MiraBottomBar(
    items: List<Pair<Int, String>>,
    selected: Int,
    onSelect: (Int) -> Unit,
    bottomInset: Dp = 0.dp,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            // Blur-like dark chrome: graphite lifting off near-opaque obsidian.
            .background(
                Brush.verticalGradient(
                    listOf(
                        MiraColors.Graphite.copy(alpha = 0.92f),
                        MiraToken.chromeBar,
                    )
                )
            )
    ) {
        // the bar's top edge, one hairline (desktop --line)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(MiraToken.borderSubtle)
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MiraScale.s2),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            items.forEachIndexed { index, item ->
                BarTab(
                    modifier = Modifier.weight(1f),
                    index = index,
                    label = item.second,
                    active = item.first == selected,
                    onClick = { onSelect(item.first) },
                )
            }
        }
        Spacer(Modifier.height(bottomInset.coerceAtLeast(0.dp)))
    }
}
