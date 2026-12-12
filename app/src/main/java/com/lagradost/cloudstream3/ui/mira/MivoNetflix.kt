/*
 * Mivo — Netflix-inspired UI components.
 * DROP-IN FILE — copy to:
 *   app/src/main/java/com/lagradost/cloudstream3/ui/mira/MivoNetflix.kt
 *
 * Built ONLY on the existing Mira APIs (MiraText, MiraToken, MiraScale,
 * MiraRadius, MiraTypeTokens, MiraPosterCard, MiraHomeItem,
 * MiraDetailsEpisode, MiraHomeRail). No data logic, no navigation and
 * no extension-system code is touched here — these are pure presenters.
 * Every composable takes plain state + callbacks, exactly like the
 * existing MiraHome / MiraDetails screens, so a fragment can wire them
 * without changing its ViewModel.
 *
 * No Netflix assets, logos, fonts or trademarked content are used.
 * Patterns only: cinematic hero, poster rails, Top-10, metadata row,
 * episode thumbnails, My List actions.
 * GPL v3, like the rest of the app (derived from CloudStream).
 */
package com.lagradost.cloudstream3.ui.mira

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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.mira.app.R

// ---------------------------------------------------------------------------
// 1. HERO — full-bleed backdrop, 3-stop fade, title + meta row + actions
//    Replaces the centred 2:3 poster hero in HomeLayouts.kt (HeroPoster)
//    and upgrades the 2-stop hero in MiraHome.kt (Hero).
//    Wiring: hero = first item of the first home section (unchanged);
//    onPlay / onMyList / onInfo are the existing HomeComposeActions.
// ---------------------------------------------------------------------------

/** Metadata shown under a hero / details title, Netflix-style:
 *  "97% Match · 2024 · 2h 14m · HD · 16+" — each part optional, joined
 *  with " · ". Pass match as e.g. 97 (renders "97% Match" in green);
 *  pass null when the source did not give a rating (never invent one). */
@Composable
fun MivoMetaRow(
    matchPercent: Int? = null,
    year: String? = null,
    duration: String? = null,
    quality: String? = null, // "HD", "4K", "HDR"
    ageRating: String? = null, // "16+", "18+"
    kind: String? = null, // "Film" / "Series" / "Anime"
    rating: String? = null, // "8.4/10.0" from the source, shown with an amber star
    modifier: Modifier = Modifier,
) {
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
                    tint = MiraToken.stateWarning,
                    modifier = Modifier.size(14.dp)
                )
                MiraText(
                    text = rating,
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textPrimary,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                )
            }
        }
        if (matchPercent != null) {
            MiraText(
                text = "$matchPercent% Match",
                style = MiraTypeTokens.Caption,
                color = MivoNetflix.matchColor,
                fontWeight = FontWeight.Bold,
            )
        }
        listOfNotNull(year, duration, kind).forEach { part ->
            MiraText(
                text = part,
                style = MiraTypeTokens.Caption,
                color = MiraToken.textSecondary,
                maxLines = 1,
            )
        }
        if (quality != null) MivoQualityBadge(quality)
        if (ageRating != null) MivoQualityBadge(ageRating)
    }
}

@Composable
fun MivoQualityBadge(text: String) {
    Box(
        modifier = Modifier
            .border(1.dp, MivoNetflix.badgeBorder, RoundedCornerShape(4.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
        contentAlignment = Alignment.Center,
    ) {
        MiraText(
            text = text,
            style = MiraTypeTokens.Caption,
            color = MiraToken.textSecondary,
            maxLines = 1,
        )
    }
}

/** Primary Play — Ivory fill, Obsidian text, 52dp. This is the ONE
 *  primary action on a screen (Netflix Play is white; Mivo's white
 *  is Ivory). Use MiraPillButton(filled = true) underneath; this
 *  wrapper only fixes the height / width contract so every screen
 *  plays identically. */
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
            .height(MivoNetflix.playHeight)
            .clip(RoundedCornerShape(12.dp))
            .background(MiraToken.interactivePrimary)
            .clickable(onClick = onClick)
            .padding(horizontal = 22.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // Play triangle, drawn — no new asset, same as the existing
            // HeroPlayButton / PlayCircle canvas triangle.
            androidx.compose.foundation.Canvas(modifier = Modifier.size(15.dp)) {
                val triangle = androidx.compose.ui.graphics.Path().apply {
                    moveTo(0f, 0f)
                    lineTo(size.width, size.height / 2f)
                    lineTo(0f, size.height)
                    close()
                }
                drawPath(triangle, MiraToken.textOnIvory)
            }
            MiraText(
                text = text,
                style = MiraTypeTokens.List,
                color = MiraToken.textOnIvory,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
            )
        }
    }
}

