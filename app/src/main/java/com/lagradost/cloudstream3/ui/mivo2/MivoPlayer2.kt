/*
 * Mivo — NEW Android player (ui.mivo2), piece 3 of the new UI.
 * GPL v3, like the rest of the app (derived from CloudStream).
 *
 * Engine reuse only, no old UI: playback is driven directly through
 * [CS3IPlayer] (the same ExoPlayer engine GeneratorPlayer uses: headers,
 * DRM, torrents, subtitle decoding, preview thumbnails, skip stamps)
 * attached to a programmatic Media3 PlayerView with its controller
 * disabled. FullScreenPlayer / GeneratorPlayer / MiraPlayer and their
 * XML chrome (fragment_player.xml, player_custom_layout.xml) are never
 * inflated here, so nothing of the old surface can show.
 *
 * Links come from the existing provider internals exactly as the old
 * details screen did: [RepoLinkGenerator] over [ResultEpisode]s, which
 * calls APIRepository.loadLinks -> provider.loadLinks -> extractors,
 * with the same 20-minute link cache, the same quality-profile link
 * ranking ([VideoState.sortLinks]), the same auto-skip-loading
 * priority, mirror fallback on error, subtitle auto-select, resume
 * position ([DataStoreHelper.setViewPosAndResume]) and AniSkip /
 * AnimeSkip stamps ([SkipAPI]).
 *
 * Shell contract (see MivoPlaybackRequest / MivoPlayerHost below):
 * the shell owns navigation and simply shows this composable full
 * screen; onExit is called for back / close. This file never navigates.
 */
package com.lagradost.cloudstream3.ui.mivo2

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.ViewGroup
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.AnimeLoadResponse
import com.lagradost.cloudstream3.DubStatus
import com.lagradost.cloudstream3.Episode
import com.lagradost.cloudstream3.LiveStreamLoadResponse
import com.lagradost.cloudstream3.LoadResponse
import com.lagradost.cloudstream3.MovieLoadResponse
import com.lagradost.cloudstream3.SeasonData
import com.lagradost.cloudstream3.TorrentLoadResponse
import com.lagradost.cloudstream3.TvSeriesLoadResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.isLiveStream
import com.lagradost.cloudstream3.isMovieType
import com.mira.app.R
import com.lagradost.cloudstream3.ui.player.CS3IPlayer
import com.lagradost.cloudstream3.ui.player.CSPlayerEvent
import com.lagradost.cloudstream3.ui.player.CSPlayerLoading
import com.lagradost.cloudstream3.ui.player.CustomDecoder
import com.lagradost.cloudstream3.ui.player.DownloadEvent
import com.lagradost.cloudstream3.ui.player.ErrorEvent
import com.lagradost.cloudstream3.ui.player.LOADTYPE_INAPP
import com.lagradost.cloudstream3.ui.player.PlayerAttachedEvent
import com.lagradost.cloudstream3.ui.player.PlayerEvent
import com.lagradost.cloudstream3.ui.player.PlayerEventSource
import com.lagradost.cloudstream3.ui.player.PositionEvent
import com.lagradost.cloudstream3.ui.player.RepoLinkGenerator
import com.lagradost.cloudstream3.ui.player.StatusEvent
import com.lagradost.cloudstream3.ui.player.SubtitleData
import com.lagradost.cloudstream3.ui.player.TimestampInvokedEvent
import com.lagradost.cloudstream3.ui.player.TimestampSkippedEvent
import com.lagradost.cloudstream3.ui.player.VideoEndedEvent
import com.lagradost.cloudstream3.ui.player.VideoLink
import com.lagradost.cloudstream3.ui.player.VideoState
import com.lagradost.cloudstream3.ui.player.source_priority.QualityDataHelper
import com.lagradost.cloudstream3.ui.result.ResultEpisode
import com.lagradost.cloudstream3.ui.result.buildResultEpisode
import com.lagradost.cloudstream3.ui.result.getId
import com.lagradost.cloudstream3.ui.subtitles.SubtitlesFragment
import com.lagradost.cloudstream3.utils.AppContextUtils.sortSubs
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.lagradost.cloudstream3.utils.Qualities
import com.lagradost.cloudstream3.utils.videoskip.SkipAPI
import com.lagradost.cloudstream3.utils.videoskip.VideoSkipStamp
import kotlinx.collections.immutable.toPersistentSet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

private const val TAG = "MivoPlayer2"

/** Same preference key/format FullScreenPlayer used, so scenes carry over. */
private const val SCENE_BOOKMARKS_PREF = "mira_scene_bookmarks"
private const val MAX_SCENE_BOOKMARKS = 200

// Mivo identity (desktop tokens): obsidian, graphite, ivory, crimson signal.
private val MivoObsidian = Color(0xFF101012)
private val MivoGraphite = Color(0xFF202024)
private val MivoIvory = Color(0xFFF2EEEE)
private val MivoMuted = Color(0xFF99999F)
private val MivoSignal = Color(0xFFF04452)
private val MivoCrimson = Color(0xFF761D2C)

/**
 * Everything the player needs, in the shape the old details screen
 * already produced. Build it with [from] (LoadResponse + optional
 * Episode) or [fromEpisodes] when the shell already has
 * [ResultEpisode]s (e.g. from its own details state).
 *
 * [episodes] is the full ordered list for next/previous + autoplay;
 * [startIndex] is where playback begins. Episode ids are computed
 * exactly as ResultViewModel2 computed them, so resume positions,
 * watched state and Continue Watching stay shared with the old UI.
 */
