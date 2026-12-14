/*
 * Mivo — player control surface.
 * Netflix player patterns (top bar, centre transport, bottom action row,
 * auto-hiding chrome) in the Mivo identity. Patterns only: no Netflix
 * assets, logos, fonts or trademarked content.
 * GPL v3, like the rest of the app (derived from CloudStream).
 *
 * This is a pure presenter: plain state in, callbacks out. Every control
 * is wired by FullScreenPlayer to a real inherited action; nothing here
 * talks to the player engine directly. The scrub bar itself stays the
 * inherited LivePreviewTimeBar (preview thumbnails + live-edge handling)
 * and is styled to the same palette in player_custom_layout.xml.
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.mira.app.R

/** Everything the overlay draws, refreshed by the host fragment. */
data class MiraPlayerState(
    val visible: Boolean = false,
    val locked: Boolean = false,
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = true,
    val isEnded: Boolean = false,
    val title: String = "",
    val speed: Float = 1f,
    val seekSeconds: Int = 10,
    val hasNextEpisode: Boolean = false,
    val hasEpisodes: Boolean = false,
    val showSkipOp: Boolean = false,
    val showSubtitleOffset: Boolean = false,
    val showCompressor: Boolean = false,
    val showRotate: Boolean = false,
    val showResize: Boolean = true,
    /** Netflix-style Skip Intro pill, shown in the first 90s of an episode. */
    val showSkipIntro: Boolean = false,
    /** Seconds until the next episode autoplays; null hides the countdown card. */
    val nextCountdownSeconds: Int? = null,
    /** Real Virtualizer spatial widening; only offered when an audio session exists. */
    val showSpatial: Boolean = false,
    val spatialOn: Boolean = false,
)

/** Real inherited actions, wired in FullScreenPlayer. No dead buttons. */
class MiraPlayerActions(
    val onBack: () -> Unit,
    val onPlayPause: () -> Unit,
    val onRewind: () -> Unit,
    val onFastForward: () -> Unit,
    val onTracks: () -> Unit,
    val onSpeed: () -> Unit,
    val onEpisodes: () -> Unit,
    val onNextEpisode: () -> Unit,
    val onSkipOp: () -> Unit,
    val onResize: () -> Unit,
    val onRotate: () -> Unit,
    val onSubtitleOffset: () -> Unit,
    val onCompressor: () -> Unit,
    val onSources: () -> Unit,
    val onLockToggle: () -> Unit,
    /** Any tap on the chrome reschedules the inherited auto-hide timer. */
    val onUserInteraction: () -> Unit,
    val onSkipIntro: () -> Unit = {},
    val onPlayNextNow: () -> Unit = {},
    val onCancelNext: () -> Unit = {},
    val onScenes: () -> Unit = {},
    val onToggleSpatial: () -> Unit = {},
)

private data class MiraPlayerActionItem(
    val iconRes: Int,
    val label: String,
    val onClick: () -> Unit,
    val active: Boolean = false,
)

