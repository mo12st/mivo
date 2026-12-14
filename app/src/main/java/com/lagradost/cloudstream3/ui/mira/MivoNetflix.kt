/*
 * Mivo — desktop-masterpiece components for Android.
 *
 * The visual language is copied from mivo-desktop/src/styles.css, not from
 * any stock Android/CloudStream surface: Obsidian #101012, panel #151518,
 * Graphite #202024, elevated #28282D, Ivory #F2EEEE, muted #99999F,
 * hairline white 7%, Vivid Red #F04452 as signal, Crimson #761D2C as depth.
 * Spotlight hero, elegant rails, 12dp poster cards with a hairline border,
 * pill chips, 11dp buttons. Pure presenters: plain state + callbacks, no
 * data logic, no navigation, no source/provider names anywhere.
 * GPL v3, like the rest of the app (derived from CloudStream).
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.lagradost.cloudstream3.MovieSearchResponse
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvSeriesSearchResponse
import com.lagradost.cloudstream3.TvType
import com.mira.app.R

/** Desktop tokens (styles.css :root), shared by Home + Discover. */
internal object MivoDesk {
    val Bg = Color(0xFF101012)
    val Bg2 = Color(0xFF151518)
    val Card = Color(0xFF202024)
    val Elev = Color(0xFF28282D)
    val Red = Color(0xFFF04452)
    val Ruby = Color(0xFFB92D40)
    val Crimson = Color(0xFF761D2C)
    val Ivory = Color(0xFFF2EEEE)
    val Muted = Color(0xFF99999F)
    val Line = Color.White.copy(alpha = 0.07f)
    val Amber = Color(0xFFF5B83D)
    val PosterShape = RoundedCornerShape(12.dp)
    val SpotShape = RoundedCornerShape(16.dp)
    val ButtonShape = RoundedCornerShape(11.dp)
    val Margin = 20.dp
}

/**
 * Designed artwork fallback (desktop .art-ph): crimson depth gradient,
 * the gem+wordmark lockup, and the real title. Shown under every poster,
 * so a missing/failed image is still Mivo, never a grey stock box.
 */
@Composable
internal fun MivoArtFallback(title: String, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier.background(
            Brush.linearGradient(
                listOf(MivoDesk.Crimson, Color(0xFF2A1218), MivoDesk.Bg)
            )
        )
    ) {
        Icon(
            painter = painterResource(R.drawable.ic_mira_mark_24),
            contentDescription = null,
            tint = Color.Unspecified,
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(12.dp)
                .width(46.dp)
                .height(20.dp),
        )
        MiraText(
            text = title,
            style = MiraTypeTokens.List,
            color = MivoDesk.Ivory,
            fontWeight = FontWeight.ExtraBold,
            fontSize = 15.sp,
            maxLines = 4,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(14.dp),
        )
    }
}

/** Desktop .pg: 4dp track, red fill, rounded leading end. */
@Composable
internal fun MivoProgress(fraction: Float, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(4.dp)
            .background(Color.White.copy(alpha = 0.18f))
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(fraction.coerceIn(0f, 1f))
                .height(4.dp)
                .clip(RoundedCornerShape(topEnd = 4.dp, bottomEnd = 4.dp))
                .background(Brush.horizontalGradient(listOf(MivoDesk.Ruby, MivoDesk.Red)))
        )
    }
}

/** Desktop rail head (.rh): red signal bar, 18sp/800 title, pill See all. */
@Composable
internal fun MivoSectionHead(
    title: String,
    seeAllLabel: String? = null,
    onSeeAll: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = MivoDesk.Margin),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier
                .width(3.dp)
                .height(18.dp)
                .clip(RoundedCornerShape(3.dp))
                .background(MivoDesk.Red)
        )
        MiraText(
            text = title,
            style = MiraTypeTokens.Section,
            color = MivoDesk.Ivory,
            fontSize = 18.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (seeAllLabel != null && onSeeAll != null) {
            Box(
                modifier = Modifier
                    .clip(CircleShape)
                    .background(MivoDesk.Card)
                    .border(1.dp, MivoDesk.Line, CircleShape)
                    .clickable(onClick = onSeeAll)
                    .padding(horizontal = 12.dp, vertical = 6.dp)
            ) {
                MiraText(
                    text = seeAllLabel,
                    style = MiraTypeTokens.Caption,
                    color = MivoDesk.Muted,
                    fontSize = 12.sp,
                    maxLines = 1,
                )
            }
        }
    }
}

