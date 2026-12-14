/*
 * Mivo — Netflix-inspired design tokens.
 * DROP-IN FILE — copy to:
 *   app/src/main/java/com/lagradost/cloudstream3/ui/mira/MivoNetflixTheme.kt
 *
 * Additive only: it does NOT modify MiraTheme.kt, MiraTokens.kt or any
 * existing file. It reads the existing MIRA palette / fonts and adds the
 * Netflix-pattern layer on top of them, so deleting this file reverts the
 * redesign cleanly.
 *
 * Branding: Mivo (formerly MIRA). Palette and fonts are unchanged:
 *   Obsidian #101012, Graphite #202024, Crimson #761D2C,
 *   Vivid Red #F04452, Ruby #B92D40, Ivory #F2EEEE.
 *   Manrope (text) + Bricolage Grotesque (display),
 *   Cairo 800 / Tajawal (Arabic) — via the existing MiraText / forScript().
 *
 * No Netflix assets, logos, fonts or trademarked content are used.
 * Only generic UI patterns: dark cinematic hero, horizontal poster rails,
 * Top-10 ranking, metadata row, episode thumbnails, bottom navigation.
 * This file is original code written for Mivo, GPL v3 like the rest of
 * the app (derived from CloudStream, GPL v3 — see LICENSE).
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Netflix-pattern tokens, expressed in Mivo colours.
 *
 * The one rule that makes the whole redesign hang together:
 * Ivory is the primary action (Play). Vivid Red is signal only —
 * progress, Top-10, match %, live dot. It is never a large fill.
 * Crimson is depth behind artwork, never a button.
 */
object MivoNetflix {

    // --- Hero ------------------------------------------------------------
    /** Hero backdrop ratio on phones (Netflix mobile hero is ~16:9–4:5). */
    const val HERO_ASPECT_W = 16f
    const val HERO_ASPECT_H = 9f

    /** Three-stop cinematic fade: clear -> 55% Obsidian -> solid Obsidian. */
    val heroScrim: Brush
        get() = Brush.verticalGradient(
            0.00f to MiraToken.bgCanvas.copy(alpha = 0f),
            0.55f to MiraToken.bgCanvas.copy(alpha = 0.55f),
            1.00f to MiraToken.bgCanvas,
        )

    /** Top scrim so the wordmark / back button stay legible over art. */
    val heroTopScrim: Brush
        get() = Brush.verticalGradient(
            0.00f to MiraToken.bgCanvas.copy(alpha = 0.72f),
            0.35f to MiraToken.bgCanvas.copy(alpha = 0f),
        )

    // --- Rails / posters -------------------------------------------------
    /** Poster ratio everywhere (Netflix, and the existing Mira rule). */
    const val POSTER_RATIO = 2f / 3f
    /** Landscape (Continue Watching / episode thumb) ratio. */
    const val LANDSCAPE_RATIO = 16f / 9f

    /** Rail poster width on a 360dp phone; 3 fit + a peek of the 4th. */
    val posterWidth = 124.dp
    val posterGap = 16.dp // desktop .car gap
    val railGap = 16.dp
    val continueCardWidth = 240.dp

