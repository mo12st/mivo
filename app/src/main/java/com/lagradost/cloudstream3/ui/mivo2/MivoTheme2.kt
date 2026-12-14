/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mivo2

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.network.NetworkHeaders
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import com.lagradost.cloudstream3.AnimeSearchResponse
import com.lagradost.cloudstream3.MovieSearchResponse
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvSeriesSearchResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.USER_AGENT
import com.mira.app.R

/**
 * Mivo 2 identity tokens, sampled from the desktop app (mivo-desktop/src/styles.css :root)
 * so Android and Windows read as one product: obsidian canvas, graphite cards, crimson
 * depth, red as signal only, ivory text. Arabic-first: Cairo display, Tajawal text.
 */
object Mivo2Colors {
    val Obsidian = Color(0xFF101012) // --bg
    val Bg2 = Color(0xFF151518) // --bg2
    val Graphite = Color(0xFF202024) // --card
    val Elevated = Color(0xFF28282D) // --elev
    val Crimson = Color(0xFF761D2C) // --crimson
    val Ruby = Color(0xFFB92D40) // --red2
    val Red = Color(0xFFF04452) // --red, signal only
    val Ivory = Color(0xFFF2EEEE) // --text
    val Muted = Color(0xFF99999F) // --muted
    val Faint = Color(0xFF6F6F76)
    val Gold = Color(0xFFF5B83D) // desktop .meta .rate star
    val Line = Ivory.copy(alpha = 0.07f) // --line
    val LineStrong = Ivory.copy(alpha = 0.16f)
    val RedSoft = Red.copy(alpha = 0.14f)
}

object Mivo2Fonts {
    val DisplayArabic = FontFamily(Font(R.font.cairo_variable, FontWeight.ExtraBold))
    val TextArabic = FontFamily(
        Font(R.font.tajawal_regular, FontWeight.Normal),
        Font(R.font.tajawal_medium, FontWeight.Medium),
        Font(R.font.tajawal_bold, FontWeight.Bold),
    )
    val DisplayLatin = FontFamily(Font(R.font.bricolage_variable, FontWeight.ExtraBold))
    val TextLatin = FontFamily(Font(R.font.manrope_variable))
}

object Mivo2Shapes {
    val Poster: Shape = RoundedCornerShape(12.dp)
    val Card: Shape = RoundedCornerShape(14.dp)
    val Field: Shape = RoundedCornerShape(15.dp)
    val Pill: Shape = RoundedCornerShape(99.dp)
}

private val Mivo2Typography = Typography(
    displayLarge = TextStyle(
        fontFamily = Mivo2Fonts.DisplayArabic, fontWeight = FontWeight.ExtraBold,
        fontSize = 34.sp, lineHeight = 40.sp,
    ),
    headlineMedium = TextStyle(
        fontFamily = Mivo2Fonts.DisplayArabic, fontWeight = FontWeight.ExtraBold,
        fontSize = 24.sp, lineHeight = 30.sp,
    ),
    titleLarge = TextStyle(
        fontFamily = Mivo2Fonts.DisplayArabic, fontWeight = FontWeight.ExtraBold,
        fontSize = 19.sp, lineHeight = 24.sp,
    ),
    titleMedium = TextStyle(
        fontFamily = Mivo2Fonts.TextArabic, fontWeight = FontWeight.Bold,
        fontSize = 15.sp, lineHeight = 20.sp,
    ),
    bodyLarge = TextStyle(
        fontFamily = Mivo2Fonts.TextArabic, fontWeight = FontWeight.Normal,
        fontSize = 15.sp, lineHeight = 22.sp,
    ),
    bodyMedium = TextStyle(
        fontFamily = Mivo2Fonts.TextArabic, fontWeight = FontWeight.Normal,
        fontSize = 13.sp, lineHeight = 19.sp,
    ),
    labelLarge = TextStyle(
        fontFamily = Mivo2Fonts.TextArabic, fontWeight = FontWeight.Bold,
        fontSize = 14.sp, lineHeight = 18.sp,
    ),
    labelMedium = TextStyle(
        fontFamily = Mivo2Fonts.TextArabic, fontWeight = FontWeight.Medium,
        fontSize = 12.sp, lineHeight = 16.sp,
    ),
    labelSmall = TextStyle(
        fontFamily = Mivo2Fonts.TextArabic, fontWeight = FontWeight.Medium,
        fontSize = 10.sp, lineHeight = 13.sp,
    ),
)

