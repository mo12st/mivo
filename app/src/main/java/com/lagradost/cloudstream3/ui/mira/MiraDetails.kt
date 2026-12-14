/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 *
 * Details, rebuilt to the desktop design (mivo-desktop/src/styles.css .dback /
 * .dmain / .dposter / .gen / .cast / .er): a full-bleed backdrop dissolving
 * into Obsidian, the poster overlapping it beside the title block, an Ivory
 * Play over Graphite action tiles, genre pills, a circular cast rail, season
 * chips and episode cards. Only the sources engine is inherited; nothing on
 * this surface is a stock screen, and no source/provider name is ever drawn.
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import com.mira.app.R

/** One episode row on the details page. */
data class MiraDetailsEpisode(
    val id: Int,
    val number: String,
    val title: String,
    val caption: String? = null,
    val progress: Float? = null,
    val watched: Boolean = false,
    val current: Boolean = false,
    val poster: String? = null,
)

/** One of the secondary actions under the primary one. */
data class MiraDetailsAction(
    val label: String,
    val icon: Int,
    /** On-state (in my list / watched / hidden): red-tinted tile, like the
     *  desktop's active chip. */
    val active: Boolean = false,
    val onClick: () -> Unit,
)

/** One person in the cast rail: photo, name, and the role the source gave, if any. */
data class MiraDetailsCastMember(
    val name: String,
    val image: String? = null,
    val role: String? = null,
    /** Hearted into Favorite Characters; the heart badge fills red. */
    val favorite: Boolean = false,
)

/**
 * Everything the details page draws. Built by the fragment from the result view model; the
 * composable below never touches the network or the view model itself.
 */
data class MiraDetailsState(
    val title: String = "",
    val poster: String? = null,
    val backdrop: String? = null,
    val kind: String? = null,
    val meta: String? = null,
    /** Source rating, e.g. "8.4/10.0" — shown with a star, only when the source gave one. */
    val rating: String? = null,
    val plot: String? = null,
    /** Cast with photos, for the rail. Empty when the source gave no photos. */
    val cast: List<MiraDetailsCastMember> = emptyList(),
    /** "Cast: A, B, C" fallback when the source gave names but no photos. */
    val castText: String? = null,
    val castLabel: String = "Cast",
    /** Genre tags from the source, e.g. Action, Drama. */
    val tags: List<String> = emptyList(),
    val primaryLabel: String = "",
    val secondary: List<MiraDetailsAction> = emptyList(),
    val seasons: List<String> = emptyList(),
    val selectedSeason: Int = -1,
    val episodes: List<MiraDetailsEpisode> = emptyList(),
    val episodesLabel: String? = null,
    val similar: List<MiraHomeItem> = emptyList(),
    val similarLabel: String = "More like this",
    val loading: Boolean = false,
    val error: String? = null,
    val retryLabel: String = "Try again",
)

class MiraDetailsHandlers(
    val onPlay: () -> Unit = {},
    val onBack: () -> Unit = {},
    val onEpisode: (MiraDetailsEpisode) -> Unit = {},
    val onSeason: (Int) -> Unit = {},
    val onSimilar: (MiraHomeItem) -> Unit = {},
    val onRetry: () -> Unit = {},
    val onToggleFavoriteCharacter: (MiraDetailsCastMember) -> Unit = {},
)

// Desktop tokens (styles.css :root): --bg #101012, --bg2 #151518,
// --card #202024, --red #F04452, --text #F2EEEE, --line ivory at 7%.
private val Panel = Color(0xFF151518)
private val Line = MiraColors.Ivory.copy(alpha = 0.07f)
private val ScreenPad = 20.dp