class MivoPlaybackRequest(
    val response: LoadResponse,
    val episodes: List<ResultEpisode>,
    val startIndex: Int,
) {
    init {
        require(episodes.isNotEmpty()) { "MivoPlaybackRequest needs at least one episode" }
        require(startIndex in episodes.indices) { "startIndex out of range" }
    }

    companion object {
        /**
         * LoadResponse + episode, as the shell's details screen has them.
         * [episode] null = play from the first episode (or the movie).
         * [dubStatus] picks the anime dub/sub track; null prefers
         * Subbed, then Dubbed, then whatever the provider returned.
         * Returns null only when the response has nothing playable
         * (no episodes / unknown response type) — the shell should
         * keep the user on details in that case.
         */
        fun from(
            response: LoadResponse,
            episode: Episode? = null,
            dubStatus: DubStatus? = null,
        ): MivoPlaybackRequest? {
            val mainId = response.getId()
            val episodes: List<ResultEpisode> = when (response) {
                is AnimeLoadResponse -> {
                    val status = dubStatus?.takeIf { response.episodes[it]?.isNotEmpty() == true }
                        ?: listOf(DubStatus.Subbed, DubStatus.Dubbed)
                            .firstOrNull { response.episodes[it]?.isNotEmpty() == true }
                        ?: response.episodes.entries.firstOrNull { it.value.isNotEmpty() }?.key
                        ?: return null
                    val seen = HashSet<Int>()
                    response.episodes[status].orEmpty()
                        .mapIndexedNotNull { index, ep ->
                            val epNumber = ep.episode ?: (index + 1)
                            val id = mainId + epNumber + status.id * 1_000_000 +
                                (ep.season?.times(10_000) ?: 0)
                            if (!seen.add(id)) return@mapIndexedNotNull null
                            val seasonData = response.seasonNames.seasonData(ep.season)
                            buildResultEpisode(
                                headerName = response.name,
                                name = ep.name,
                                poster = ep.posterUrl,
                                episode = epNumber,
                                seasonIndex = ep.season,
                                season = seasonData?.displaySeason ?: ep.season,
                                data = ep.data,
                                apiName = response.apiName,
                                id = id,
                                index = index,
                                rating = ep.score,
                                description = ep.description,
                                isFiller = null,
                                tvType = response.type,
                                parentId = mainId,
                                totalEpisodeIndex = ep.season?.let { season ->
                                    response.getTotalEpisodeIndex(epNumber, season)
                                },
                                airDate = ep.date,
                                runTime = ep.runTime,
                                seasonData = seasonData,
                            )
                        }
                        .sortedWith(compareBy({ it.seasonIndex ?: 0 }, { it.episode }))
                }

                is TvSeriesLoadResponse -> {
                    val seen = HashSet<Int>()
                    response.episodes
                        .sortedBy { (it.season?.times(10_000) ?: 0) + (it.episode ?: 0) }
                        .mapIndexedNotNull { index, ep ->
                            val epNumber = ep.episode ?: (index + 1)
                            val id = mainId + (ep.season?.times(100_000) ?: 0) + epNumber + 1
                            if (!seen.add(id)) return@mapIndexedNotNull null
                            val seasonData = response.seasonNames.seasonData(ep.season)
                            buildResultEpisode(
                                headerName = response.name,
                                name = ep.name,
                                poster = ep.posterUrl,
                                episode = epNumber,
                                seasonIndex = ep.season,
                                season = seasonData?.displaySeason ?: ep.season,
                                data = ep.data,
                                apiName = response.apiName,
                                id = id,
                                index = index,
                                rating = ep.score,
                                description = ep.description,
                                isFiller = null,
                                tvType = response.type,
                                parentId = mainId,
                                totalEpisodeIndex = ep.season?.let { season ->
                                    response.getTotalEpisodeIndex(epNumber, season)
                                },
                                airDate = ep.date,
                                runTime = ep.runTime,
                                seasonData = seasonData,
                            )
                        }
                }

                is MovieLoadResponse -> listOf(single(response, mainId, response.dataUrl))
                is LiveStreamLoadResponse -> listOf(single(response, mainId, response.dataUrl))
                is TorrentLoadResponse -> listOf(
                    single(response, mainId, response.torrent ?: response.magnet ?: "")
                )

                else -> return null
            }
            if (episodes.isEmpty()) return null
            val start = if (episode == null) 0 else episodes.indexOfFirst {
                it.data == episode.data &&
                    it.episode == (episode.episode ?: it.episode) &&
                    it.seasonIndex == episode.season
            }.takeIf { it >= 0 } ?: episodes.indexOfFirst { it.data == episode.data }
                .takeIf { it >= 0 } ?: 0
            return MivoPlaybackRequest(response, episodes, start)
        }

        /**
         * Season/episode-number variant matching the details screen's
         * onPlay(response, season, episode) callback. Nulls = first
         * episode / movie. Unknown season+episode falls back to first.
         */
        fun from(
            response: LoadResponse,
            season: Int?,
            episodeNumber: Int?,
            dubStatus: DubStatus? = null,
        ): MivoPlaybackRequest? {
            val base = from(response, episode = null, dubStatus = dubStatus) ?: return null
            if (episodeNumber == null) return base
            val index = base.episodes.indexOfFirst {
                it.episode == episodeNumber && (season == null || it.seasonIndex == season)
            }.takeIf { it >= 0 } ?: return base
            return MivoPlaybackRequest(base.response, base.episodes, index)
        }

        /** Shell already built ResultEpisodes (same ids as details). */
        fun fromEpisodes(
            response: LoadResponse,
            episodes: List<ResultEpisode>,
            start: ResultEpisode,
        ): MivoPlaybackRequest? {
            if (episodes.isEmpty()) return null
            val index = episodes.indexOfFirst { it.id == start.id }
                .takeIf { it >= 0 } ?: return null
            return MivoPlaybackRequest(response, episodes, index)
        }

        private fun single(response: LoadResponse, mainId: Int, data: String) =
            buildResultEpisode(
                headerName = response.name,
                name = response.name,
                poster = null,
                episode = 0,
                seasonIndex = null,
                season = null,
                data = data,
                apiName = response.apiName,
                id = mainId,
                index = 0,
                rating = null,
                description = null,
                isFiller = null,
                tvType = response.type,
                parentId = mainId,
                totalEpisodeIndex = null,
            )

        private fun List<SeasonData>?.seasonData(season: Int?): SeasonData? =
            if (season == null) null else this?.firstOrNull { it.season == season }
    }
}

/** One saved scene, same JSON shape as the old player's bookmarks. */
data class MivoSceneBookmark(val title: String, val positionMs: Long, val savedAtMs: Long)

private enum class MivoSheet { None, Episodes, Subtitles, Links, Scenes, Speed }

/**
 * Playback state + engine wiring. All mutations that touch the engine
 * or Compose state are marshalled to the main thread; provider link
 * callbacks arrive on provider threads.
 */