private val Mivo2ColorScheme = darkColorScheme(
    primary = Mivo2Colors.Red,
    onPrimary = Color.White,
    secondary = Mivo2Colors.Ivory,
    onSecondary = Mivo2Colors.Obsidian,
    background = Mivo2Colors.Obsidian,
    onBackground = Mivo2Colors.Ivory,
    surface = Mivo2Colors.Graphite,
    onSurface = Mivo2Colors.Ivory,
    surfaceVariant = Mivo2Colors.Elevated,
    onSurfaceVariant = Mivo2Colors.Muted,
    outline = Mivo2Colors.LineStrong,
    outlineVariant = Mivo2Colors.Line,
    error = Mivo2Colors.Red,
)

/** Dark-only, Arabic RTL by construction: every Mivo 2 screen lives inside this. */
@Composable
fun MivoTheme2(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = Mivo2ColorScheme,
        typography = Mivo2Typography,
        shapes = Shapes(
            small = RoundedCornerShape(10.dp),
            medium = Mivo2Shapes.Card,
            large = RoundedCornerShape(18.dp),
        ),
    ) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Mivo2Colors.Obsidian),
            ) { content() }
        }
    }
}

/** The wordmark: lowercase "mivo", the red play triangle is the dot of the i. */
@Composable
fun Mivo2Wordmark(modifier: Modifier = Modifier, textSize: Int = 22) {
    Row(modifier = modifier, verticalAlignment = Alignment.Bottom) {
        Text(
            text = "m",
            style = TextStyle(
                fontFamily = Mivo2Fonts.DisplayLatin, fontWeight = FontWeight.ExtraBold,
                fontSize = textSize.sp, color = Mivo2Colors.Ivory,
            ),
        )
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_play_arrow_24),
                contentDescription = null,
                tint = Mivo2Colors.Red,
                modifier = Modifier.size((textSize * 0.42f).dp),
            )
            Text(
                text = "ı",
                style = TextStyle(
                    fontFamily = Mivo2Fonts.DisplayLatin, fontWeight = FontWeight.ExtraBold,
                    fontSize = textSize.sp, color = Mivo2Colors.Ivory,
                ),
            )
        }
        Text(
            text = "vo",
            style = TextStyle(
                fontFamily = Mivo2Fonts.DisplayLatin, fontWeight = FontWeight.ExtraBold,
                fontSize = textSize.sp, color = Mivo2Colors.Ivory,
            ),
        )
    }
}

/** One home rail of real provider items. Titles are pre-scrubbed of any source name. */
data class Mivo2RailData(
    val title: String,
    val items: List<SearchResponse>,
    val horizontalImages: Boolean = false,
)

fun mivo2TypeLabel(type: TvType?): String = when (type) {
    TvType.Movie, TvType.AnimeMovie -> "فيلم"
    TvType.TvSeries -> "مسلسل"
    TvType.Anime, TvType.OVA -> "أنمي"
    TvType.Cartoon -> "كرتون"
    TvType.Documentary -> "وثائقي"
    TvType.AsianDrama -> "دراما آسيوية"
    TvType.Live -> "بث مباشر"
    else -> ""
}

fun SearchResponse.mivo2Year(): Int? = when (this) {
    is MovieSearchResponse -> year
    is TvSeriesSearchResponse -> year
    is AnimeSearchResponse -> year
    else -> null
}

/** Real score only; null when the provider gave none (never a fake rating). */
fun SearchResponse.mivo2ScoreText(): String? =
    score?.toStringNull(minScore = 0.1, maxScore = 10, decimals = 1)

/**
 * Poster artwork over the designed crimson->obsidian placeholder (desktop .art-ph):
 * while loading, or when a title truly has no artwork, the card still looks designed
 * and carries the work's real name — never a broken image or empty black box.
 */
