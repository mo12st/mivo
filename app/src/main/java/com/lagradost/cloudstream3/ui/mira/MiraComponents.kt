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
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.USER_AGENT
import com.mira.app.R

/**
 * The components every MIRA screen is built from, so a screen cannot drift into
 * looking like a different app. All of them read their colours and type from MiraTheme.
 */

/**
 * Poster artwork on the sheet's depth gradient. The gradient shows while the image
 * loads and where there is no artwork at all, so a missing poster still looks designed
 * rather than like a grey box.
 */
@Composable
fun MiraPoster(
    item: SearchResponse,
    modifier: Modifier = Modifier,
    shape: Shape = MiraShape.Poster,
) {
    val context = LocalContext.current
    val url = item.posterUrl
    val request = remember(url, item.posterHeaders) {
        ImageRequest.Builder(context)
            .data(url)
            .httpHeaders(NetworkHeaders.Builder().also { headers ->
                headers["User-Agent"] = USER_AGENT
                item.posterHeaders?.forEach { (key, value) -> headers[key] = value }
            }.build())
            .build()
    }
    Box(
        modifier = modifier
            .clip(shape)
            .border(1.dp, MiraColors.Line, shape)
            .background(
                // Desktop .art-ph: crimson glow over a crimson->obsidian fall.
                Brush.linearGradient(
                    listOf(MiraColors.Crimson, MiraColors.Graphite, MiraColors.Obsidian)
                )
            )
    ) {
        if (!url.isNullOrBlank()) {
            AsyncImage(
                model = request,
                contentDescription = item.name,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
        } else {
            // Designed placeholder, never a broken/empty box: the gem
            // lockup plus the work's real title (desktop .ph-mark + b).
            MiraGemMark(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(10.dp),
                width = 44.dp,
            )
            MiraText(
                text = item.name,
                style = MiraType.CardTitle,
                color = MiraColors.Ivory,
                maxLines = 4,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(12.dp),
            )
        }
    }
}

/** A section title with an optional muted trailing action, "See all" or a count. */
@Composable
fun MiraSectionHeader(
    title: String,
    modifier: Modifier = Modifier,
    trailing: String? = null,
    onTrailingClick: (() -> Unit)? = null,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(
                start = MiraSpace.Screen,
                end = MiraSpace.Screen,
                top = 36.dp,
                bottom = 14.dp
            ),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Bottom
    ) {
        MiraText(
            text = title,
            style = MiraType.Section,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false)
        )
        if (trailing != null) {
            // Trailing action as a quiet desktop chip (.chip), not bare text.
            Box(
                modifier = Modifier
                    .padding(start = 12.dp)
                    .clip(MiraShape.Pill)
                    .background(MiraColors.Graphite)
                    .border(1.dp, MiraColors.Line, MiraShape.Pill)
                    .then(
                        if (onTrailingClick != null) {
                            Modifier.clickable(onClick = onTrailingClick)
                        } else {
                            Modifier
                        }
                    )
                    .padding(horizontal = 12.dp, vertical = 6.dp)
            ) {
                MiraText(text = trailing, style = MiraType.Meta, color = MiraColors.Ivory)
            }
        }
    }
}

/** Title under artwork, with an optional second line. */
@Composable
fun MiraPosterTitle(text: String, sub: String? = null) {
    Column(modifier = Modifier.padding(top = 10.dp, start = 2.dp, end = 2.dp)) {
        MiraText(
            text = text,
            style = MiraType.PosterTitle,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        if (!sub.isNullOrBlank()) {
            MiraText(text = sub, style = MiraType.Meta, maxLines = 1)
        }
    }
}

/**
 * The one button shape in the app. Filled is the single action a screen offers: Ivory with
 * Obsidian text, never red. Outlined is a secondary action on the strong border.
 */
@Composable
fun MiraPillButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    filled: Boolean = true,
) {
    Box(
        modifier = modifier
            .height(46.dp)
            .clip(MiraShape.Button)
            .background(
                if (filled) MiraToken.interactivePrimary
                else MiraColors.Ivory.copy(alpha = 0.09f) // desktop .btn.s
            )
            .border(
                width = 1.dp,
                color = if (filled) Color.Transparent else MiraColors.Line,
                shape = MiraShape.Button
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 20.dp),
        contentAlignment = Alignment.Center
    ) {
        MiraText(
            text = text,
            style = MiraType.Button,
            color = if (filled) MiraToken.textOnIvory else MiraToken.textPrimary
        )
    }
}