@OptIn(UnstableApi::class)
private class MivoPlayerController(
    private val request: MivoPlaybackRequest,
    private val scope: CoroutineScope,
) {
    val player = CS3IPlayer()
    private val generator = RepoLinkGenerator(request.episodes, page = request.response)
    private val main = Handler(Looper.getMainLooper())

    private var context: Context? = null
    private var exoView: androidx.media3.ui.PlayerView? = null
    private var mediaSession: MediaSession? = null
    private var loadJob: Job? = null
    private var preloadJob: Job? = null
    private var stampJob: Job? = null
    private var disposed = false

    var index by mutableStateOf(request.startIndex)
        private set
    val episode: ResultEpisode get() = request.episodes[index]
    val hasNext: Boolean get() = index < request.episodes.lastIndex
    val hasPrev: Boolean get() = index > 0
    val isEpisodic: Boolean
        get() = request.episodes.size > 1 && !episode.tvType.isMovieType()

    var loadingLinks by mutableStateOf(true)
        private set
    var linkCount by mutableStateOf(0)
        private set
    var fatalError by mutableStateOf<String?>(null)
        private set
    var status by mutableStateOf(CSPlayerLoading.IsBuffering)
        private set
    var positionMs by mutableStateOf(0L)
        private set
    var durationMs by mutableStateOf(0L)
        private set
    var speed by mutableStateOf(1f)
        private set
    var stamp by mutableStateOf<VideoSkipStamp?>(null)
        private set
    var downloadText by mutableStateOf<String?>(null)
        private set

    private val links = LinkedHashMap<String, VideoLink>()
    private val errored = HashSet<VideoLink>()
    private val subtitles = LinkedHashSet<SubtitleData>()
    var subtitleList by mutableStateOf<List<SubtitleData>>(emptyList())
        private set
    var selectedSubtitle by mutableStateOf<SubtitleData?>(null)
        private set
    var currentLink by mutableStateOf<VideoLink?>(null)
        private set
    /** Ranked, usable-first link list for the (source-name-free) picker. */
    var rankedLinks by mutableStateOf<List<VideoLink>>(emptyList())
        private set

    private val started = AtomicBoolean(false)
    private var forceClearCache = false
    private var startAtZero = false
    private var stampsRequestedFor = -1
    private var preloadedFor = -1
    private var lastSaveAt = 0L
    private var seekSeconds = 10

    fun attach(ctx: Context, view: androidx.media3.ui.PlayerView) {
        context = ctx
        exoView = view
        seekSeconds = try {
            val prefs = PreferenceManager.getDefaultSharedPreferences(ctx)
            prefs.getInt(ctx.getString(R.string.double_tap_seek_time_key), 10)
        } catch (_: Exception) {
            10
        }
        // Subtitle rendering/style identical to the old surface.
        try {
            CustomDecoder.updateForcedEncoding(ctx)
        } catch (_: Exception) {
        }
        player.initSubtitles(view.subtitleView, null, CustomDecoder.style)
        player.releaseCallbacks()
        player.initCallbacks(
            eventHandler = ::onPlayerEvent,
            requestedListeningPercentages = listOf(50, 80, 90),
        )
        // If links somehow resolved before the view attached, replay now.
        currentLink?.let { playLink(it, sameEpisode = false) }
    }

    fun seekStepMs(): Long = seekSeconds * 1000L

    fun start() = loadEpisode(request.startIndex, atZero = false)

    fun loadEpisode(newIndex: Int, atZero: Boolean) {
        if (disposed || newIndex !in request.episodes.indices) return
        savePosition()
        index = newIndex
        startAtZero = atZero
        started.set(false)
        fatalError = null
        stamp = null
        downloadText = null
        positionMs = 0L
        durationMs = 0L
        status = CSPlayerLoading.IsBuffering
        links.clear()
        errored.clear()
        subtitles.clear()
        subtitleList = emptyList()
        selectedSubtitle = null
        currentLink = null
        rankedLinks = emptyList()
        linkCount = 0
        loadingLinks = true
        player.addTimeStamps(emptyList())
        player.setSubtitleOffset(0)
        // Stop the previous episode's audio while links load (old player
        // released on Resource.Loading for the same reason).
        player.handleEvent(CSPlayerEvent.Pause, PlayerEventSource.Player)

        loadJob?.cancel()
        val clear = forceClearCache
        forceClearCache = false
        val offset = newIndex
        loadJob = scope.launch {
            var failure: Throwable? = null
            try {
                generator.generateLinks(
                    clearCache = clear,
                    sourceTypes = LOADTYPE_INAPP,
                    callback = { link -> onLinkLoaded(offset, link) },
                    subtitleCallback = { sub -> onSubtitleLoaded(offset, sub) },
                    offset = offset,
                    isCasting = false,
                )
            } catch (t: Throwable) {
                failure = t
                Log.e(TAG, "generateLinks failed", t)
            }
            main.post {
                if (disposed || offset != index) return@post
                loadingLinks = false
                if (!started.get()) {
                    if (!tryStart()) {
                        fatalError = failure?.message ?: "no-links"
                    }
                }
            }
        }
    }

    private fun onLinkLoaded(offset: Int, link: VideoLink) {
        val key = link.first?.url ?: link.second?.uri?.toString() ?: return
        if (key.isBlank()) return
        main.post {
            if (disposed || offset != index) return@post
            if (!links.containsKey(key)) {
                links[key] = link
                linkCount = links.size
                refreshRanked()
                // Same early-start rule as GeneratorPlayer: a link at or
                // above AUTO_SKIP_PRIORITY starts playback immediately
                // instead of waiting for every provider to finish.
                if (!started.get() &&
                    QualityDataHelper.getLinkPriority(1, link.first) >=
                    QualityDataHelper.AUTO_SKIP_PRIORITY
                ) {
                    tryStart()
                }
            }
        }
    }

    private fun onSubtitleLoaded(offset: Int, sub: SubtitleData) {
        main.post {
            if (disposed || offset != index) return@post
            if (subtitles.add(sub)) {
                subtitleList = sortSubs(subtitles)
                player.setActiveSubtitles(subtitles)
                autoSelectSubtitle()
            }
        }
    }

    private fun refreshRanked() {
        rankedLinks = VideoState(
            links = links.values.toPersistentSet(),
            erroredLinks = errored.toPersistentSet(),
            instance = 0,
        ).sortLinks(1).filter { it.shouldUseLink }.map { it.link }
    }

    /** Best usable link first; false when nothing playable (yet). */
    private fun tryStart(): Boolean {
        if (started.get()) return true
        refreshRanked()
        val first = rankedLinks.firstOrNull() ?: return false
        if (!started.compareAndSet(false, true)) return true
        playLink(first, sameEpisode = false)
        return true
    }

    private fun playLink(link: VideoLink, sameEpisode: Boolean) {
        val ctx = context ?: run {
            currentLink = link
            return
        }
        currentLink = link
        fatalError = null
        val startPosition = when {
            sameEpisode -> null // engine resumes from saveData()
            startAtZero -> 0L
            else -> resumePosition()
        }
        try {
            player.loadPlayer(
                context = ctx,
                sameEpisode = sameEpisode,
                link = link.first,
                data = link.second,
                startPosition = startPosition,
                subtitles = subtitles,
                subtitle = if (sameEpisode) selectedSubtitle else autoSubtitle(),
                autoPlay = true,
                preview = true,
            )
            if (!sameEpisode) selectedSubtitle = autoSubtitle()
        } catch (t: Throwable) {
            Log.e(TAG, "loadPlayer failed", t)
            onLinkError(t)
        }
    }

    private fun resumePosition(): Long {
        val posDur = DataStoreHelper.getViewPos(episode.id) ?: return 0L
        if (posDur.duration == 0L) return 0L
        if (posDur.position * 100L / posDur.duration > 95L) return 0L
        return posDur.position
    }

    private fun autoSubtitle(): SubtitleData? {
        val lang = try {
            SubtitlesFragment.getAutoSelectLanguageTagIETF()
        } catch (_: Exception) {
            null
        } ?: return null
        if (lang.isEmpty()) return null
        return sortSubs(subtitles).firstOrNull { it.matchesLanguageCode(lang) }
    }

    private fun autoSelectSubtitle() {
        if (!started.get() || selectedSubtitle != null) return
        val sub = autoSubtitle() ?: return
        selectSubtitle(sub, reloadIfNeeded = true)
    }

    fun selectSubtitle(sub: SubtitleData?, reloadIfNeeded: Boolean = true) {
        selectedSubtitle = sub
        val needsReload = try {
            player.setPreferredSubtitles(sub)
        } catch (t: Throwable) {
            Log.e(TAG, "setPreferredSubtitles failed", t)
            false
        }
        if (needsReload && reloadIfNeeded) {
            context?.let { ctx ->
                player.saveData()
                player.reloadPlayer(ctx)
                player.handleEvent(CSPlayerEvent.Play, PlayerEventSource.UI)
            }
        }
    }

    fun selectLink(link: VideoLink) {
        if (link == currentLink) return
        errored.remove(link)
        started.set(true)
        playLink(link, sameEpisode = true)
    }

    private fun onLinkError(error: Throwable) {
        currentLink?.let { errored.add(it) }
        refreshRanked()
        val next = rankedLinks.firstOrNull { it != currentLink }
        if (next != null) {
            // Mirror fallback, position preserved by the engine.
            playLink(next, sameEpisode = true)
            return
        }
        if (loadingLinks) {
            // More links may still arrive; tryStart runs again on each.
            started.set(false)
            status = CSPlayerLoading.IsBuffering
            return
        }
        forceClearCache = true
        fatalError = error.message ?: error.javaClass.simpleName
    }

    /** Skip waiting for the remaining providers; play the best link so far. */
    fun startNow() {
        tryStart()
    }

    fun retry() {
        forceClearCache = true
        loadEpisode(index, atZero = false)
    }

    fun nextEpisode() {
        if (hasNext) loadEpisode(index + 1, atZero = true)
    }

    fun prevEpisode() {
        if (hasPrev) loadEpisode(index - 1, atZero = true)
    }

    fun playPause() {
        if (status == CSPlayerLoading.IsEnded) {
            player.handleEvent(CSPlayerEvent.Restart, PlayerEventSource.UI)
            player.handleEvent(CSPlayerEvent.Play, PlayerEventSource.UI)
        } else {
            player.handleEvent(CSPlayerEvent.PlayPauseToggle, PlayerEventSource.UI)
        }
    }

    fun pause() = player.handleEvent(CSPlayerEvent.Pause, PlayerEventSource.UI)

    fun seekBy(deltaMs: Long) = player.seekTime(deltaMs, PlayerEventSource.UI)

    fun seekTo(position: Long) = player.seekTo(position, PlayerEventSource.UI)

    fun skipStamp() {
        player.handleEvent(CSPlayerEvent.SkipCurrentChapter, PlayerEventSource.UI)
        stamp = null
    }

    /** Heuristic skip-intro (+85s), same rule FullScreenPlayer used. */
    fun skipIntro() = player.seekTime(85_000L, PlayerEventSource.UI)

    fun applySpeed(value: Float) {
        speed = value
        player.setPlaybackSpeed(value)
    }

    fun poll() {
        if (disposed) return
        positionMs = player.getPosition() ?: positionMs
        val dur = player.getDuration() ?: 0L
        if (dur > 0L) durationMs = dur
        if (durationMs > 0L) {
            maybeRequestStamps()
            maybePreloadNext()
            val now = System.currentTimeMillis()
            if (now - lastSaveAt > 5_000L) {
                lastSaveAt = now
                savePosition()
            }
        }
    }

    private fun maybeRequestStamps() {
        if (stampsRequestedFor == index || durationMs <= 0L) return
        val ctx = context ?: return
        val enabled = try {
            PreferenceManager.getDefaultSharedPreferences(ctx)
                .getBoolean(ctx.getString(R.string.enable_skip_op_from_database), true)
        } catch (_: Exception) {
            true
        }
        stampsRequestedFor = index
        if (!enabled) return
        val ep = episode
        val dur = durationMs
        val next = hasNext
        stampJob?.cancel()
        stampJob = scope.launch {
            val stamps = try {
                SkipAPI.videoStamps(request.response, ep, dur, next)
            } catch (t: Throwable) {
                Log.e(TAG, "videoStamps failed", t)
                emptyList()
            }
            main.post {
                if (!disposed && ep.id == episode.id) player.addTimeStamps(stamps)
            }
        }
    }

    private fun maybePreloadNext() {
        if (!hasNext || preloadedFor == index || durationMs <= 0L) return
        if (positionMs * 100L / durationMs < 80L) return
        preloadedFor = index
        val offset = index + 1
        preloadJob?.cancel()
        preloadJob = scope.launch {
            try {
                generator.generateLinks(
                    clearCache = false,
                    sourceTypes = LOADTYPE_INAPP,
                    callback = {},
                    subtitleCallback = {},
                    offset = offset,
                    isCasting = false,
                )
            } catch (t: Throwable) {
                Log.e(TAG, "preload next failed", t)
            }
        }
    }

    fun savePosition() {
        val dur = durationMs
        val pos = player.getPosition() ?: positionMs
        if (dur <= 0L || pos <= 0L) return
        val ep = episode
        if (ep.tvType.isLiveStream() || ep.tvType == TvType.NSFW) return
        try {
            DataStoreHelper.setViewPosAndResume(
                ep.id, pos, dur, ep,
                request.episodes.getOrNull(index + 1),
            )
        } catch (t: Throwable) {
            Log.e(TAG, "savePosition failed", t)
        }
    }

    private fun onPlayerEvent(event: PlayerEvent) {
        when (event) {
            is PlayerAttachedEvent -> {
                val exo = event.player as? ExoPlayer
                mediaSession?.release()
                mediaSession = null
                if (exo != null) {
                    exoView?.player = exo
                    context?.let { ctx ->
                        mediaSession = try {
                            MediaSession.Builder(ctx, exo)
                                .setId(System.currentTimeMillis().toString())
                                .build()
                        } catch (t: Throwable) {
                            Log.e(TAG, "MediaSession failed", t)
                            null
                        }
                    }
                } else {
                    exoView?.player = null
                }
            }

            is StatusEvent -> status = event.isPlaying
            is PositionEvent -> {
                positionMs = event.toMs
                if (event.durationMs > 0L) durationMs = event.durationMs
            }

            is TimestampInvokedEvent -> stamp = event.timestamp
            is TimestampSkippedEvent -> stamp = null
            is ErrorEvent -> onLinkError(event.error)
            is DownloadEvent -> {
                downloadText = if (event.totalBytes > 0L &&
                    event.downloadedBytes + 1024L < event.totalBytes
                ) {
                    val pct = (event.downloadedBytes * 100L / event.totalBytes).toInt()
                    "جارٍ تجهيز البث… $pct٪"
                } else {
                    null
                }
            }

            is VideoEndedEvent -> {
                savePosition()
                val autoplay = context?.let { ctx ->
                    try {
                        PreferenceManager.getDefaultSharedPreferences(ctx)
                            .getBoolean(ctx.getString(R.string.autoplay_next_key), true)
                    } catch (_: Exception) {
                        true
                    }
                } ?: true
                if (autoplay && hasNext) nextEpisode()
            }

            else -> Unit
        }
    }

    // ── Scene bookmarks (shared pref with the old player) ─────────────

    fun bookmarkTitle(): String {
        val ep = episode
        return if (isEpisodic) {
            "${ep.headerName} • م${ep.season ?: 1} ح${ep.episode}"
        } else {
            ep.headerName
        }
    }

    fun loadBookmarks(): List<MivoSceneBookmark> {
        val ctx = context ?: return emptyList()
        val raw = PreferenceManager.getDefaultSharedPreferences(ctx)
            .getString(SCENE_BOOKMARKS_PREF, null) ?: return emptyList()
        return try {
            val array = JSONArray(raw)
            List(array.length()) { i ->
                val obj = array.getJSONObject(i)
                MivoSceneBookmark(
                    title = obj.optString("t"),
                    positionMs = obj.optLong("p"),
                    savedAtMs = obj.optLong("at"),
                )
            }.filter { it.title.isNotEmpty() }
        } catch (t: Throwable) {
            Log.e(TAG, "loadBookmarks failed", t)
            emptyList()
        }
    }

    fun scenesForCurrent(): List<MivoSceneBookmark> =
        loadBookmarks().filter { it.title == bookmarkTitle() }.sortedBy { it.positionMs }

    fun saveScene(): Long {
        val pos = player.getPosition() ?: positionMs
        val title = bookmarkTitle()
        val all = loadBookmarks().toMutableList()
        all.removeAll { it.title == title && abs(it.positionMs - pos) < 2_000L }
        all += MivoSceneBookmark(title, pos, System.currentTimeMillis())
        persistBookmarks(all)
        return pos
    }

    fun clearScenes() {
        val title = bookmarkTitle()
        persistBookmarks(loadBookmarks().filter { it.title != title })
    }

    private fun persistBookmarks(scenes: List<MivoSceneBookmark>) {
        val ctx = context ?: return
        val array = JSONArray()
        scenes.takeLast(MAX_SCENE_BOOKMARKS).forEach { scene ->
            array.put(
                JSONObject()
                    .put("t", scene.title)
                    .put("p", scene.positionMs)
                    .put("at", scene.savedAtMs)
            )
        }
        PreferenceManager.getDefaultSharedPreferences(ctx)
            .edit().putString(SCENE_BOOKMARKS_PREF, array.toString()).apply()
    }

    fun onHostPause() {
        savePosition()
        player.onPause()
    }

    fun onHostResume() {
        context?.let { player.onResume(it) }
    }

    fun dispose() {
        if (disposed) return
        disposed = true
        savePosition()
        loadJob?.cancel()
        preloadJob?.cancel()
        stampJob?.cancel()
        try {
            player.release()
        } catch (t: Throwable) {
            Log.e(TAG, "release failed", t)
        }
        player.releaseCallbacks()
        mediaSession?.release()
        mediaSession = null
        exoView?.player = null
        exoView = null
        context = null
    }
}