@Composable
fun Mivo2Poster(
    item: SearchResponse,
    modifier: Modifier = Modifier,
    shape: Shape = Mivo2Shapes.Poster,
    showPlaceholderTitle: Boolean = true,
) {
    val context = LocalContext.current
    val url = item.posterUrl
    val request = remember(url, item.posterHeaders) {
        ImageRequest.Builder(context)
            .data(url)
            .httpHeaders(
                NetworkHeaders.Builder().also { headers ->
                    headers["User-Agent"] = USER_AGENT
                    item.posterHeaders?.forEach { (key, value) -> headers[key] = value }
                }.build()
            )
            .build()
    }
    Box(
        modifier = modifier
            .clip(shape)
            .border(1.dp, Mivo2Colors.Line, shape)
            .background(
                Brush.linearGradient(
                    listOf(Mivo2Colors.Crimson, Mivo2Colors.Graphite, Mivo2Colors.Obsidian)
                )
            ),
    ) {
        if (!url.isNullOrBlank()) {
            AsyncImage(
                model = request,
                contentDescription = item.name,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else if (showPlaceholderTitle) {
            Column(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(12.dp),
            ) {
                Mivo2Wordmark(textSize = 13)
                Spacer(Modifier.height(6.dp))
                Text(
                    text = item.name,
                    style = MaterialTheme.typography.titleMedium,
                    color = Mivo2Colors.Ivory,
                    maxLines = 4,
                    overflow = TextOverflow.Ellipsis,
                )
                val label = mivo2TypeLabel(item.type)
                if (label.isNotEmpty()) {
                    Text(
                        text = label,
                        style = MaterialTheme.typography.labelMedium,
                        color = Mivo2Colors.Ivory.copy(alpha = 0.62f),
                    )
                }
            }
        }
    }
}

@Composable
fun Mivo2MetaLine(item: SearchResponse, modifier: Modifier = Modifier) {
    val parts = listOfNotNull(
        mivo2TypeLabel(item.type).ifEmpty { null },
        item.mivo2Year()?.toString(),
    )
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
        val score = item.mivo2ScoreText()
        if (score != null) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_star_24),
                contentDescription = null,
                tint = Mivo2Colors.Gold,
                modifier = Modifier.size(13.dp),
            )
            Spacer(Modifier.width(3.dp))
            Text(
                text = score,
                style = MaterialTheme.typography.labelMedium,
                color = Mivo2Colors.Ivory,
            )
            if (parts.isNotEmpty()) {
                Text(
                    text = "  •  ",
                    style = MaterialTheme.typography.labelMedium,
                    color = Mivo2Colors.Faint,
                )
            }
        }
        if (parts.isNotEmpty()) {
            Text(
                text = parts.joinToString("  •  "),
                style = MaterialTheme.typography.labelMedium,
                color = Mivo2Colors.Muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Poster card (desktop .mc): 2:3 art, title, real meta under it. */
@Composable
fun Mivo2Card(
    item: SearchResponse,
    onClick: (SearchResponse) -> Unit,
    modifier: Modifier = Modifier,
    width: Int? = 124,
) {
    Column(
        modifier = modifier
            .then(if (width != null) Modifier.width(width.dp) else Modifier.fillMaxWidth())
            .clip(Mivo2Shapes.Card)
            .clickable { onClick(item) }
            .padding(bottom = 4.dp),
    ) {
        Mivo2Poster(
            item = item,
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f),
        )
        Spacer(Modifier.height(8.dp))
        Text(
            text = item.name,
            style = MaterialTheme.typography.titleMedium,
            color = Mivo2Colors.Ivory,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 2.dp),
        )
        Mivo2MetaLine(item, modifier = Modifier.padding(horizontal = 2.dp))
    }
}