/** Metadata under a title (desktop .meta): amber star, dot separators,
 *  quiet badges. Every part optional and real — never invented. */
@Composable
fun MivoMetaRow(
    matchPercent: Int? = null,
    year: String? = null,
    duration: String? = null,
    quality: String? = null,
    ageRating: String? = null,
    kind: String? = null,
    rating: String? = null,
    modifier: Modifier = Modifier,
) {
    val parts = listOfNotNull(year, duration, kind).filter { it.isNotBlank() }
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (rating != null) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_baseline_star_24),
                    contentDescription = null,
                    tint = MivoDesk.Amber,
                    modifier = Modifier.size(14.dp)
                )
                MiraText(
                    text = rating,
                    style = MiraTypeTokens.Caption,
                    color = MivoDesk.Ivory,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                )
            }
            if (parts.isNotEmpty() || matchPercent != null) MetaDot()
        }
        if (matchPercent != null) {
            MiraText(
                text = "$matchPercent% Match",
                style = MiraTypeTokens.Caption,
                color = MiraToken.stateSuccess,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
            )
            if (parts.isNotEmpty()) MetaDot()
        }
        parts.forEachIndexed { index, part ->
            if (index > 0) MetaDot()
            MiraText(
                text = part,
                style = MiraTypeTokens.Caption,
                color = Color(0xFFCFCCCB),
                maxLines = 1,
            )
        }
        if (quality != null) MivoQualityBadge(quality)
        if (ageRating != null) MivoQualityBadge(ageRating)
    }
}

@Composable
private fun MetaDot() {
    MiraText(
        text = "•",
        style = MiraTypeTokens.Caption,
        color = MivoDesk.Muted.copy(alpha = 0.6f),
        maxLines = 1,
    )
}

@Composable
fun MivoQualityBadge(text: String) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(5.dp))
            .background(Color.White.copy(alpha = 0.08f))
            .border(1.dp, Color.White.copy(alpha = 0.18f), RoundedCornerShape(5.dp))
            .padding(horizontal = 6.dp, vertical = 1.dp),
        contentAlignment = Alignment.Center,
    ) {
        MiraText(
            text = text,
            style = MiraTypeTokens.Caption,
            color = MivoDesk.Ivory,
            fontSize = 11.sp,
            maxLines = 1,
        )
    }
}

/** Primary Play: Ivory fill, Obsidian text, red triangle — the approved
 *  Mivo primary, in the desktop button shape (11dp, 46dp tall). */
@Composable
fun MivoPlayButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    fillMaxWidth: Boolean = true,
) {
    Box(
        modifier = modifier
            .then(if (fillMaxWidth) Modifier.fillMaxWidth() else Modifier)
            .height(46.dp)
            .clip(MivoDesk.ButtonShape)
            .background(MivoDesk.Ivory)
            .clickable(onClick = onClick)
            .padding(horizontal = 20.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Canvas(modifier = Modifier.size(14.dp)) {
                val triangle = Path().apply {
                    moveTo(0f, 0f)
                    lineTo(size.width, size.height / 2f)
                    lineTo(0f, size.height)
                    close()
                }
                drawPath(triangle, MivoDesk.Red)
            }
            MiraText(
                text = text,
                style = MiraTypeTokens.List,
                color = MivoDesk.Bg,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp,
                maxLines = 1,
            )
        }
    }
}

/** Secondary action (desktop .btn.s): translucent white, no stock outline. */
@Composable
fun MivoSecondaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .height(46.dp)
            .clip(MivoDesk.ButtonShape)
            .background(Color.White.copy(alpha = 0.10f))
            .border(1.dp, MivoDesk.Line, MivoDesk.ButtonShape)
            .clickable(onClick = onClick)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) {
        MiraText(
            text = text,
            style = MiraTypeTokens.List,
            color = MivoDesk.Ivory,
            fontWeight = FontWeight.SemiBold,
            fontSize = 15.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Top bar (desktop #top + .brand): gem + "mivo" lockup at the start,
 * a graphite search button at the end, hairline underneath. No bell —
 * the app has no notifications, so there is no dead stock button.
 */
@Composable
fun MivoTopBar(
    onSearch: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().background(MivoDesk.Bg)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(60.dp)
                .padding(horizontal = MivoDesk.Margin),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_mira_mark_24),
                contentDescription = null,
                tint = Color.Unspecified,
                modifier = Modifier.width(80.dp).height(35.dp),
            )
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(MivoDesk.Card)
                    .border(1.dp, MivoDesk.Line, RoundedCornerShape(11.dp))
                    .clickable(onClick = onSearch),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    painter = painterResource(R.drawable.search_icon),
                    contentDescription = stringResource(R.string.search),
                    tint = MivoDesk.Ivory,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(MivoDesk.Line)
        )
    }
}