/** A card surface: the sheet's rounded panel on the depth gradient. */
@Composable
fun MiraCard(
    modifier: Modifier = Modifier,
    shape: Shape = MiraShape.Card,
    content: @Composable BoxScope.() -> Unit,
) {
    Box(
        modifier = modifier
            .clip(shape)
            .background(MivoNetflix.cardBrush)
            .border(1.dp, MiraColors.Line, shape),
        content = content
    )
}

/** A thin progress line: red fill on a quiet track. */
@Composable
fun MiraProgressBar(fraction: Float, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(4.dp)
            .clip(MiraShape.Pill)
            .background(MiraColors.Ivory.copy(alpha = 0.14f))
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(fraction.coerceIn(0f, 1f))
                .fillMaxHeight()
                .clip(MiraShape.Pill)
                .background(
                    Brush.horizontalGradient(listOf(MiraColors.Ruby, MiraColors.Red))
                )
        )
    }
}

/**
 * The gem lockup (ruby gem + mivo wordmark, red play dot), untinted so it
 * keeps its own colours. This is the identity mark on every chrome surface.
 */
@Composable
fun MiraGemMark(modifier: Modifier = Modifier, width: Dp = 72.dp) {
    Icon(
        painter = painterResource(R.drawable.ic_mira_mark_24),
        contentDescription = null,
        tint = Color.Unspecified,
        modifier = modifier
            .size(width = width, height = width * 28f / 64f),
    )
}

/** Desktop .av: ruby->crimson gradient disc with the ivory initial. */
@Composable
fun MiraAvatar(initial: String, modifier: Modifier = Modifier, size: Dp = 52.dp) {
    Box(
        modifier = modifier
            .size(size)
            .clip(CircleShape)
            .background(MivoNetflix.avatarBrush)
            .border(1.dp, MiraColors.LineStrong, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (initial.isBlank()) {
            MiraGemMark(width = size * 0.72f)
        } else {
            MiraText(
                text = initial,
                style = MiraType.Section,
                color = MiraColors.Ivory,
                maxLines = 1,
            )
        }
    }
}

/**
 * The app-wide header action: a gem-gradient disc carrying the ivory play
 * triangle (the dot of the i), not a plain red dot.
 */
@Composable
fun MiraDot(onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .size(34.dp)
            .clip(CircleShape)
            .background(MivoNetflix.gemBrush)
            .border(1.dp, MiraColors.LineStrong, CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(modifier = Modifier.size(13.dp)) {
            val path = Path().apply {
                moveTo(size.width * 0.22f, size.height * 0.08f)
                lineTo(size.width * 0.22f, size.height * 0.92f)
                lineTo(size.width * 0.92f, size.height * 0.5f)
                close()
            }
            drawPath(path, MiraColors.Ivory)
        }
    }
}

/**
 * Every piece of text on a MIRA screen goes through here. It is the one place that decides the
 * script: Arabic text is set in Cairo or Tajawal, Latin text keeps Bricolage or Manrope, so a
 * screen with Arabic UI and Latin titles stays correct without touching the call sites.
 */
@Composable
fun MiraText(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = MiraType.Body,
    color: Color = Color.Unspecified,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    textAlign: TextAlign? = null,
    fontFamily: FontFamily? = null,
    fontWeight: FontWeight? = null,
    fontSize: TextUnit? = null,
    letterSpacing: TextUnit? = null,
) {
    // A name that is not Arabic is still read left to right inside an Arabic screen: "Disney+"
    // must not become "+Disney" just because the screen is RTL. Isolating it keeps it whole.
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val shown = if (rtl && !text.hasArabicScript()) "\u2066" + text + "\u2069" else text
    val resolved = style.forScript(text).let { base ->
        // overrides win over the script-aware style, and an absent override keeps it
        base.copy(
            fontFamily = fontFamily ?: base.fontFamily,
            fontWeight = fontWeight ?: base.fontWeight,
            fontSize = fontSize ?: base.fontSize,
            letterSpacing = letterSpacing ?: base.letterSpacing,
        )
    }
    Text(
        text = shown,
        modifier = modifier,
        color = color,
        style = resolved,
        maxLines = maxLines,
        overflow = overflow,
        textAlign = textAlign,
    )
}