@Composable
fun MiraDetailsScreen(
    state: MiraDetailsState,
    handlers: MiraDetailsHandlers = MiraDetailsHandlers(),
) {
    Box(modifier = Modifier.fillMaxSize().background(MiraColors.Obsidian)) {
        when {
            state.loading -> DetailsSkeleton()

            state.error != null -> DetailsMessage(state.error, state.retryLabel, handlers.onRetry)

            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = 40.dp),
            ) {
                item { DetailsHeader(state, handlers.onBack) }

                item {
                    Column(
                        modifier = Modifier.padding(
                            start = ScreenPad,
                            end = ScreenPad,
                            top = 20.dp,
                        ),
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        // The one primary action: Ivory fill, Obsidian text.
                        MivoPlayButton(text = state.primaryLabel, onClick = handlers.onPlay)
                        if (state.secondary.isNotEmpty()) {
                            SecondaryActions(state.secondary)
                        }
                        state.plot?.takeIf { it.isNotBlank() }?.let { plot ->
                            MiraText(
                                text = plot,
                                style = MiraTypeTokens.Body.copy(
                                    fontSize = 15.sp,
                                    lineHeight = 25.sp,
                                ),
                                color = MiraColors.Ivory.copy(alpha = 0.82f),
                                modifier = Modifier.padding(top = 4.dp),
                            )
                        }
                        if (state.tags.isNotEmpty()) {
                            // Desktop .gen pills: translucent Graphite, bold
                            // caption, never a coloured tag cloud.
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                state.tags.forEach { tag ->
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(50))
                                            .background(MiraColors.Ivory.copy(alpha = 0.08f))
                                            .padding(horizontal = 13.dp, vertical = 5.dp),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        MiraText(
                                            text = tag,
                                            style = MiraTypeTokens.Caption,
                                            color = MiraColors.Ivory,
                                            fontWeight = FontWeight.Bold,
                                            maxLines = 1,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                if (state.cast.isNotEmpty()) {
                    item {
                        SectionHeader(state.castLabel, top = 36.dp)
                        CastRail(
                            members = state.cast,
                            onToggleFavorite = handlers.onToggleFavoriteCharacter,
                        )
                    }
                } else if (state.castText?.isNotBlank() == true) {
                    // The source named the cast but gave no photos: keep
                    // the names as one line instead of an empty rail.
                    item {
                        SectionHeader(state.castLabel, top = 36.dp)
                        MiraText(
                            text = state.castText,
                            style = MiraTypeTokens.Body.copy(
                                fontSize = 15.sp,
                                lineHeight = 24.sp,
                            ),
                            color = MiraToken.textSecondary,
                            modifier = Modifier.padding(start = ScreenPad, end = ScreenPad),
                        )
                    }
                }

                if (state.seasons.size > 1) {
                    item {
                        Spacer(Modifier.height(36.dp))
                        SeasonChips(
                            seasons = state.seasons,
                            selected = state.selectedSeason,
                            onSeason = handlers.onSeason,
                        )
                    }
                }

                if (state.episodes.isNotEmpty()) {
                    state.episodesLabel?.let { label ->
                        item { SectionHeader(label, top = if (state.seasons.size > 1) 20.dp else 36.dp) }
                    }
                    if (state.episodesLabel == null && state.seasons.size <= 1) {
                        item { Spacer(Modifier.height(28.dp)) }
                    }
                    items(state.episodes, key = { it.id }) { episode ->
                        EpisodeCard(
                            episode = episode,
                            onClick = { handlers.onEpisode(episode) },
                            modifier = Modifier.padding(
                                start = ScreenPad,
                                end = ScreenPad,
                                bottom = 10.dp,
                            ),
                        )
                    }
                }

                if (state.similar.isNotEmpty()) {
                    item {
                        Spacer(Modifier.height(36.dp))
                        MivoPosterRail(
                            rail = MiraHomeRail(title = state.similarLabel, items = state.similar),
                            onOpen = { handlers.onSimilar(it) },
                        )
                    }
                }
            }
        }
    }
}

/** Section title the desktop way: 18–20sp extrabold with a short red tick
 *  at the start edge (the sidebar's active marker, shrunk to a heading). */
@Composable
private fun SectionHeader(title: String, top: androidx.compose.ui.unit.Dp = 32.dp) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = ScreenPad, end = ScreenPad, top = top, bottom = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            modifier = Modifier
                .width(3.dp)
                .height(18.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(MiraColors.Red),
        )
        MiraText(
            text = title,
            style = MiraTypeTokens.Section,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Desktop .dback + .dmain on a phone: the backdrop fills the top and
 * dissolves into Obsidian (bottom fade + start-side shade + a faint red
 * glow at the far corner), then the poster overlaps it beside the kind
 * pill, the title and the meta line. Missing artwork falls back to the
 * designed crimson/graphite gradient, never a black box.
 */
@Composable
private fun DetailsHeader(state: MiraDetailsState, onBack: () -> Unit) {
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(512.dp),
    ) {
        // Backdrop (or poster art when that is all the source gave).
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(400.dp)
                .align(Alignment.TopStart)
                .background(
                    Brush.linearGradient(
                        listOf(MiraColors.Crimson, MiraColors.Graphite, MiraColors.Obsidian),
                    ),
                ),
        ) {
            AsyncImage(
                model = state.backdrop ?: state.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            // Faint red glow at the far top corner (desktop .dback::before).
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.radialGradient(
                            colors = listOf(
                                MiraColors.Red.copy(alpha = 0.14f),
                                Color.Transparent,
                            ),
                            center = Offset(if (rtl) 0f else 1200f, 0f),
                            radius = 700f,
                        ),
                    ),
            )
            // Start-side shade so the title block stays legible in RTL too.
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.horizontalGradient(
                            if (rtl) {
                                listOf(Color.Transparent, MiraColors.Obsidian.copy(alpha = 0.45f))
                            } else {
                                listOf(MiraColors.Obsidian.copy(alpha = 0.45f), Color.Transparent)
                            },
                        ),
                    ),
            )
            // Bottom dissolve into the page (desktop .dback::after).
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            0.00f to MiraColors.Obsidian.copy(alpha = 0.35f),
                            0.22f to Color.Transparent,
                            0.58f to MiraColors.Obsidian.copy(alpha = 0.38f),
                            1.00f to MiraColors.Obsidian,
                        ),
                    ),
            )
        }

        // Back: a Graphite glass circle, mirrored for RTL.
        Box(
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(start = ScreenPad, top = 18.dp)
                .size(40.dp)
                .clip(CircleShape)
                .background(MiraColors.Obsidian.copy(alpha = 0.62f))
                .border(1.dp, MiraColors.Ivory.copy(alpha = 0.14f), CircleShape)
                .clickable(onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_arrow_back_24),
                contentDescription = null,
                tint = MiraColors.Ivory,
                modifier = Modifier
                    .size(20.dp)
                    .then(if (rtl) Modifier.scale(scaleX = -1f, scaleY = 1f) else Modifier),
            )
        }

        // Poster + title block, overlapping the backdrop's dissolve.
        Row(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .padding(start = ScreenPad, end = ScreenPad),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Box(
                modifier = Modifier
                    .width(118.dp)
                    .aspectRatio(2f / 3f)
                    .shadow(24.dp, RoundedCornerShape(14.dp))
                    .clip(RoundedCornerShape(14.dp))
                    .background(
                        Brush.linearGradient(
                            listOf(MiraColors.Crimson, MiraColors.Graphite, MiraColors.Obsidian),
                        ),
                    )
                    .border(1.dp, Line, RoundedCornerShape(14.dp)),
                contentAlignment = Alignment.Center,
            ) {
                MiraText(
                    text = state.title.firstOrNull()?.toString() ?: "",
                    style = MiraTypeTokens.Heading,
                    color = MiraColors.Ivory.copy(alpha = 0.55f),
                )
                AsyncImage(
                    model = state.poster,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
            Column(
                modifier = Modifier
                    .weight(1f)
                    .padding(bottom = 6.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                state.kind?.takeIf { it.isNotBlank() }?.let { kind ->
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(MiraColors.Red)
                            .padding(horizontal = 9.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        MiraText(
                            text = kind,
                            style = MiraTypeTokens.Label.copy(letterSpacing = 0.8.sp),
                            color = Color.White,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                MiraText(
                    text = state.title,
                    style = MiraTypeTokens.Heading.copy(
                        fontSize = 32.sp,
                        lineHeight = 36.sp,
                        letterSpacing = (-0.6).sp,
                    ),
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
                MetaLine(rating = state.rating, meta = state.meta)
            }
        }
    }
}

/** Rating star + the composite meta the fragment built (year · duration ·
 *  content rating). Only what the source gave; nothing is invented. */
@Composable
private fun MetaLine(rating: String?, meta: String?) {
    if (rating.isNullOrBlank() && meta.isNullOrBlank()) return
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (!rating.isNullOrBlank()) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_star_24),
                contentDescription = null,
                tint = MiraColors.Red,
                modifier = Modifier.size(16.dp),
            )
            MiraText(
                text = rating,
                style = MiraTypeTokens.Caption,
                color = MiraColors.Ivory,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
            )
        }
        if (!rating.isNullOrBlank() && !meta.isNullOrBlank()) {
            MiraText(
                text = "•",
                style = MiraTypeTokens.Caption,
                color = MiraToken.textTertiary,
                maxLines = 1,
            )
        }
        meta?.takeIf { it.isNotBlank() }?.let {
            MiraText(
                text = it,
                style = MiraTypeTokens.Caption,
                color = MiraToken.textSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Download / My list / Watched / Not for me / Trailer / Share as equal
 *  Graphite tiles (desktop secondary buttons, squared for a phone row).
 *  An action that is on is a red-tinted tile with a red border — the
 *  desktop's active-chip treatment, never a solid red fill. */
@Composable
private fun SecondaryActions(actions: List<MiraDetailsAction>) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        actions.forEach { action ->
            Column(
                modifier = Modifier
                    .weight(1f)
                    .height(72.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(
                        if (action.active) MiraColors.Red.copy(alpha = 0.15f)
                        else MiraColors.Graphite,
                    )
                    .border(
                        width = 1.dp,
                        color = if (action.active) MiraColors.Red.copy(alpha = 0.5f) else Line,
                        shape = RoundedCornerShape(14.dp),
                    )
                    .clickable(onClick = action.onClick)
                    .padding(horizontal = 4.dp, vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Icon(
                    painter = painterResource(action.icon),
                    contentDescription = null,
                    tint = if (action.active) MiraColors.Red else MiraColors.Ivory,
                    modifier = Modifier.size(22.dp),
                )
                Spacer(Modifier.height(6.dp))
                MiraText(
                    text = action.label,
                    style = MiraTypeTokens.Caption.copy(fontSize = 12.sp, lineHeight = 15.sp),
                    color = if (action.active) MiraColors.Ivory else MiraToken.textSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

/** Cast rail, desktop .cast: circular photos on the crimson/graphite
 *  gradient, name under each, role under that. A member with no photo
 *  keeps their initial, never a broken image. */
@Composable
private fun CastRail(
    members: List<MiraDetailsCastMember>,
    onToggleFavorite: (MiraDetailsCastMember) -> Unit = {},
) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = ScreenPad),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        items(members, key = { it.name }) { member ->
            Column(
                modifier = Modifier.width(84.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Box {
                    Box(
                        modifier = Modifier
                            .size(74.dp)
                            .clip(CircleShape)
                            .background(
                                Brush.linearGradient(
                                    listOf(MiraColors.Crimson, MiraColors.Graphite),
                                ),
                            )
                            .border(1.dp, Line, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        MiraText(
                            text = member.name.firstOrNull()?.toString() ?: "",
                            style = MiraTypeTokens.Section,
                            color = MiraColors.Ivory.copy(alpha = 0.7f),
                        )
                        AsyncImage(
                            model = member.image,
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .fillMaxSize()
                                .clip(CircleShape),
                        )
                    }
                    // Heart badge: tap to keep this person in Favorite
                    // Characters (شخصياتي المفضلة in Library), tap again to let go.
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .size(28.dp)
                            .clip(CircleShape)
                            .background(MiraColors.Obsidian.copy(alpha = 0.88f))
                            .border(1.dp, Line, CircleShape)
                            .clickable { onToggleFavorite(member) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(
                                if (member.favorite) R.drawable.ic_baseline_favorite_24
                                else R.drawable.ic_baseline_favorite_border_24,
                            ),
                            contentDescription = null,
                            tint = if (member.favorite) MiraColors.Red else MiraColors.Ivory,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
                MiraText(
                    text = member.name,
                    style = MiraTypeTokens.Caption,
                    color = MiraColors.Ivory,
                    fontWeight = FontWeight.Bold,
                    maxLines = 2,
                    textAlign = TextAlign.Center,
                )
                member.role?.takeIf { it.isNotBlank() }?.let { role ->
                    MiraText(
                        text = role,
                        style = MiraTypeTokens.Caption.copy(fontSize = 12.sp),
                        color = MiraToken.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}

/** Season picker as desktop chips (.ssel + .chip): Graphite pills, the
 *  selected one red-tinted with a red border. */
@Composable
private fun SeasonChips(seasons: List<String>, selected: Int, onSeason: (Int) -> Unit) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = ScreenPad),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        items(seasons.size) { index ->
            val active = index == selected
            Box(
                modifier = Modifier
                    .height(36.dp)
                    .clip(RoundedCornerShape(50))
                    .background(
                        if (active) MiraColors.Red.copy(alpha = 0.15f) else MiraColors.Graphite,
                    )
                    .border(
                        width = 1.dp,
                        color = if (active) MiraColors.Red.copy(alpha = 0.5f) else Color.Transparent,
                        shape = RoundedCornerShape(50),
                    )
                    .clickable { onSeason(index) }
                    .padding(horizontal = 16.dp),
                contentAlignment = Alignment.Center,
            ) {
                MiraText(
                    text = seasons[index],
                    style = MiraTypeTokens.Caption,
                    color = if (active) MiraColors.Ivory else MiraToken.textSecondary,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                )
            }
        }
    }
}

/**
 * Episode card, desktop .er: number, 16:9 thumbnail, title + caption on a
 * Panel card. The current (next-up) episode carries the red gradient tint
 * and border; a watched one dims its thumbnail and earns a check badge.
 * The caption arrives already localised (runtime / minutes left / watched),
 * so no stock or hardcoded label is drawn here.
 */
@Composable
private fun EpisodeCard(
    episode: MiraDetailsEpisode,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(
                if (episode.current) {
                    Brush.horizontalGradient(
                        if (rtl) {
                            listOf(Panel, MiraColors.Red.copy(alpha = 0.16f))
                        } else {
                            listOf(MiraColors.Red.copy(alpha = 0.16f), Panel)
                        },
                    )
                } else {
                    Brush.horizontalGradient(listOf(Panel, Panel))
                },
            )
            .border(
                width = 1.dp,
                color = if (episode.current) MiraColors.Red.copy(alpha = 0.35f) else Line,
                shape = RoundedCornerShape(14.dp),
            )
            .clickable(onClick = onClick)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        MiraText(
            text = episode.number,
            style = MiraTypeTokens.Section.copy(fontSize = 18.sp),
            color = if (episode.current) MiraColors.Red else MiraToken.textTertiary,
            maxLines = 1,
            textAlign = TextAlign.Center,
            modifier = Modifier.width(30.dp),
        )
        Box(
            modifier = Modifier
                .width(128.dp)
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(10.dp))
                .background(
                    Brush.linearGradient(
                        listOf(MiraColors.Crimson, MiraColors.Graphite, MiraColors.Obsidian),
                    ),
                ),
        ) {
            AsyncImage(
                model = episode.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .fillMaxSize()
                    .alpha(if (episode.watched && !episode.current) 0.55f else 1f),
            )
            when {
                episode.current -> Box(
                    modifier = Modifier
                        .align(Alignment.Center)
                        .size(36.dp)
                        .clip(CircleShape)
                        .background(MiraColors.Red),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_baseline_play_arrow_24),
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(20.dp),
                    )
                }
                episode.watched -> Box(
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(6.dp)
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(MiraColors.Obsidian.copy(alpha = 0.8f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_baseline_check_24),
                        contentDescription = stringResource(R.string.mira_watched),
                        tint = MiraColors.Ivory,
                        modifier = Modifier.size(14.dp),
                    )
                }
            }
            episode.progress?.takeIf { it > 0f }?.let { progress ->
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .height(3.dp)
                        .background(MiraColors.Ivory.copy(alpha = 0.18f)),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(progress.coerceIn(0f, 1f))
                            .height(3.dp)
                            .background(MiraColors.Red),
                    )
                }
            }
        }
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            MiraText(
                text = episode.title,
                style = MiraTypeTokens.List,
                color = MiraColors.Ivory,
                fontWeight = FontWeight.Bold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            episode.caption?.takeIf { it.isNotBlank() }?.let { caption ->
                MiraText(
                    text = caption,
                    style = MiraTypeTokens.Caption,
                    color = if (episode.current) MiraColors.Red else MiraToken.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** Loading bones in the real layout's shape: backdrop, poster + title
 *  lines, Play pill, action tiles. Quiet Graphite, never a spinner. */
@Composable
private fun DetailsSkeleton() {
    Column(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(400.dp)
                .background(
                    Brush.verticalGradient(
                        listOf(MiraColors.Graphite, MiraColors.Obsidian),
                    ),
                ),
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = ScreenPad, end = ScreenPad, top = 0.dp),
            horizontalArrangement = Arrangement.spacedBy(18.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            Box(
                modifier = Modifier
                    .width(118.dp)
                    .aspectRatio(2f / 3f)
                    .clip(RoundedCornerShape(14.dp))
                    .background(MiraColors.Graphite),
            )
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                repeat(2) { index ->
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(if (index == 0) 0.9f else 0.6f)
                            .height(22.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(MiraColors.Graphite),
                    )
                }
                Box(
                    modifier = Modifier
                        .fillMaxWidth(0.45f)
                        .height(14.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(MiraColors.Graphite),
                )
            }
        }
        Column(
            modifier = Modifier.padding(start = ScreenPad, end = ScreenPad, top = 20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(MiraColors.Graphite),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                repeat(4) {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(72.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(MiraColors.Graphite),
                    )
                }
            }
        }
    }
}

/** Failure state on the desktop empty-state bones (.es): Graphite icon
 *  tile, title-weight message, Ivory retry. */
@Composable
private fun DetailsMessage(message: String, retryLabel: String, onRetry: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier
                .size(76.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(MiraColors.Graphite),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_baseline_play_arrow_24),
                contentDescription = null,
                tint = MiraToken.textSecondary,
                modifier = Modifier.size(32.dp),
            )
        }
        MiraText(
            text = message,
            style = MiraTypeTokens.Section,
            color = MiraColors.Ivory,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 18.dp),
        )
        Spacer(Modifier.height(22.dp))
        MiraPillButton(text = retryLabel, onClick = onRetry)
    }
}