/**
 * Spotlight hero (desktop .spot/.shade/.sc): an inset 16dp cinematic card,
 * artwork full-bleed, start-side + bottom obsidian gradients (mirrored in
 * RTL), red tag, big title, meta, then Play + My List / Info overlaid.
 * Artwork is `backdrop ?: poster` — the real art the data carries; the
 * 4:5 frame crops a 2:3 poster far less than a 16:9 strip did.
 */
@Composable
fun MivoHero(
    item: MiraHomeItem,
    label: String? = null,
    playLabel: String,
    myListLabel: String,
    infoLabel: String,
    matchPercent: Int? = null,
    onPlay: () -> Unit,
    onMyList: () -> Unit,
    onInfo: () -> Unit,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = MivoDesk.Margin)
            .aspectRatio(4f / 5f)
            .clip(MivoDesk.SpotShape)
            .background(MivoDesk.Card)
            .border(1.dp, MivoDesk.Line, MivoDesk.SpotShape)
            .clickable(onClick = onOpen)
    ) {
        MivoArtFallback(item.title, Modifier.fillMaxSize())
        AsyncImage(
            model = item.backdrop ?: item.poster,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
        )
        // Start-side shade, mirrored for RTL exactly like desktop [dir=rtl] .shade.
        val sideColors = listOf(
            MivoDesk.Bg.copy(alpha = 0.72f),
            MivoDesk.Bg.copy(alpha = 0.28f),
            Color.Transparent,
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.horizontalGradient(
                        if (rtl) sideColors.reversed() else sideColors
                    )
                )
        )
        // Bottom cinematic fade into Obsidian + a whisper of crimson depth.
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        0.00f to MivoDesk.Crimson.copy(alpha = 0.16f),
                        0.38f to Color.Transparent,
                        0.62f to MivoDesk.Bg.copy(alpha = 0.55f),
                        1.00f to MivoDesk.Bg.copy(alpha = 0.96f),
                    )
                )
        )
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (!label.isNullOrBlank()) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(MivoDesk.Red)
                        .padding(horizontal = 9.dp, vertical = 3.dp)
                ) {
                    MiraText(
                        text = label,
                        style = MiraTypeTokens.Caption,
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                        fontSize = 12.sp,
                        maxLines = 1,
                    )
                }
            }
            MiraText(
                text = item.title,
                style = MiraTypeTokens.Heading,
                color = MivoDesk.Ivory,
                fontSize = 32.sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            MivoMetaRow(
                matchPercent = matchPercent,
                duration = item.remaining,
                kind = item.meta,
            )
            Spacer(Modifier.height(2.dp))
            MivoPlayButton(text = playLabel, onClick = onPlay)
            Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Box(Modifier.weight(1f)) {
                    MivoSecondaryButton(
                        text = myListLabel,
                        onClick = onMyList,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                Box(Modifier.weight(1f)) {
                    MivoSecondaryButton(
                        text = infoLabel,
                        onClick = onInfo,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            }
        }
    }
}

/** Elegant poster rail (desktop .rh + .car): 128dp posters, 14dp gaps. */
@Composable
fun MivoPosterRail(
    rail: MiraHomeRail,
    seeAllLabel: String? = null,
    onSeeAll: ((String) -> Unit)? = null,
    onOpen: (MiraHomeItem) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        MivoSectionHead(
            title = rail.title,
            seeAllLabel = seeAllLabel,
            onSeeAll = if (seeAllLabel != null && onSeeAll != null) {
                { onSeeAll(rail.title) }
            } else null,
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = MivoDesk.Margin),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            items(rail.items) { item ->
                MiraPosterCard(item, width = 128, onClick = { onOpen(item) })
            }
        }
    }
}

/** Top 10: oversized quiet numeral, poster overlapping it (RTL-aware). */
@Composable
fun MivoTop10Rail(
    title: String,
    items: List<MiraHomeItem>,
    seeAllLabel: String? = null,
    onSeeAll: (() -> Unit)? = null,
    onOpen: (MiraHomeItem) -> Unit,
    modifier: Modifier = Modifier,
) {
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        MivoSectionHead(title = title, seeAllLabel = seeAllLabel, onSeeAll = onSeeAll)
        LazyRow(
            contentPadding = PaddingValues(horizontal = MivoDesk.Margin),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            itemsIndexed(items.take(10)) { index, item ->
                Row(
                    verticalAlignment = Alignment.Bottom,
                    modifier = Modifier.clickable { onOpen(item) },
                ) {
                    MiraText(
                        text = (index + 1).toString(),
                        style = MivoNetflix.top10Number,
                        color = Color(0xFF34343B),
                        modifier = Modifier.offset(x = if (rtl) (-14).dp else 14.dp),
                    )
                    MiraPosterCard(item, width = 116, onClick = { onOpen(item) })
                }
            }
        }
    }
}