    /** Top-10 numeral: Bricolage 800, very large, tertiary — the number
     *  is the layout, the poster overlaps it by 16dp. */
    val top10Number = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 88.sp,
        lineHeight = 88.sp,
        color = MiraToken.textTertiary,
    )
    val top10Overlap = 16.dp

    // --- Buttons ---------------------------------------------------------
    /** Primary Play: Ivory fill, Obsidian text, 52dp tall, 12dp radius
     *  (Netflix Play is white; Mivo's white is Ivory). */
    val playHeight = 48.dp
    /** Secondary (My List / Download): transparent, 1dp Strong border. */
    val secondaryHeight = 48.dp

    // --- Metadata row ----------------------------------------------------
    /** "97% Match" — Netflix uses green; Mivo's success token is the
     *  same idea in the existing palette. Never red: red means progress. */
    val matchColor: Color get() = MiraToken.stateSuccess
    /** Quality badge (HD / 4K): 1dp border, 4dp radius, 11sp caps. */
    val badgeBorder: Color get() = MiraToken.borderStrong

    // --- Progress --------------------------------------------------------
    /** Progress track: Ivory at 16% (Netflix) — the existing Mira
     *  `Line` (Ivory 12%) is close; keep Mira's, do not invent a new one. */
    val progressHeight = 4.dp // desktop .pbar
    val progressFill: Color get() = MiraToken.signal // Vivid Red #F04452

    // --- Bottom navigation -----------------------------------------------
    /** Netflix bottom bar: 4 tabs, icon + 11–12sp label, active = Ivory
     *  with a 2dp signal underline. The existing MiraBottomBar already
     *  does exactly this — keep it, do not rebuild it. */
    val bottomBarHeightMin = 68.dp

    // --- Shared chrome, matched to desktop --------------------------------
    /** Gem identity gradient (desktop .av / .share-card): ruby into crimson. */
    val gemBrush: Brush
        get() = Brush.linearGradient(
            listOf(MiraColors.Red, MiraColors.Ruby, MiraColors.Crimson)
        )

    /** Avatar fill (desktop .av): ruby -> crimson diagonal. */
    val avatarBrush: Brush
        get() = Brush.linearGradient(listOf(MiraColors.Ruby, MiraColors.Crimson))

    /** Graphite card fill: --bg2 lifting into --card, no crimson flood. */
    val cardBrush: Brush
        get() = Brush.verticalGradient(listOf(MiraColors.Graphite, MiraColors.Bg2))

    /** Active nav wash (desktop .ni.on): red 17% fading to red 4%. */
    val navActiveBrush: Brush
        get() = Brush.horizontalGradient(
            listOf(MiraColors.Red.copy(alpha = 0.17f), MiraColors.Red.copy(alpha = 0.04f))
        )

    /** Player bottom chrome (desktop .pl .ctl): clear -> 55% -> 92% black. */
    val playerBottomScrim: Brush
        get() = Brush.verticalGradient(
            0.00f to Color.Transparent,
            0.45f to Color.Black.copy(alpha = 0.55f),
            1.00f to Color.Black.copy(alpha = 0.92f),
        )

    /** Player top chrome (desktop .pl .top): 75% black -> clear. */
    val playerTopScrim: Brush
        get() = Brush.verticalGradient(
            listOf(Color.Black.copy(alpha = 0.75f), Color.Transparent)
        )

    /** Settings group surface (desktop .grp): --bg2, 16 radius, hairline. */
    val settingsGroup: Color get() = MiraColors.Bg2
}

/**
 * Shared (non-Mira) screens — Extensions, Settings, Plugins — currently
 * use the upstream CloudStream palette, NOT the Mira palette:
 *   shared/.../theme/Palette.kt: DarkBlackBg #111111, Primary #3D50FA (blue)
 * That is why those screens still look like CloudStream.
 *
 * PATCH (apply by hand in Scheme.kt / Palette.kt — see PATCH-PLAN.md):
 *   darkScheme().copy(
 *     background      = #101012 Obsidian,
 *     surfaceVariant  = #202024 Graphite,
 *     surface         = #202024 Graphite,
 *     surfaceContainer= #2A2A30,
 *     onBackground    = #F2EEEE Ivory,
 *     onSurfaceVariant= #A3A0A1,
 *     icon            = #A3A0A1,
 *     primary         = #F04452 Vivid Red,
 *     ongoing         = #F04452 Vivid Red,
 *     isLight         = false,
 *   )
 * Do NOT change the light / Dracula / Lavender / SilentBlue schemes —
 * only the default Dark scheme, which is what Mivo ships with.
 */
object MivoSharedThemePatch {
    val background = Color(0xFF101012)
    val surfaceVariant = Color(0xFF202024)
    val surface = Color(0xFF202024)
    val surfaceContainer = Color(0xFF28282D)
    val onBackground = Color(0xFFF2EEEE)
    val onSurfaceVariant = Color(0xFF99999F)
    val primary = Color(0xFFF04452)
    val ongoing = Color(0xFFF04452)
}