private fun Context.findActivity(): Activity? {
    var ctx: Context? = this
    while (ctx is ContextWrapper) {
        if (ctx is Activity) return ctx
        ctx = ctx.baseContext
    }
    return ctx as? Activity
}

private fun formatTime(ms: Long): String {
    val total = (ms / 1000L).coerceAtLeast(0L)
    val h = total / 3600L
    val m = (total % 3600L) / 60L
    val s = total % 60L
    return if (h > 0L) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}

/** Quality only — never a source/provider name on the app surface. */
private fun linkLabel(link: VideoLink, position: Int): String {
    val quality = link.first?.quality
    val qualityText = when {
        quality == null || quality == Qualities.Unknown.value || quality <= 0 -> "تلقائي"
        quality >= 2160 -> "4K"
        else -> "${quality}p"
    }
    return "رابط ${position + 1} • $qualityText"
}

/**
 * Full-screen Mivo player. The shell shows this as its player
 * destination and pops it when [onExit] fires (back button, system
 * back with no sheet open, or the error screen's close action).
 *
 * Arabic-first RTL chrome, crimson signal, controls BELOW the
 * progress bar. Playback auto-starts on the best ranked link,
 * falls back through mirrors on error, resumes from the shared
 * saved position, and autoplays the next episode (respecting the
 * existing autoplay preference) with a cancellable countdown.
 */
