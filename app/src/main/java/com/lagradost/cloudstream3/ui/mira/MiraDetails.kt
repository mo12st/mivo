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
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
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

/** One of the four secondary actions under the primary one. */
data class MiraDetailsAction(
    val label: String,
    val icon: Int,
    /** On-state (in my list / watched / hidden): drawn in Signal red. */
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

@Composable
fun MiraDetailsScreen(
    state: MiraDetailsState,
    handlers: MiraDetailsHandlers = MiraDetailsHandlers(),
) {
    Box(modifier = Modifier.fillMaxSize().background(MiraToken.bgCanvas)) {
        when {
            state.loading -> DetailsSkeleton()

            state.error != null -> DetailsMessage(state.error, state.retryLabel, handlers.onRetry)

            else -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(bottom = MiraScale.s6),
            ) {
                item { DetailsHeader(state, handlers.onBack) }

                item {
                    Column(
                        modifier = Modifier.padding(
                            start = MiraScale.ScreenMargin,
                            end = MiraScale.ScreenMargin
                        ),
                        verticalArrangement = Arrangement.spacedBy(MiraScale.s4)
                    ) {
                        // Netflix Play: Ivory fill, Obsidian text, 52dp,
                        // full width — the screen's one primary action.
                        MivoPlayButton(text = state.primaryLabel, onClick = handlers.onPlay)
                        if (state.secondary.isNotEmpty()) {
                            SecondaryActions(state.secondary)
                        }
                        state.plot?.takeIf { it.isNotBlank() }?.let { plot ->
                            MiraText(
                                text = plot,
                                style = MiraTypeTokens.Body,
                                color = MiraToken.textSecondary,
                            )
                        }
                        if (state.tags.isNotEmpty()) {
                            // Genre chips, Netflix-style: quiet bordered pills
                            // under the synopsis, never a coloured tag cloud.
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(MiraScale.s2),
                                verticalArrangement = Arrangement.spacedBy(MiraScale.s2),
                            ) {
                                state.tags.forEach { tag ->
                                    Box(
                                        modifier = Modifier
                                            .border(
                                                width = 1.dp,
                                                color = MiraToken.borderSubtle,
                                                shape = RoundedCornerShape(50)
                                            )
                                            .padding(
                                                horizontal = MiraScale.s3,
                                                vertical = 6.dp
                                            ),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        MiraText(
                                            text = tag,
                                            style = MiraTypeTokens.Caption,
                                            color = MiraToken.textSecondary,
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
                        Spacer(Modifier.height(MiraScale.s6))
                        MiraText(
                            text = state.castLabel,
                            style = MiraTypeTokens.Section,
                            modifier = Modifier.padding(
                                start = MiraScale.ScreenMargin,
                                end = MiraScale.ScreenMargin,
                                bottom = MiraScale.s2
                            )
                        )
                        CastRail(members = state.cast, onToggleFavorite = handlers.onToggleFavoriteCharacter)
                    }
                } else if (state.castText?.isNotBlank() == true) {
                    // The source named the cast but gave no photos: keep
                    // the names as one line instead of an empty rail.
                    item {
                        MiraText(
                            text = state.castText,
                            style = MiraTypeTokens.Body,
                            color = MiraToken.textSecondary,
                            modifier = Modifier.padding(
                                start = MiraScale.ScreenMargin,
                                end = MiraScale.ScreenMargin,
                                top = MiraScale.s6
                            )
                        )
                    }
                }

                if (state.seasons.size > 1) {
                    item {
                        Spacer(Modifier.height(MiraScale.s6))
                        SeasonTabs(
                            seasons = state.seasons,
                            selected = state.selectedSeason,
                            onSeason = handlers.onSeason
                        )
                    }
                }

                if (state.episodes.isNotEmpty()) {
                    item { Spacer(Modifier.height(MiraScale.s4)) }
                    state.episodesLabel?.let { label ->
                        item {
                            MiraText(
                                text = label,
                                style = MiraTypeTokens.Section,
                                modifier = Modifier.padding(
                                    start = MiraScale.ScreenMargin,
                                    end = MiraScale.ScreenMargin,
                                    bottom = MiraScale.s2
                                )
                            )
                        }
                    }
                    items(state.episodes, key = { it.id }) { episode ->
                        MivoEpisodeRow(episode, onClick = { handlers.onEpisode(episode) })
                    }
                }

                if (state.similar.isNotEmpty()) {
                    item {
                        Spacer(Modifier.height(MiraScale.s6))
                        MivoPosterRail(
                            rail = MiraHomeRail(title = state.similarLabel, items = state.similar),
                            onOpen = { handlers.onSimilar(it) }
                        )
                    }
                }
            }
        }
    }
}

/** Backdrop with the title over it, then the poster hanging just under the backdrop's edge. */
@Composable
private fun DetailsHeader(state: MiraDetailsState, onBack: () -> Unit) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
        ) {
            AsyncImage(
                model = state.backdrop ?: state.poster,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MivoNetflix.heroScrim)
            )
            Box(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(MiraScale.s3)
                    .size(36.dp)
                    .clip(RoundedCornerShape(50))
                    .background(MiraToken.bgCanvas.copy(alpha = 0.6f))
                    .clickable(onClick = onBack),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_baseline_arrow_back_24),
                    contentDescription = null,
                    tint = MiraToken.textPrimary,
                    modifier = Modifier.size(20.dp)
                )
            }
            Column(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(
                        start = MiraScale.ScreenMargin,
                        end = MiraScale.ScreenMargin,
                        bottom = MiraScale.s5
                    ),
                verticalArrangement = Arrangement.spacedBy(MiraScale.s2)
            ) {
                state.kind?.let { kind ->
                    MiraText(
                        text = kind,
                        style = MiraTypeTokens.Label,
                        color = MiraToken.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                MiraText(
                    text = state.title,
                    style = MiraTypeTokens.Heading,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                // Netflix meta row. Only the kind is a separate field in
                // MiraDetailsState — match %, year, duration and quality
                // live inside the composite state.meta string shown beside
                // the poster, so they are omitted here, never invented.
                // The rating is a separate field: the source's own score.
                MivoMetaRow(kind = state.kind, rating = state.rating)
            }
        }

        // The poster hangs over the backdrop's bottom edge; the offset does not move the row,
        // so the page keeps its rhythm.
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(
                    start = MiraScale.ScreenMargin,
                    end = MiraScale.ScreenMargin,
                    top = MiraScale.s3
                ),
            verticalAlignment = Alignment.Top
        ) {
            Box(
                modifier = Modifier
                    .offset(y = (-40).dp)
                    .width(96.dp)
                    .aspectRatio(2f / 3f)
                    .clip(RoundedCornerShape(MiraRadius.Poster))
                    .background(MiraToken.bgSurface2)
                    .border(
                        width = 1.dp,
                        color = MiraToken.borderSubtle,
                        shape = RoundedCornerShape(MiraRadius.Poster)
                    )
            ) {
                AsyncImage(
                    model = state.poster,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
            state.meta?.let { meta ->
                MiraText(
                    text = meta,
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textSecondary,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .padding(start = MiraScale.s3, top = MiraScale.s1)
                        .weight(1f)
                )
            }
        }
    }
}

/** Download, My list, Watched, Not for me, Trailer, Share: icon over a
 *  label, equal shares of the row however many there are. An action that
 *  is on (watched, hidden, in my list) is Signal red, never a filled pill. */
@Composable
private fun SecondaryActions(actions: List<MiraDetailsAction>) {
    Row(modifier = Modifier.fillMaxWidth()) {
        actions.forEach { action ->
            Column(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(MiraRadius.Surface))
                    .clickable(onClick = action.onClick)
                    .padding(horizontal = MiraScale.s1, vertical = MiraScale.s2),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MiraScale.s1)
            ) {
                Icon(
                    painter = painterResource(action.icon),
                    contentDescription = null,
                    tint = if (action.active) MiraToken.signal else MiraToken.textPrimary,
                    modifier = Modifier.size(22.dp)
                )
                MiraText(
                    text = action.label,
                    style = MiraTypeTokens.Caption,
                    color = if (action.active) MiraToken.signal else MiraToken.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

/** Cast rail, Netflix-style: a horizontal row of circular photos with
 *  the name under each one and the role under that. A member with no
 *  photo gets a Graphite circle with their initial, never a broken image. */
@Composable
private fun CastRail(
    members: List<MiraDetailsCastMember>,
    onToggleFavorite: (MiraDetailsCastMember) -> Unit = {},
) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = MiraScale.ScreenMargin),
        horizontalArrangement = Arrangement.spacedBy(MiraScale.s3),
    ) {
        items(members, key = { it.name }) { member ->
            Column(
                modifier = Modifier.width(72.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MiraScale.s1),
            ) {
              Box {
                Box(
                    modifier = Modifier
                        .size(64.dp)
                        .clip(CircleShape)
                        .background(MiraToken.bgSurface2),
                    contentAlignment = Alignment.Center,
                ) {
                    MiraText(
                        text = member.name.firstOrNull()?.toString() ?: "",
                        style = MiraTypeTokens.Section,
                        color = MiraToken.textTertiary,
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
                        .size(26.dp)
                        .clip(CircleShape)
                        .background(MiraToken.bgCanvas.copy(alpha = 0.85f))
                        .clickable { onToggleFavorite(member) },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(
                            if (member.favorite) R.drawable.ic_baseline_favorite_24
                            else R.drawable.ic_baseline_favorite_border_24
                        ),
                        contentDescription = null,
                        tint = if (member.favorite) MiraToken.signal
                        else MiraToken.textPrimary,
                        modifier = Modifier.size(15.dp),
                    )
                }
              }
                MiraText(
                    text = member.name,
                    style = MiraTypeTokens.Caption,
                    color = MiraToken.textPrimary,
                    maxLines = 2,
                    textAlign = TextAlign.Center,
                )
                member.role?.takeIf { it.isNotBlank() }?.let { role ->
                    MiraText(
                        text = role,
                        style = MiraTypeTokens.Caption,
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

/** Season tabs: the concept's tab shape, text with a 2px Signal underline, never a pill. */
@Composable
private fun SeasonTabs(seasons: List<String>, selected: Int, onSeason: (Int) -> Unit) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = MiraScale.ScreenMargin),
        horizontalArrangement = Arrangement.spacedBy(MiraScale.s5)
    ) {
        items(seasons.size) { index ->
            val active = index == selected
            Column(
                modifier = Modifier
                    .width(IntrinsicSize.Max)
                    .clickable { onSeason(index) },
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                MiraText(
                    text = seasons[index],
                    style = MiraTypeTokens.Tab,
                    color = if (active) MiraToken.textPrimary else MiraToken.textSecondary,
                    maxLines = 1,
                )
                Spacer(Modifier.height(MiraScale.s2))
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(2.dp)
                        .background(if (active) MiraToken.signal else Color.Transparent)
                )
            }
        }
    }
}

// Episodes are now MivoEpisodeRow() in MivoNetflix.kt: 112dp 16:9 thumbnail
// from the episode's own poster field, number + title + 2-line synopsis,
// progress line, "Watched" label, ▶ badge on the current episode.
@Composable
private fun DetailsSkeleton() {
    Column(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .background(MiraToken.bgSurface)
        )
        Column(
            modifier = Modifier.padding(MiraScale.ScreenMargin),
            verticalArrangement = Arrangement.spacedBy(MiraScale.s3)
        ) {
            repeat(3) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(16.dp)
                        .clip(RoundedCornerShape(MiraRadius.Poster))
                        .background(MiraToken.bgSurface)
                )
            }
        }
    }
}

@Composable
private fun DetailsMessage(message: String, retryLabel: String, onRetry: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(MiraScale.ScreenMargin),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        MiraText(
            text = message,
            style = MiraTypeTokens.Body,
            color = MiraToken.textSecondary,
        )
        Spacer(Modifier.height(MiraScale.s5))
        MiraPillButton(text = retryLabel, onClick = onRetry)
    }
}