/** A titled horizontal rail (desktop .rh + .car). */
@Composable
fun Mivo2Rail(
    rail: Mivo2RailData,
    onItem: (SearchResponse) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (rail.items.isEmpty()) return
    Column(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                modifier = Modifier
                    .size(width = 3.dp, height = 18.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(Mivo2Colors.Red),
            )
            Spacer(Modifier.width(10.dp))
            Text(
                text = rail.title,
                style = MaterialTheme.typography.titleLarge,
                color = Mivo2Colors.Ivory,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.height(14.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            items(rail.items, key = { it.apiName + "|" + it.url }) { item ->
                Mivo2Card(item = item, onClick = onItem)
            }
        }
    }
}

@Composable
fun Mivo2Chip(text: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(Mivo2Shapes.Pill)
            .background(if (selected) Mivo2Colors.RedSoft else Mivo2Colors.Graphite)
            .border(
                1.dp,
                if (selected) Mivo2Colors.Red.copy(alpha = 0.5f) else Color.Transparent,
                Mivo2Shapes.Pill,
            )
            .clickable { onClick() }
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.labelLarge,
            color = if (selected) Mivo2Colors.Ivory else Mivo2Colors.Muted,
        )
    }
}

@Composable
fun Mivo2PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    iconRes: Int? = null,
) {
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(11.dp))
            .background(Mivo2Colors.Red)
            .clickable { onClick() }
            .padding(horizontal = 22.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (iconRes != null) {
            Icon(
                painter = painterResource(iconRes),
                contentDescription = null,
                tint = Color.White,
                modifier = Modifier.size(20.dp),
            )
            Spacer(Modifier.width(8.dp))
        }
        Text(
            text = text,
            style = MaterialTheme.typography.labelLarge,
            color = Color.White,
        )
    }
}

@Composable
fun Mivo2GhostButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(11.dp))
            .background(Mivo2Colors.Ivory.copy(alpha = 0.09f))
            .clickable { onClick() }
            .padding(horizontal = 22.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.labelLarge,
            color = Mivo2Colors.Ivory,
        )
    }
}

/** Honest empty / error state: says what happened, offers the real next step. */
@Composable
fun Mivo2StateBox(
    title: String,
    body: String,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 32.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Mivo2Wordmark(textSize = 26)
        Spacer(Modifier.height(20.dp))
        Text(
            text = title,
            style = MaterialTheme.typography.titleLarge,
            color = Mivo2Colors.Ivory,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            text = body,
            style = MaterialTheme.typography.bodyMedium,
            color = Mivo2Colors.Muted,
            textAlign = TextAlign.Center,
        )
        if (actionLabel != null && onAction != null) {
            Spacer(Modifier.height(20.dp))
            Mivo2PrimaryButton(text = actionLabel, onClick = onAction)
        }
    }
}

@Composable
fun Mivo2Loading(label: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        CircularProgressIndicator(color = Mivo2Colors.Red, strokeWidth = 3.dp)
        Spacer(Modifier.height(16.dp))
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium,
            color = Mivo2Colors.Muted,
        )
    }
}

/** Pulsing poster-shaped placeholders while real rails load (no fake titles). */
@Composable
fun Mivo2SkeletonRails(modifier: Modifier = Modifier) {
    val transition = rememberInfiniteTransition(label = "mivo2-skeleton")
    val alpha by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 0.75f,
        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse),
        label = "mivo2-skeleton-alpha",
    )
    Column(modifier = modifier.fillMaxWidth()) {
        Box(
            modifier = Modifier
                .padding(horizontal = 20.dp)
                .fillMaxWidth()
                .height(300.dp)
                .alpha(alpha)
                .clip(RoundedCornerShape(16.dp))
                .background(Mivo2Colors.Graphite),
        )
        Spacer(Modifier.height(32.dp))
        repeat(2) {
            Box(
                modifier = Modifier
                    .padding(horizontal = 20.dp)
                    .width(140.dp)
                    .height(20.dp)
                    .alpha(alpha)
                    .clip(RoundedCornerShape(6.dp))
                    .background(Mivo2Colors.Graphite),
            )
            Spacer(Modifier.height(14.dp))
            Row(
                modifier = Modifier.padding(horizontal = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                repeat(4) {
                    Box(
                        modifier = Modifier
                            .width(124.dp)
                            .aspectRatio(2f / 3f)
                            .alpha(alpha)
                            .clip(Mivo2Shapes.Poster)
                            .background(Mivo2Colors.Graphite),
                    )
                }
            }
            Spacer(Modifier.height(32.dp))
        }
    }
}

/** Small red dot used as the bottom-nav selection signal. */
@Composable
fun Mivo2SignalDot(modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .size(5.dp)
            .clip(CircleShape)
            .background(Mivo2Colors.Red),
    )
}