@OptIn(UnstableApi::class)
@Composable
fun MivoPlayerHost(
    request: MivoPlaybackRequest,
    onExit: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val controller = remember(request) { MivoPlayerController(request, scope) }

    var controlsVisible by remember { mutableStateOf(true) }
    var interaction by remember { mutableStateOf(0) }
    var sheet by remember { mutableStateOf(MivoSheet.None) }
    var scrubFraction by remember { mutableStateOf<Float?>(null) }
    var skipIntroDoneFor by remember { mutableStateOf(-1) }
    var countdownCancelledFor by remember { mutableStateOf(-1) }
    var scenesVersion by remember { mutableStateOf(0) }
    var savedSceneAt by remember { mutableStateOf<Long?>(null) }

    fun poke() {
        controlsVisible = true
        interaction++
    }

    // Landscape + immersive while the player is on screen; restored after.
    DisposableEffect(controller) {
        val activity = context.findActivity()
        val previousOrientation = activity?.requestedOrientation
        activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        val window = activity?.window
        val insets = window?.let { WindowCompat.getInsetsController(it, it.decorView) }
        insets?.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        insets?.hide(WindowInsetsCompat.Type.systemBars())
        onDispose {
            insets?.show(WindowInsetsCompat.Type.systemBars())
            if (previousOrientation != null) {
                activity.requestedOrientation = previousOrientation
            }
            controller.dispose()
        }
    }

    // Pause + save when the host activity backgrounds (old fragment parity).
    DisposableEffect(controller) {
        val activity = context.findActivity()
        val owner = activity as? LifecycleOwner
        val observer = object : DefaultLifecycleObserver {
            override fun onPause(owner: LifecycleOwner) = controller.onHostPause()
            override fun onResume(owner: LifecycleOwner) = controller.onHostResume()
        }
        owner?.lifecycle?.addObserver(observer)
        onDispose { owner?.lifecycle?.removeObserver(observer) }
    }

    LaunchedEffect(controller) {
        controller.start()
        while (isActive) {
            controller.poll()
            delay(500L)
        }
    }

    val isPlaying = controller.status == CSPlayerLoading.IsPlaying
    LaunchedEffect(controlsVisible, interaction, isPlaying, sheet) {
        if (controlsVisible && isPlaying && sheet == MivoSheet.None) {
            delay(3_500L)
            controlsVisible = false
        }
    }

    BackHandler {
        when {
            sheet != MivoSheet.None -> sheet = MivoSheet.None
            else -> {
                controller.savePosition()
                onExit()
            }
        }
    }

    val episode = controller.episode
    val duration = controller.durationMs
    val position = scrubFraction?.let { (it * duration).toLong() } ?: controller.positionMs
    val remaining = duration - controller.positionMs

    val showSkipIntro = controller.stamp == null &&
        skipIntroDoneFor != controller.index &&
        controller.isEpisodic &&
        controller.positionMs in 3_000L..90_000L &&
        duration > 600_000L &&
        controller.positionMs + 85_000L < duration

    val countdownSeconds = if (
        controller.hasNext && controller.isEpisodic &&
        countdownCancelledFor != controller.index &&
        controller.status != CSPlayerLoading.IsEnded &&
        duration >= 300_000L && remaining in 1L..15_000L
    ) {
        ((remaining + 999L) / 1000L).toInt().coerceIn(1, 15)
    } else {
        null
    }

    // A cancelled countdown must really stop autoplay: pause just
    // before the end so STATE_ENDED never fires (old player parity).
    LaunchedEffect(controller.positionMs, countdownCancelledFor, controller.index) {
        if (countdownCancelledFor == controller.index && controller.hasNext &&
            remaining in 1L..1_200L && isPlaying
        ) {
            controller.pause()
        }
    }

    val scenes = remember(scenesVersion, controller.index, sheet) {
        if (sheet == MivoSheet.Scenes) controller.scenesForCurrent() else emptyList()
    }

    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Box(
            modifier = modifier
                .fillMaxSize()
                .background(Color.Black)
        ) {
            AndroidView(
                factory = { ctx ->
                    androidx.media3.ui.PlayerView(ctx).apply {
                        layoutParams = ViewGroup.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        )
                        useController = false
                        setShowBuffering(
                            androidx.media3.ui.PlayerView.SHOW_BUFFERING_NEVER
                        )
                        resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                        keepScreenOn = true
                        setBackgroundColor(android.graphics.Color.BLACK)
                        controller.attach(ctx, this)
                    }
                },
                modifier = Modifier.fillMaxSize(),
            )

            // Tap = toggle chrome, double-tap sides = seek (physical sides).
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(controller) {
                        detectTapGestures(
                            onTap = {
                                if (sheet == MivoSheet.None) {
                                    controlsVisible = !controlsVisible
                                    if (controlsVisible) interaction++
                                }
                            },
                            onDoubleTap = { offset: Offset ->
                                val step = controller.seekStepMs()
                                if (offset.x > size.width / 2f) {
                                    controller.seekBy(step)
                                } else {
                                    controller.seekBy(-step)
                                }
                                poke()
                            },
                        )
                    }
            )

            val buffering = controller.status == CSPlayerLoading.IsBuffering &&
                controller.currentLink != null
            if (buffering && controller.fatalError == null) {
                CircularProgressIndicator(
                    color = MivoSignal,
                    modifier = Modifier
                        .align(Alignment.Center)
                        .size(56.dp),
                )
            }

            controller.downloadText?.let { text ->
                Text(
                    text = text,
                    color = MivoIvory,
                    fontSize = 13.sp,
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .padding(top = 64.dp)
                        .clip(RoundedCornerShape(50))
                        .background(MivoObsidian.copy(alpha = 0.82f))
                        .padding(horizontal = 14.dp, vertical = 6.dp),
                )
            }

            // ── Chrome ────────────────────────────────────────────────
            AnimatedVisibility(
                visible = controlsVisible,
                enter = fadeIn(),
                exit = fadeOut(),
                modifier = Modifier.fillMaxSize(),
            ) {
                Box(modifier = Modifier.fillMaxSize()) {
                    // Scrims
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(120.dp)
                            .align(Alignment.TopCenter)
                            .background(
                                Brush.verticalGradient(
                                    listOf(Color.Black.copy(alpha = 0.72f), Color.Transparent)
                                )
                            )
                    )
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(190.dp)
                            .align(Alignment.BottomCenter)
                            .background(
                                Brush.verticalGradient(
                                    listOf(Color.Transparent, Color.Black.copy(alpha = 0.82f))
                                )
                            )
                    )

                    // Top bar: back (start = right in RTL) + title
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                    ) {
                        MivoIconButton(
                            iconRes = R.drawable.ic_baseline_arrow_back_24,
                            description = "رجوع",
                            flipRtl = true,
                        ) {
                            controller.savePosition()
                            onExit()
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = episode.headerName,
                                color = MivoIvory,
                                fontSize = 19.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            val sub = episodeLabel(episode, controller.isEpisodic)
                            if (sub.isNotEmpty()) {
                                Text(
                                    text = sub,
                                    color = MivoMuted,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                        if (controller.speed != 1f) {
                            Text(
                                text = "${controller.speed}×",
                                color = MivoSignal,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }

                    // Centre transport
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.Center,
                        modifier = Modifier.align(Alignment.Center),
                    ) {
                        if (controller.isEpisodic) {
                            MivoIconButton(
                                iconRes = R.drawable.baseline_skip_previous_24,
                                description = "الحلقة السابقة",
                                size = 52,
                                enabled = controller.hasPrev,
                            ) {
                                poke()
                                controller.prevEpisode()
                            }
                            Spacer(Modifier.width(10.dp))
                        }
                        MivoIconButton(
                            iconRes = R.drawable.netflix_skip_back,
                            description = "رجوع ${controller.seekStepMs() / 1000} ثوانٍ",
                            size = 56,
                        ) {
                            poke()
                            controller.seekBy(-controller.seekStepMs())
                        }
                        Spacer(Modifier.width(18.dp))
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .size(76.dp)
                                .clip(CircleShape)
                                .background(MivoIvory)
                                .clickable {
                                    poke()
                                    controller.playPause()
                                },
                        ) {
                            Icon(
                                painter = painterResource(
                                    if (isPlaying) R.drawable.netflix_pause
                                    else R.drawable.netflix_play
                                ),
                                contentDescription = if (isPlaying) "إيقاف مؤقت" else "تشغيل",
                                tint = MivoObsidian,
                                modifier = Modifier.size(38.dp),
                            )
                        }
                        Spacer(Modifier.width(18.dp))
                        MivoIconButton(
                            iconRes = R.drawable.netflix_skip_forward,
                            description = "تقديم ${controller.seekStepMs() / 1000} ثوانٍ",
                            size = 56,
                        ) {
                            poke()
                            controller.seekBy(controller.seekStepMs())
                        }
                        if (controller.isEpisodic) {
                            Spacer(Modifier.width(10.dp))
                            MivoIconButton(
                                iconRes = R.drawable.ic_baseline_skip_next_24,
                                description = "الحلقة التالية",
                                size = 52,
                                enabled = controller.hasNext,
                            ) {
                                poke()
                                controller.nextEpisode()
                            }
                        }
                    }

                    // Bottom: progress, then controls BELOW it.
                    Column(
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp, vertical = 10.dp),
                    ) {
                        MivoProgressBar(
                            fraction = if (duration > 0L) {
                                (position.toFloat() / duration.toFloat()).coerceIn(0f, 1f)
                            } else {
                                0f
                            },
                            enabled = duration > 0L,
                            onScrub = { fraction ->
                                scrubFraction = fraction
                                poke()
                            },
                            onScrubEnd = { fraction ->
                                scrubFraction = null
                                if (duration > 0L) {
                                    controller.seekTo((fraction * duration).toLong())
                                }
                                poke()
                            },
                        )
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 2.dp),
                        ) {
                            Text(
                                text = formatTime(position),
                                color = MivoIvory,
                                fontSize = 13.sp,
                            )
                            Spacer(Modifier.weight(1f))
                            if (duration > 0L) {
                                Text(
                                    text = "-${formatTime((duration - position).coerceAtLeast(0L))}",
                                    color = MivoMuted,
                                    fontSize = 13.sp,
                                )
                            }
                        }
                        // Action row under the progress bar.
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceEvenly,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 4.dp),
                        ) {
                            if (controller.isEpisodic) {
                                MivoAction(
                                    iconRes = R.drawable.mira_ic_episodes,
                                    label = "الحلقات",
                                ) {
                                    poke()
                                    sheet = MivoSheet.Episodes
                                }
                            }
                            MivoAction(
                                iconRes = R.drawable.ic_baseline_subtitles_24,
                                label = "الترجمة",
                                active = controller.selectedSubtitle != null,
                            ) {
                                poke()
                                sheet = MivoSheet.Subtitles
                            }
                            MivoAction(
                                iconRes = R.drawable.mira_ic_sources,
                                label = "الجودة",
                            ) {
                                poke()
                                sheet = MivoSheet.Links
                            }
                            MivoAction(
                                iconRes = R.drawable.ic_baseline_speed_24,
                                label = "السرعة",
                                active = controller.speed != 1f,
                            ) {
                                poke()
                                sheet = MivoSheet.Speed
                            }
                            MivoAction(
                                iconRes = R.drawable.ic_baseline_bookmark_border_24,
                                label = "المشاهد",
                            ) {
                                poke()
                                sheet = MivoSheet.Scenes
                            }
                            if (controller.hasNext && controller.isEpisodic) {
                                MivoAction(
                                    iconRes = R.drawable.mira_ic_next,
                                    label = "التالي",
                                ) {
                                    poke()
                                    controller.nextEpisode()
                                }
                            }
                        }
                    }
                }
            }

            // ── Skip pills (reachable without waking chrome) ──────────
            controller.stamp?.let { stamp ->
                MivoPill(
                    text = if (stamp.skipToNextEpisode) "الحلقة التالية" else "تخطي المقدمة",
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(start = 20.dp, bottom = 118.dp),
                ) {
                    controller.skipStamp()
                    poke()
                }
            }
            if (showSkipIntro) {
                MivoPill(
                    text = "تخطي المقدمة",
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(start = 20.dp, bottom = 118.dp),
                ) {
                    skipIntroDoneFor = controller.index
                    controller.skipIntro()
                    poke()
                }
            }

            // ── Next-episode countdown ────────────────────────────────
            countdownSeconds?.let { seconds ->
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(end = 20.dp, bottom = 118.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(MivoGraphite.copy(alpha = 0.96f))
                        .border(1.dp, MivoIvory.copy(alpha = 0.14f), RoundedCornerShape(16.dp))
                        .padding(16.dp),
                ) {
                    Text(
                        text = "الحلقة التالية خلال $seconds",
                        color = MivoIvory,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    Spacer(Modifier.height(10.dp))
                    Row {
                        MivoPill(text = "تشغيل الآن", filled = true) {
                            controller.nextEpisode()
                            poke()
                        }
                        Spacer(Modifier.width(10.dp))
                        MivoPill(text = "إلغاء") {
                            countdownCancelledFor = controller.index
                            poke()
                        }
                    }
                }
            }

            // ── Loading links ─────────────────────────────────────────
            if (controller.currentLink == null && controller.fatalError == null) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .align(Alignment.Center)
                        .clip(RoundedCornerShape(20.dp))
                        .background(MivoObsidian.copy(alpha = 0.88f))
                        .padding(horizontal = 32.dp, vertical = 26.dp),
                ) {
                    CircularProgressIndicator(color = MivoSignal, modifier = Modifier.size(44.dp))
                    Spacer(Modifier.height(16.dp))
                    Text(
                        text = episode.headerName,
                        color = MivoIvory,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = if (controller.linkCount > 0) {
                            "جارٍ تجهيز التشغيل… (${controller.linkCount})"
                        } else {
                            "جارٍ البحث عن روابط التشغيل…"
                        },
                        color = MivoMuted,
                        fontSize = 14.sp,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                    if (controller.linkCount > 0 && controller.loadingLinks) {
                        Spacer(Modifier.height(14.dp))
                        MivoPill(text = "ابدأ الآن", filled = true) { controller.startNow() }
                    }
                }
            }

            // ── Fatal error ───────────────────────────────────────────
            controller.fatalError?.let {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .align(Alignment.Center)
                        .clip(RoundedCornerShape(20.dp))
                        .background(MivoGraphite.copy(alpha = 0.97f))
                        .border(1.dp, MivoSignal.copy(alpha = 0.4f), RoundedCornerShape(20.dp))
                        .padding(horizontal = 32.dp, vertical = 26.dp),
                ) {
                    Text(
                        text = "تعذّر تشغيل هذا العمل",
                        color = MivoIvory,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = "لا توجد روابط متاحة حاليًا، أو فشلت كل المحاولات.",
                        color = MivoMuted,
                        fontSize = 14.sp,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    Spacer(Modifier.height(18.dp))
                    Row {
                        MivoPill(text = "حاول مجددًا", filled = true) { controller.retry() }
                        Spacer(Modifier.width(10.dp))
                        MivoPill(text = "رجوع") { onExit() }
                    }
                }
            }

            // ── Sheets ────────────────────────────────────────────────
            if (sheet != MivoSheet.None) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color.Black.copy(alpha = 0.45f))
                        .clickable { sheet = MivoSheet.None }
                )
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .heightIn(max = 420.dp)
                        .clip(RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp))
                        .background(MivoGraphite.copy(alpha = 0.98f))
                        .padding(horizontal = 20.dp, vertical = 16.dp),
                ) {
                    val title = when (sheet) {
                        MivoSheet.Episodes -> "الحلقات"
                        MivoSheet.Subtitles -> "الترجمة"
                        MivoSheet.Links -> "الجودة"
                        MivoSheet.Scenes -> "مشاهد محفوظة"
                        MivoSheet.Speed -> "سرعة التشغيل"
                        MivoSheet.None -> ""
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .width(4.dp)
                                .height(20.dp)
                                .clip(RoundedCornerShape(2.dp))
                                .background(MivoSignal)
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            text = title,
                            color = MivoIvory,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .verticalScroll(rememberScrollState())
                    ) {
                        when (sheet) {
                            MivoSheet.Episodes -> {
                                request.episodes.forEachIndexed { i, ep ->
                                    MivoSheetRow(
                                        text = episodeLabel(ep, episodic = true)
                                            .ifEmpty { "حلقة ${ep.episode}" },
                                        sub = ep.name?.takeIf { it.isNotBlank() },
                                        selected = i == controller.index,
                                    ) {
                                        sheet = MivoSheet.None
                                        if (i != controller.index) {
                                            controller.loadEpisode(i, atZero = true)
                                        }
                                        poke()
                                    }
                                }
                            }

                            MivoSheet.Subtitles -> {
                                MivoSheetRow(
                                    text = "بدون ترجمة",
                                    sub = null,
                                    selected = controller.selectedSubtitle == null,
                                ) {
                                    controller.selectSubtitle(null)
                                    sheet = MivoSheet.None
                                    poke()
                                }
                                if (controller.subtitleList.isEmpty()) {
                                    Text(
                                        text = "لا توجد ترجمات متاحة لهذا العمل.",
                                        color = MivoMuted,
                                        fontSize = 14.sp,
                                        modifier = Modifier.padding(vertical = 12.dp),
                                    )
                                }
                                controller.subtitleList.forEach { sub ->
                                    MivoSheetRow(
                                        text = sub.originalName.ifBlank { sub.name },
                                        sub = sub.languageCode,
                                        selected = controller.selectedSubtitle?.url == sub.url,
                                    ) {
                                        controller.selectSubtitle(sub)
                                        sheet = MivoSheet.None
                                        poke()
                                    }
                                }
                            }

                            MivoSheet.Links -> {
                                if (controller.rankedLinks.isEmpty()) {
                                    Text(
                                        text = "جارٍ تحميل الروابط…",
                                        color = MivoMuted,
                                        fontSize = 14.sp,
                                        modifier = Modifier.padding(vertical = 12.dp),
                                    )
                                }
                                controller.rankedLinks.forEachIndexed { i, link ->
                                    MivoSheetRow(
                                        text = linkLabel(link, i),
                                        sub = null,
                                        selected = link == controller.currentLink,
                                    ) {
                                        controller.selectLink(link)
                                        sheet = MivoSheet.None
                                        poke()
                                    }
                                }
                            }

                            MivoSheet.Scenes -> {
                                MivoSheetRow(
                                    text = "حفظ المشهد عند ${formatTime(controller.positionMs)}",
                                    sub = savedSceneAt?.let { "تم الحفظ عند ${formatTime(it)}" },
                                    selected = false,
                                ) {
                                    savedSceneAt = controller.saveScene()
                                    scenesVersion++
                                    poke()
                                }
                                if (scenes.isEmpty()) {
                                    Text(
                                        text = "لا توجد مشاهد محفوظة لهذه الحلقة بعد.",
                                        color = MivoMuted,
                                        fontSize = 14.sp,
                                        modifier = Modifier.padding(vertical = 12.dp),
                                    )
                                }
                                scenes.forEach { scene ->
                                    MivoSheetRow(
                                        text = formatTime(scene.positionMs),
                                        sub = null,
                                        selected = false,
                                    ) {
                                        controller.seekTo(scene.positionMs)
                                        sheet = MivoSheet.None
                                        poke()
                                    }
                                }
                                if (scenes.isNotEmpty()) {
                                    MivoSheetRow(
                                        text = "مسح كل المشاهد",
                                        sub = null,
                                        selected = false,
                                        danger = true,
                                    ) {
                                        controller.clearScenes()
                                        scenesVersion++
                                        poke()
                                    }
                                }
                            }

                            MivoSheet.Speed -> {
                                listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f)
                                    .forEach { value ->
                                        MivoSheetRow(
                                            text = if (value == 1f) "عادية (1×)" else "$value×",
                                            sub = null,
                                            selected = controller.speed == value,
                                        ) {
                                            controller.applySpeed(value)
                                            sheet = MivoSheet.None
                                            poke()
                                        }
                                    }
                            }

                            MivoSheet.None -> Unit
                        }
                    }
                }
            }
        }
    }
}