@Composable
fun MiraPlayerOverlay(state: MiraPlayerState, actions: MiraPlayerActions) {
    // Skip Intro and the next-episode countdown live outside the auto-hiding
    // chrome: like Netflix, they must be reachable without waking the controls.
    Box(modifier = Modifier.fillMaxSize()) {
    AnimatedVisibility(
        visible = state.visible,
        enter = fadeIn(),
        exit = fadeOut(),
    ) {
        Box(modifier = Modifier.fillMaxSize()) {
            if (state.locked) {
                // Locked: the only chrome is the way back out.
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = 72.dp)
                        .size(64.dp)
                        .clip(CircleShape)
                        .background(MiraColors.Graphite.copy(alpha = 0.72f))
                        .clickable(onClick = {
                            actions.onUserInteraction()
                            actions.onLockToggle()
                        }),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.video_locked),
                        contentDescription = stringResource(R.string.mira_player_unlock),
                        tint = MiraColors.Ivory,
                        modifier = Modifier.size(30.dp),
                    )
                }
                return@Box
            }

            // Top scrim + bar: back, title (episode label is part of it).
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .height(120.dp)
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(
                                MiraColors.Obsidian.copy(alpha = 0.78f),
                                Color.Transparent,
                            )
                        )
                    )
            )
            Row(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .clickable(onClick = {
                            actions.onUserInteraction()
                            actions.onBack()
                        }),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_baseline_arrow_back_24),
                        contentDescription = stringResource(R.string.go_back_img_des),
                        tint = MiraColors.Ivory,
                        modifier = Modifier
                            .size(28.dp)
                            .scale(scaleX = if (rtl) -1f else 1f, scaleY = 1f),
                    )
                }
                Spacer(modifier = Modifier.width(8.dp))
                MiraText(
                    text = state.title,
                    style = MiraType.Section,
                    color = MiraColors.Ivory,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
            }

            // Centre transport. Forced LTR: rewind is always on the left,
            // fast-forward on the right, whatever the chrome language is.
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                Row(
                    modifier = Modifier.align(Alignment.Center),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(56.dp),
                ) {
                    MiraPlayerSeekButton(
                        seconds = state.seekSeconds,
                        forward = false,
                        onClick = {
                            actions.onUserInteraction()
                            actions.onRewind()
                        },
                    )
                    if (state.isBuffering) {
                        Box(
                            modifier = Modifier
                                .size(76.dp)
                                .clip(CircleShape)
                                .background(MiraColors.Graphite.copy(alpha = 0.72f)),
                            contentAlignment = Alignment.Center,
                        ) {
                            CircularProgressIndicator(
                                color = MiraColors.Red,
                                strokeWidth = 4.dp,
                                modifier = Modifier.size(44.dp),
                            )
                        }
                    } else {
                        Box(
                            modifier = Modifier
                                .size(76.dp)
                                .clip(CircleShape)
                                .background(MiraColors.Ivory)
                                .clickable(onClick = {
                                    actions.onUserInteraction()
                                    actions.onPlayPause()
                                }),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                painter = painterResource(
                                    when {
                                        state.isEnded -> R.drawable.ic_baseline_replay_24
                                        state.isPlaying -> R.drawable.netflix_pause
                                        else -> R.drawable.netflix_play
                                    }
                                ),
                                contentDescription = null,
                                tint = MiraColors.Obsidian,
                                modifier = Modifier.size(42.dp),
                            )
                        }
                    }
                    MiraPlayerSeekButton(
                        seconds = state.seekSeconds,
                        forward = true,
                        onClick = {
                            actions.onUserInteraction()
                            actions.onFastForward()
                        },
                    )
                }
            }

            // Bottom scrim + action row BELOW the scrub bar (Mostafa:
            // actions under the bar). FullScreenPlayer lifts the inherited
            // scrub bar by the row height when this surface is enabled.
            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(150.dp)
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(
                                Color.Transparent,
                                MiraColors.Obsidian.copy(alpha = 0.82f),
                            )
                        )
                    )
            )
            val speedLabel = "%.2fx".format(state.speed).replace(".0x", "x")
            val audioSubtitlesLabel = stringResource(R.string.mira_player_audio_subtitles)
            val speedTextLabel = stringResource(R.string.mira_player_speed_format, speedLabel)
            val episodesLabel = stringResource(R.string.mira_player_episodes)
            val nextEpisodeLabel = stringResource(R.string.mira_player_next_episode)
            val skipOpLabel = stringResource(R.string.video_skip_op)
            val subtitleOffsetLabel = stringResource(R.string.subtitle_offset)
            val resizeLabel = stringResource(R.string.mira_player_resize)
            val rotateLabel = stringResource(R.string.rotate_video)
            val compressorLabel = stringResource(R.string.compressor)
            val sourcesLabel = stringResource(R.string.mira_player_sources)
            val lockLabel = stringResource(R.string.mira_player_lock)
            val scenesLabel = stringResource(R.string.mira_player_scenes)
            val spatialLabel = stringResource(R.string.mira_player_spatial)
            val items = listOfNotNull(
                MiraPlayerActionItem(
                    iconRes = R.drawable.ic_outline_subtitles_24,
                    label = audioSubtitlesLabel,
                    onClick = actions.onTracks,
                ),
                MiraPlayerActionItem(
                    iconRes = R.drawable.mira_ic_speed,
                    label = speedTextLabel,
                    onClick = actions.onSpeed,
                ),
                if (state.hasEpisodes) MiraPlayerActionItem(
                    iconRes = R.drawable.mira_ic_episodes,
                    label = episodesLabel,
                    onClick = actions.onEpisodes,
                ) else null,
                if (state.hasNextEpisode) MiraPlayerActionItem(
                    iconRes = R.drawable.mira_ic_next,
                    label = nextEpisodeLabel,
                    onClick = actions.onNextEpisode,
                ) else null,
                if (state.showSkipOp) MiraPlayerActionItem(
                    iconRes = R.drawable.mira_ic_skip,
                    label = skipOpLabel,
                    onClick = actions.onSkipOp,
                ) else null,
                if (state.showSubtitleOffset) MiraPlayerActionItem(
                    iconRes = R.drawable.ic_baseline_subtitles_24,
                    label = subtitleOffsetLabel,
                    onClick = actions.onSubtitleOffset,
                ) else null,
                if (state.showResize) MiraPlayerActionItem(
                    iconRes = R.drawable.mira_ic_resize,
                    label = resizeLabel,
                    onClick = actions.onResize,
                ) else null,
                if (state.showRotate) MiraPlayerActionItem(
                    iconRes = R.drawable.mira_ic_rotate,
                    label = rotateLabel,
                    onClick = actions.onRotate,
                ) else null,
                if (state.showCompressor) MiraPlayerActionItem(
                    iconRes = R.drawable.mira_ic_sliders,
                    label = compressorLabel,
                    onClick = actions.onCompressor,
                ) else null,
                MiraPlayerActionItem(
                    iconRes = R.drawable.ic_baseline_bookmark_border_24,
                    label = scenesLabel,
                    onClick = actions.onScenes,
                ),
                if (state.showSpatial) MiraPlayerActionItem(
                    iconRes = R.drawable.baseline_headphones_24,
                    label = spatialLabel,
                    onClick = actions.onToggleSpatial,
                    active = state.spatialOn,
                ) else null,
                MiraPlayerActionItem(
                    iconRes = R.drawable.mira_ic_sources,
                    label = sourcesLabel,
                    onClick = actions.onSources,
                ),
                MiraPlayerActionItem(
                    iconRes = R.drawable.mira_ic_lock,
                    label = lockLabel,
                    onClick = actions.onLockToggle,
                ),
            )
            LazyRow(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .padding(bottom = 10.dp),
                contentPadding = PaddingValues(horizontal = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                items(items) { item ->
                    Column(
                        modifier = Modifier
                            .clip(MiraShape.Card)
                            .clickable(onClick = {
                                actions.onUserInteraction()
                                item.onClick()
                            })
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Icon(
                            painter = painterResource(item.iconRes),
                            contentDescription = item.label,
                            tint = if (item.active) MiraColors.Red else MiraColors.Ivory,
                            modifier = Modifier.size(24.dp),
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        MiraText(
                            text = item.label,
                            style = MiraType.Meta,
                            color = if (item.active) MiraColors.Red else MiraColors.Ivory,
                            maxLines = 1,
                            textAlign = TextAlign.Center,
                        )
                    }
                }
            }
        }
    }

    if (!state.locked && state.showSkipIntro) {
        // Above the scrub bar + action row, end-aligned (RTL-aware).
        Row(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 24.dp, bottom = 104.dp)
                .clip(MiraShape.Pill)
                .background(MiraColors.Graphite.copy(alpha = 0.88f))
                .border(1.dp, MiraColors.Ivory.copy(alpha = 0.55f), MiraShape.Pill)
                .clickable(onClick = {
                    actions.onUserInteraction()
                    actions.onSkipIntro()
                })
                .padding(horizontal = 18.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                painter = painterResource(R.drawable.mira_ic_skip),
                contentDescription = null,
                tint = MiraColors.Ivory,
                modifier = Modifier.size(20.dp),
            )
            MiraText(
                text = stringResource(R.string.mira_player_skip_intro),
                style = MiraType.Body,
                color = MiraColors.Ivory,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
            )
        }
    }

    val countdown = state.nextCountdownSeconds
    if (!state.locked && countdown != null) {
        Column(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 24.dp, bottom = 104.dp)
                .clip(MiraShape.Card)
                .background(MiraColors.Graphite.copy(alpha = 0.92f))
                .border(1.dp, MiraColors.Line, MiraShape.Card)
                .padding(horizontal = 18.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            MiraText(
                text = stringResource(R.string.mira_player_next_in_format, countdown),
                style = MiraType.Body,
                color = MiraColors.Ivory,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
            )
            // Real remaining-time fraction of the 15s countdown window.
            Box(
                modifier = Modifier
                    .width(196.dp)
                    .height(3.dp)
                    .clip(MiraShape.Pill)
                    .background(MiraColors.Line)
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth((countdown / 15f).coerceIn(0f, 1f))
                        .height(3.dp)
                        .background(MiraColors.Red)
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(
                    modifier = Modifier
                        .clip(MiraShape.Pill)
                        .background(MiraColors.Ivory)
                        .clickable(onClick = {
                            actions.onUserInteraction()
                            actions.onPlayNextNow()
                        })
                        .padding(horizontal = 18.dp, vertical = 9.dp),
                ) {
                    MiraText(
                        text = stringResource(R.string.mira_player_play_now),
                        style = MiraType.Body,
                        color = MiraColors.Obsidian,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                    )
                }
                Box(
                    modifier = Modifier
                        .clip(MiraShape.Pill)
                        .border(1.dp, MiraColors.Ivory.copy(alpha = 0.55f), MiraShape.Pill)
                        .clickable(onClick = {
                            actions.onUserInteraction()
                            actions.onCancelNext()
                        })
                        .padding(horizontal = 18.dp, vertical = 9.dp),
                ) {
                    MiraText(
                        text = stringResource(R.string.cancel),
                        style = MiraType.Body,
                        color = MiraColors.Ivory,
                        maxLines = 1,
                    )
                }
            }
        }
    }
    }
}

@Composable
private fun MiraPlayerSeekButton(seconds: Int, forward: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(72.dp)
            .clip(CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            painter = painterResource(R.drawable.netflix_skip_forward),
            contentDescription = null,
            tint = MiraColors.Ivory,
            modifier = Modifier
                .size(52.dp)
                .scale(scaleX = if (forward) 1f else -1f, scaleY = 1f),
        )
        MiraText(
            text = seconds.toString(),
            style = MiraType.Meta,
            color = MiraColors.Ivory,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
        )
    }
}