/**
 * Continue Watching (desktop .lc): 248dp 16:9 card, red play disc,
 * bottom scrim, 4dp red progress, quiet info button. Title + remaining
 * time underneath; episode meta is shown only when the data has it.
 */
@Composable
fun MivoContinueCard(
    item: MiraHomeItem,
    onOpen: () -> Unit,
    onInfo: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.width(248.dp).clickable(onClick = onOpen)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(14.dp))
                .background(MivoDesk.Card)
                .border(1.dp, MivoDesk.Line, RoundedCornerShape(14.dp))
        ) {
            MivoArtFallback(item.title, Modifier.fillMaxSize())
            AsyncImage(
                model = item.backdrop ?: item.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            0.45f to Color.Transparent,
                            1.00f to Color.Black.copy(alpha = 0.55f),
                        )
                    )
            )
            Box(
                modifier = Modifier
                    .align(Alignment.Center)
                    .size(46.dp)
                    .clip(CircleShape)
                    .background(MivoDesk.Red),
                contentAlignment = Alignment.Center,
            ) {
                Canvas(modifier = Modifier.size(16.dp).offset(x = 2.dp)) {
                    val triangle = Path().apply {
                        moveTo(0f, 0f)
                        lineTo(size.width, size.height / 2f)
                        lineTo(0f, size.height)
                        close()
                    }
                    drawPath(triangle, Color.White)
                }
            }
            if (onInfo != null) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp)
                        .size(28.dp)
                        .clip(CircleShape)
                        .background(MivoDesk.Bg.copy(alpha = 0.72f))
                        .border(1.dp, MivoDesk.Line, CircleShape)
                        .clickable(onClick = onInfo),
                    contentAlignment = Alignment.Center,
                ) {
                    MiraText(
                        text = "i",
                        style = MiraTypeTokens.Caption,
                        color = MivoDesk.Ivory,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
            item.progress?.takeIf { it > 0f }?.let { progress ->
                MivoProgress(progress, Modifier.align(Alignment.BottomCenter))
            }
        }
        Spacer(Modifier.height(10.dp))
        MiraText(
            text = item.title,
            style = MiraTypeTokens.List,
            color = MivoDesk.Ivory,
            fontWeight = FontWeight.Bold,
            fontSize = 14.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        val sub = listOfNotNull(item.meta, item.remaining)
            .filter { it.isNotBlank() }
            .joinToString("  •  ")
        if (sub.isNotBlank()) {
            Spacer(Modifier.height(2.dp))
            MiraText(
                text = sub,
                style = MiraTypeTokens.Caption,
                color = MivoDesk.Muted,
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Episode row (desktop .er): graphite panel, 16:9 thumb, red number. */
@Composable
fun MivoEpisodeRow(
    episode: MiraDetailsEpisode,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = MivoDesk.Margin, vertical = 5.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(if (episode.current) MivoDesk.Elev else MivoDesk.Bg2)
                .border(
                    1.dp,
                    if (episode.current) MivoDesk.Red.copy(alpha = 0.45f) else MivoDesk.Line,
                    RoundedCornerShape(14.dp)
                )
                .clickable(onClick = onClick)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Box(
                    modifier = Modifier
                        .width(128.dp)
                        .aspectRatio(16f / 9f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(MivoDesk.Card)
                        .border(1.dp, MivoDesk.Line, RoundedCornerShape(10.dp))
                ) {
                    MivoArtFallback(episode.title, Modifier.fillMaxSize())
                    AsyncImage(
                        model = episode.poster,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                    if (episode.current) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.Center)
                                .size(34.dp)
                                .clip(CircleShape)
                                .background(MivoDesk.Red),
                            contentAlignment = Alignment.Center,
                        ) {
                            Canvas(modifier = Modifier.size(12.dp).offset(x = 1.dp)) {
                                val triangle = Path().apply {
                                    moveTo(0f, 0f)
                                    lineTo(size.width, size.height / 2f)
                                    lineTo(0f, size.height)
                                    close()
                                }
                                drawPath(triangle, Color.White)
                            }
                        }
                    }
                }
                Column(modifier = Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        MiraText(
                            text = episode.number,
                            style = MiraTypeTokens.List,
                            color = MivoDesk.Red,
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 15.sp,
                            maxLines = 1,
                        )
                        Spacer(Modifier.width(8.dp))
                        MiraText(
                            text = episode.title,
                            style = MiraTypeTokens.List,
                            color = MivoDesk.Ivory,
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    episode.caption?.let { caption ->
                        Spacer(Modifier.height(4.dp))
                        MiraText(
                            text = caption,
                            style = MiraTypeTokens.Caption,
                            color = MivoDesk.Muted,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (episode.watched) {
                        Spacer(Modifier.height(6.dp))
                        Box(
                            modifier = Modifier
                                .clip(CircleShape)
                                .background(Color.White.copy(alpha = 0.07f))
                                .padding(horizontal = 9.dp, vertical = 3.dp)
                        ) {
                            MiraText(
                                text = "Watched",
                                style = MiraTypeTokens.Caption,
                                color = MivoDesk.Muted,
                                fontSize = 11.sp,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
            episode.progress?.takeIf { it > 0f }?.let { progress ->
                MivoProgress(progress)
            }
        }
    }
}

/**
 * Discover results (desktop .grid + .mc): 3-column 2:3 posters, 12dp
 * radius, hairline border, title + real year/type only. The provider
 * behind a result is never named on the card.
 */
@Composable
fun MivoDiscoverGrid(
    items: List<SearchResponse>,
    onOpen: (SearchResponse) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        items.chunked(3).forEach { row ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                row.forEach { item ->
                    Box(Modifier.weight(1f)) {
                        DiscoverPosterCard(item) { onOpen(item) }
                    }
                }
                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun DiscoverPosterCard(item: SearchResponse, onClick: () -> Unit) {
    Column(modifier = Modifier.clickable(onClick = onClick)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(MivoDesk.PosterShape)
                .background(MivoDesk.Card)
                .border(1.dp, MivoDesk.Line, MivoDesk.PosterShape)
        ) {
            MivoArtFallback(item.name, Modifier.fillMaxSize())
            // Shared poster loader: gradient fallback + User-Agent headers.
            MiraPoster(item = item, modifier = Modifier.fillMaxSize(), shape = MivoDesk.PosterShape)
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            0.72f to Color.Transparent,
                            1.00f to Color.Black.copy(alpha = 0.38f),
                        )
                    )
            )
        }
        Spacer(Modifier.height(9.dp))
        MiraText(
            text = item.name,
            style = MiraTypeTokens.List,
            color = MivoDesk.Ivory,
            fontWeight = FontWeight.Bold,
            fontSize = 14.sp,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        val year = when (item) {
            is MovieSearchResponse -> item.year
            is TvSeriesSearchResponse -> item.year
            else -> null
        }
        val kind = when (item.type) {
            TvType.Movie -> stringResource(R.string.mira_discover_chip_films)
            TvType.TvSeries -> stringResource(R.string.mira_discover_chip_series)
            TvType.Anime -> stringResource(R.string.mira_discover_chip_anime)
            else -> null
        }
        val meta = listOfNotNull(year?.toString(), kind).joinToString("  •  ")
        if (meta.isNotBlank()) {
            Spacer(Modifier.height(2.dp))
            MiraText(
                text = meta,
                style = MiraTypeTokens.Caption,
                color = MivoDesk.Muted,
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Empty / error state (desktop .es): graphite icon tile, centred text. */
@Composable
fun MivoEmptyState(
    title: String,
    body: String?,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 24.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier
                .size(76.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(MivoDesk.Card)
                .border(1.dp, MivoDesk.Line, RoundedCornerShape(22.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_mira_mark_24),
                contentDescription = null,
                tint = Color.Unspecified,
                modifier = Modifier.width(52.dp).height(23.dp),
            )
        }
        Spacer(Modifier.height(4.dp))
        MiraText(
            text = title,
            style = MiraTypeTokens.Section,
            color = MivoDesk.Ivory,
            fontSize = 18.sp,
        )
        if (!body.isNullOrBlank()) {
            MiraText(
                text = body,
                style = MiraTypeTokens.Body,
                color = MivoDesk.Muted,
                fontSize = 14.sp,
            )
        }
        if (actionLabel != null && onAction != null) {
            Spacer(Modifier.height(8.dp))
            MivoPlayButton(text = actionLabel, onClick = onAction, fillMaxWidth = false)
        }
    }
}