private fun episodeLabel(episode: ResultEpisode, episodic: Boolean): String {
    if (!episodic) return episode.name?.takeIf { it != episode.headerName } ?: ""
    val base = "الموسم ${episode.season ?: 1} • الحلقة ${episode.episode}"
    val name = episode.name?.takeIf { it.isNotBlank() && it != episode.headerName }
    return if (name == null) base else "$base • $name"
}

@Composable
private fun MivoIconButton(
    iconRes: Int,
    description: String,
    size: Int = 48,
    enabled: Boolean = true,
    flipRtl: Boolean = false,
    onClick: () -> Unit,
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(size.dp)
            .clip(CircleShape)
            .background(MivoObsidian.copy(alpha = if (enabled) 0.55f else 0.25f))
            .clickable(enabled = enabled, onClick = onClick),
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = description,
            tint = if (enabled) MivoIvory else MivoMuted.copy(alpha = 0.5f),
            modifier = Modifier
                .size((size * 0.52f).dp)
                .scale(scaleX = if (flipRtl) -1f else 1f, scaleY = 1f),
        )
    }
}

@Composable
private fun MivoAction(
    iconRes: Int,
    label: String,
    active: Boolean = false,
    onClick: () -> Unit,
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = label,
            tint = if (active) MivoSignal else MivoIvory,
            modifier = Modifier.size(24.dp),
        )
        Text(
            text = label,
            color = if (active) MivoSignal else MivoIvory,
            fontSize = 12.sp,
            modifier = Modifier.padding(top = 3.dp),
        )
    }
}