/** Secondary action — transparent, 1dp Strong border, Ivory text.
 *  My List / Download / Trailer live here, never as a second filled
 *  button. */
@Composable
fun MivoSecondaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .height(MivoNetflix.secondaryHeight)
            .clip(RoundedCornerShape(12.dp))
            .border(1.dp, MiraToken.borderStrong, RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 22.dp),
        contentAlignment = Alignment.Center,
    ) {
        MiraText(
            text = text,
            style = MiraTypeTokens.List,
            color = MiraToken.textPrimary,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
    }
}

/** The home top bar from the approved design: the new Mivo mark with
 *  the "Mivo" wordmark on the left, a search icon on the right that
 *  opens the existing search tab. No notification bell: the app has
 *  no notifications feature, so there is no dead button here. */
@Composable
fun MivoTopBar(
    onSearch: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(MiraToken.bgCanvas)
            .padding(
                start = MiraScale.ScreenMargin,
                end = MiraScale.ScreenMargin,
                top = MiraScale.s2,
                bottom = MiraScale.s2
            ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        // The wordmark drawable is the whole logo now (lowercase "mivo"
        // with the red play triangle as the dot of the "i"), so the bar
        // shows it alone instead of mark + separate text.
        Icon(
            painter = painterResource(R.drawable.ic_mira_mark_24),
            contentDescription = null,
            tint = Color.Unspecified,
            modifier = Modifier
                .width(64.dp)
                .height(28.dp),
        )
        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(50))
                .clickable(onClick = onSearch),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.search_icon),
                contentDescription = stringResource(R.string.search),
                tint = MiraToken.textPrimary,
                modifier = Modifier.size(22.dp),
            )
        }
    }
}