@Composable
private fun MivoPill(
    text: String,
    modifier: Modifier = Modifier,
    filled: Boolean = false,
    onClick: () -> Unit,
) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(50))
            .background(if (filled) MivoSignal else MivoObsidian.copy(alpha = 0.82f))
            .border(
                1.dp,
                if (filled) MivoSignal else MivoIvory.copy(alpha = 0.35f),
                RoundedCornerShape(50),
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 10.dp),
    ) {
        Text(
            text = text,
            color = MivoIvory,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

@Composable
private fun MivoSheetRow(
    text: String,
    sub: String?,
    selected: Boolean,
    danger: Boolean = false,
    onClick: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(if (selected) MivoCrimson.copy(alpha = 0.45f) else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        if (selected) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(MivoSignal)
            )
            Spacer(Modifier.width(10.dp))
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = text,
                color = when {
                    danger -> MivoSignal
                    selected -> MivoIvory
                    else -> MivoIvory.copy(alpha = 0.92f)
                },
                fontSize = 15.sp,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!sub.isNullOrBlank()) {
                Text(
                    text = sub,
                    color = MivoMuted,
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * Crimson progress track. In RTL it fills from the right (start) and
 * scrubbing maps physical x accordingly. Thumb grows while scrubbing.
 */
@Composable
private fun MivoProgressBar(
    fraction: Float,
    enabled: Boolean,
    onScrub: (Float) -> Unit,
    onScrubEnd: (Float) -> Unit,
) {
    var widthPx by remember { mutableStateOf(1) }
    var scrubbing by remember { mutableStateOf(false) }
    var lastFraction by remember { mutableStateOf(fraction) }

    fun fractionAt(x: Float): Float =
        (1f - (x / widthPx.toFloat())).coerceIn(0f, 1f)

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(28.dp)
            .onSizeChanged { widthPx = it.width.coerceAtLeast(1) }
            .pointerInput(enabled) {
                if (!enabled) return@pointerInput
                detectTapGestures { offset ->
                    onScrubEnd(fractionAt(offset.x))
                }
            }
            .pointerInput(enabled) {
                if (!enabled) return@pointerInput
                detectHorizontalDragGestures(
                    onDragStart = { offset ->
                        scrubbing = true
                        lastFraction = fractionAt(offset.x)
                        onScrub(lastFraction)
                    },
                    onHorizontalDrag = { change, _ ->
                        change.consume()
                        lastFraction = fractionAt(change.position.x)
                        onScrub(lastFraction)
                    },
                    onDragEnd = {
                        scrubbing = false
                        onScrubEnd(lastFraction)
                    },
                    onDragCancel = {
                        scrubbing = false
                        onScrubEnd(lastFraction)
                    },
                )
            },
        contentAlignment = Alignment.CenterStart,
    ) {
        // Track
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(if (scrubbing) 6.dp else 4.dp)
                .clip(RoundedCornerShape(50))
                .background(MivoIvory.copy(alpha = 0.28f))
        )
        // Played (start-aligned = right in RTL)
        Box(
            modifier = Modifier
                .fillMaxWidth(fraction.coerceIn(0f, 1f))
                .height(if (scrubbing) 6.dp else 4.dp)
                .clip(RoundedCornerShape(50))
                .background(MivoSignal)
        )
        // Thumb at the played edge
        Box(
            modifier = Modifier
                .fillMaxWidth(fraction.coerceIn(0f, 1f)),
            contentAlignment = Alignment.CenterEnd,
        ) {
            Box(
                modifier = Modifier
                    .size(if (scrubbing) 18.dp else 14.dp)
                    .clip(CircleShape)
                    .background(MivoSignal)
                    .border(2.dp, MivoIvory, CircleShape)
            )
        }
    }
}