/** The cinematic hero. Backdrop 16:9, top scrim for the wordmark,
 *  bottom 3-stop fade into Obsidian, title in Display 36sp
 *  (MiraTypeTokens.Heading — the 56sp Display tier is for splash /
 *  empty states only, it is too large over a photo on a phone),
 *  meta row, then Play (full width) + My List / Info row.
 *
 *  `item.backdrop ?: item.poster` — exactly the existing fallback,
 *  no invented wide art. */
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
    Column(modifier = modifier.fillMaxWidth().clickable(onClick = onOpen)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(MivoNetflix.HERO_ASPECT_W / MivoNetflix.HERO_ASPECT_H)
        ) {
            AsyncImage(
                model = item.backdrop ?: item.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MivoNetflix.heroTopScrim)
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MivoNetflix.heroScrim)
            )
        }
        // Text sits BELOW the image (not overlaid) so it is never
        // clipped by the fade on small phones — the fade is the
        // transition, the text is the content. This is the one
        // deliberate deviation from Netflix's overlaid hero, for
        // legibility with long Arabic / Latin titles.
        Column(
            modifier = Modifier.padding(
                start = MiraScale.ScreenMargin,
                end = MiraScale.ScreenMargin,
                top = MiraScale.s2,
            ),
            verticalArrangement = Arrangement.spacedBy(MiraScale.s3),
        ) {
            if (label != null) {
                MiraText(
                    text = label,
                    style = MiraTypeTokens.Label,
                    color = MiraToken.textSecondary,
                    maxLines = 1,
                )
            }
            MiraText(
                text = item.title,
                style = MiraTypeTokens.Heading,
                color = MiraToken.textPrimary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            MivoMetaRow(
                matchPercent = matchPercent,
                duration = item.remaining, // reuse: "2h 14m" / "42 min left"
                kind = item.meta,
            )
            MivoPlayButton(text = playLabel, onClick = onPlay)
            Row(
                horizontalArrangement = Arrangement.spacedBy(MiraScale.s3),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Box(Modifier.weight(1f)) {
                    MivoSecondaryButton(text = myListLabel, onClick = onMyList, modifier = Modifier.fillMaxWidth())
                }
                Box(Modifier.weight(1f)) {
                    MivoSecondaryButton(text = infoLabel, onClick = onInfo, modifier = Modifier.fillMaxWidth())
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 2. POSTER RAILS — section title 20sp Bricolage, 124dp 2:3 posters,
//    12dp gaps, 3dp red progress on the bottom edge (existing
//    MiraPosterCard already does this — this rail only fixes the
//    spacing / heading contract so every rail is identical).
// ---------------------------------------------------------------------------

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
        verticalArrangement = Arrangement.spacedBy(MiraScale.s3),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = MiraScale.ScreenMargin, end = MiraScale.ScreenMargin),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            MiraText(text = rail.title, style = MiraTypeTokens.Section)
            if (seeAllLabel != null && onSeeAll != null) {
                MiraText(
                    text = seeAllLabel,
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textSecondary,
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .clickable { onSeeAll(rail.title) }
                        .padding(horizontal = MiraScale.s2, vertical = MiraScale.s1),
                )
            }
        }
        LazyRow(
            contentPadding = PaddingValues(horizontal = MiraScale.ScreenMargin),
            horizontalArrangement = Arrangement.spacedBy(MivoNetflix.railGap),
        ) {
            items(rail.items) { item ->
                MiraPosterCard(item, width = 124, onClick = { onOpen(item) })
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 3. TOP 10 — big tertiary numeral + poster overlapping it by 16dp.
//    Replaces MiraHome.kt RankedRow (vertical list with a small number)
//    with the horizontal Netflix Top-10 rail. Rank is 1-based.
//    Wiring: feed it the existing `trending` list from MiraHomeState.
// ---------------------------------------------------------------------------

@Composable
fun MivoTop10Rail(
    title: String,
    items: List<MiraHomeItem>,
    seeAllLabel: String? = null,
    onSeeAll: (() -> Unit)? = null,
    onOpen: (MiraHomeItem) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(MiraScale.s3),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = MiraScale.ScreenMargin, end = MiraScale.ScreenMargin),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            MiraText(text = title, style = MiraTypeTokens.Section)
            if (seeAllLabel != null && onSeeAll != null) {
                MiraText(
                    text = seeAllLabel,
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textSecondary,
                    modifier = Modifier.clickable(onClick = onSeeAll),
                )
            }
        }
        LazyRow(
            contentPadding = PaddingValues(horizontal = MiraScale.ScreenMargin),
            horizontalArrangement = Arrangement.spacedBy(MiraScale.s3),
        ) {
            itemsIndexed(items.take(10)) { index, item ->
                Row(
                    verticalAlignment = Alignment.Bottom,
                    modifier = Modifier.clickable { onOpen(item) },
                ) {
                    MiraText(
                        text = (index + 1).toString(),
                        style = MivoNetflix.top10Number,
                        modifier = Modifier.offset(x = MivoNetflix.top10Overlap),
                    )
                    MiraPosterCard(item, width = 112, onClick = { onOpen(item) })
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 4. CONTINUE WATCHING — 16:9 landscape card, 240dp, progress + time.
//    Existing MiraHome.kt LandscapeCard is kept; this version adds the
//    circular Info button (Netflix) and uses the shared progress rule.
//    Wire it to the existing `continueWatching` list.
// ---------------------------------------------------------------------------

@Composable
fun MivoContinueCard(
    item: MiraHomeItem,
    onOpen: () -> Unit,
    onInfo: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.width(MivoNetflix.continueCardWidth).clickable(onClick = onOpen)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(MivoNetflix.LANDSCAPE_RATIO)
                .clip(RoundedCornerShape(MiraRadius.Media))
                .background(MiraToken.bgSurface2)
        ) {
            AsyncImage(
                model = item.backdrop ?: item.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            if (item.progress != null && item.progress > 0f) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(MivoNetflix.progressHeight)
                        .align(Alignment.BottomCenter)
                        .background(MiraToken.bgCanvas)
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(item.progress.coerceIn(0f, 1f))
                            .height(MivoNetflix.progressHeight)
                            .background(MivoNetflix.progressFill)
                    )
                }
            }
            if (onInfo != null) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp)
                        .size(28.dp)
                        .clip(RoundedCornerShape(50))
                        .background(MiraToken.bgCanvas.copy(alpha = 0.6f))
                        .clickable(onClick = onInfo),
                    contentAlignment = Alignment.Center,
                ) {
                    MiraText(text = "i", style = MiraTypeTokens.Caption, color = MiraToken.textPrimary)
                }
            }
        }
        Spacer(Modifier.height(MiraScale.s2))
        MiraText(
            text = item.title,
            style = MiraTypeTokens.List,
            color = MiraToken.textPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (item.remaining != null) {
            Spacer(Modifier.height(2.dp))
            MiraText(
                text = item.remaining,
                style = MiraTypeTokens.Caption,
                color = MiraToken.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

// ---------------------------------------------------------------------------
// 5. EPISODE ROW — thumbnail left, number + title + duration + synopsis.
//    The existing MiraDetailsEpisode already carries `poster` — the
//    current EpisodeRow ignores it. This row uses it (16:9, 112dp).
//    `caption` is the synopsis / duration line; keep the existing
//    progress bar at the bottom of the row.
// ---------------------------------------------------------------------------

@Composable
fun MivoEpisodeRow(
    episode: MiraDetailsEpisode,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().clickable(onClick = onClick)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = MiraScale.ScreenMargin, vertical = MiraScale.s3),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MiraScale.s3),
        ) {
            Box(
                modifier = Modifier
                    .width(112.dp)
                    .aspectRatio(MivoNetflix.LANDSCAPE_RATIO)
                    .clip(RoundedCornerShape(MiraRadius.Media))
                    .background(MiraToken.bgSurface2)
            ) {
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
                            .size(32.dp)
                            .clip(RoundedCornerShape(50))
                            .background(MiraToken.bgCanvas.copy(alpha = 0.6f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        MiraText(text = "▶", style = MiraTypeTokens.Caption, color = MiraToken.textPrimary)
                    }
                }
            }
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    MiraText(
                        text = episode.number,
                        style = MiraTypeTokens.Label,
                        color = MiraToken.textTertiary,
                        maxLines = 1,
                    )
                    Spacer(Modifier.width(8.dp))
                    MiraText(
                        text = episode.title,
                        style = MiraTypeTokens.List,
                        color = MiraToken.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                episode.caption?.let { caption ->
                    Spacer(Modifier.height(4.dp))
                    MiraText(
                        text = caption,
                        style = MiraTypeTokens.Caption,
                        color = MiraToken.textSecondary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (episode.watched) {
                    Spacer(Modifier.height(4.dp))
                    MiraText(
                        text = "Watched",
                        style = MiraTypeTokens.Caption,
                        color = MiraToken.textSecondary,
                    )
                }
            }
        }
        episode.progress?.takeIf { it > 0f }?.let { progress ->
            Box(
                modifier = Modifier.fillMaxWidth().height(2.dp)
                    .background(MiraToken.borderSubtle)
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(progress.coerceIn(0f, 1f))
                        .height(2.dp)
                        .background(MiraToken.signal)
                )
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 6. DISCOVERY GRID — Netflix browse grid (3 columns, 2:3 posters).
//    MiraDiscover.kt currently renders results as single-column
//    ResultRows (16:9, 116dp). Swap the result branch to this grid;
//    keep SearchField, TypeChips, History, Suggestions and FilterPanel
//    exactly as they are — only the RESULT presentation changes.
// ---------------------------------------------------------------------------

@Composable
fun MivoDiscoverGrid(
    items: List<com.lagradost.cloudstream3.SearchResponse>,
    onOpen: (com.lagradost.cloudstream3.SearchResponse) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(MiraScale.s3),
    ) {
        items.chunked(3).forEach { row ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(MiraScale.s3),
            ) {
                row.forEach { item ->
                    Box(Modifier.weight(1f)) {
                        // Reuse the shared poster (gradient fallback, User-Agent
                        // headers) — do not re-implement image loading here.
                        Column(Modifier.clickable { onOpen(item) }) {
                            MiraPoster(
                                item = item,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .aspectRatio(MivoNetflix.POSTER_RATIO),
                            )
                            MiraPosterTitle(item.name, item.apiName)
                        }
                    }
                }
                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 7. PLAYER CHROME (XML, not Compose) — see PATCH-PLAN.md §7.
//    player_custom_layout.xml already uses Netflix-style scrims and
//    skip icons (bg_player_metadata_scrim_netflix, netflix_skip_forward).
//    The redesign there is XML-only: Obsidian scrim, Ivory icons,
//    Vivid Red progress, 56dp touch targets, title + episode line at
//    the top, Play/Pause centred 64dp. No Kotlin change is needed in
//    FullScreenPlayer.kt / PlayerView.kt — do not touch playback logic.
// ---------------------------------------------------------------------------

/** Shared empty / error state for the redesigned screens: poster
 *  skeleton shapes in surface2, never a spinner (existing Mira rule). */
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
            .padding(horizontal = MiraScale.s5, vertical = MiraScale.s7),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MiraScale.s3),
    ) {
        Box(
            modifier = Modifier
                .size(64.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(MiraToken.bgSurface2)
        )
        MiraText(
            text = title,
            style = MiraTypeTokens.Section,
            color = MiraToken.textPrimary,
        )
        if (!body.isNullOrBlank()) {
            MiraText(
                text = body,
                style = MiraTypeTokens.Body,
                color = MiraToken.textSecondary,
            )
        }
        if (actionLabel != null && onAction != null) {
            MivoPlayButton(text = actionLabel, onClick = onAction, fillMaxWidth = false)
        }
    }
}
