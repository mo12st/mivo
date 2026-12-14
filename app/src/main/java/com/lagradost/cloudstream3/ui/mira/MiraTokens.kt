/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * The UI concept's semantic tokens. A screen reads a name from here and never writes a colour,
 * a size or a radius of its own, so one change moves every screen.
 */
object MiraToken {
    // Backgrounds: the desktop custom properties, verbatim
    // (mivo-desktop/src/styles.css :root). One palette, both platforms.
    val bgCanvas = Color(0xFF101012) // --bg obsidian
    val bgSunken = Color(0xFF0B0B0D)
    val bgGroup = Color(0xFF151518) // --bg2: settings groups, sidebar
    val bgSurface = Color(0xFF202024) // --card graphite
    val bgSurface2 = Color(0xFF28282D) // --elev elevated
    val bgAccent = Color(0xFF761D2C) // --crimson depth

    // text
    val textPrimary = Color(0xFFF2EEEE) // --text ivory
    val textSecondary = Color(0xFF99999F) // --muted
    val textTertiary = Color(0xFF6F6F76)
    val textOnIvory = Color(0xFF101012)

    // borders: desktop --line is ivory at 7%, never a solid grey
    val borderSubtle = Color(0xFFF2EEEE).copy(alpha = 0.07f)
    val borderStrong = Color(0xFFF2EEEE).copy(alpha = 0.16f)
    val borderFocus = Color(0xFFF04452)

    // interactive: ivory is Play/primary, red is the signal on top of it
    val interactivePrimary = Color(0xFFF2EEEE)
    val interactivePrimaryPressed = Color(0xFFD9D4D4)

    // signal and states: red is signal, not decoration
    val signal = Color(0xFFF04452) // --red
    val signalPressed = Color(0xFFB92D40) // --red2 ruby
    val crimson = Color(0xFF761D2C) // --crimson
    val signalSoft = Color(0xFFF04452).copy(alpha = 0.14f)
    val toggleOff = Color(0xFF3A3A41) // desktop .toggle track
    // Blur-like chrome: near-opaque obsidian so artwork reads through
    // faintly under the bottom bar / player menus without a real blur pass
    // (cheap on low-end devices, same read as desktop backdrop-filter).
    val chromeBar = Color(0xFF101012).copy(alpha = 0.94f)
    val chromeMenu = Color(0xFF1C1C20).copy(alpha = 0.97f)
    val stateSuccess = Color(0xFF6FB58A)
    val stateWarning = Color(0xFFD9A441)
    val stateError = Color(0xFFF04452)
}

/** s1 to s9. Screen margin is s4, section gap s6, card padding s4. */
object MiraScale {
    val s1 = 4.dp
    val s2 = 8.dp
    val s3 = 12.dp
    val s4 = 16.dp
    val s5 = 24.dp
    val s6 = 32.dp
    val s7 = 48.dp
    val s8 = 64.dp
    val s9 = 96.dp

    val ScreenMargin = 20.dp
    val SectionGap = s6
    val CardPadding = s4
}

/** Radius by role. Posters stay almost square on purpose. */
object MiraRadius {
    // Desktop radii: poster 12, card/group 16 (--r is 14, groups use 16),
    // button 11, input 11, modal 18.
    val Poster = 12.dp
    val Media = 12.dp
    val Surface = 16.dp
    val Input = 11.dp
    val Button = 11.dp
    val Sheet = 18.dp
}

/** Motion: five durations and two curves, no bounce. */
object MiraMotion {
    const val Press = 120
    const val State = 200
    const val Enter = 320
    const val Page = 420
    const val Hero = 640

    val EnterEase = CubicBezierEasing(0.2f, 0.7f, 0.2f, 1f) // desktop --ease
    val StandardEase = CubicBezierEasing(0.2f, 0.7f, 0.2f, 1f)
}

/**
 * The concept's type scale. The older MiraType tiers stay in place until each screen is rebuilt,
 * so nothing moves under a screen that has not been looked at again.
 */
object MiraTypeTokens {
    /** Bricolage 800, 56/58, -2 percent. Hero titles only. */
    val Display = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 56.sp,
        lineHeight = 58.sp,
        letterSpacing = (-1.12).sp,
        color = MiraToken.textPrimary
    )

    /** Bricolage 800, 36/40 on pages. */
    val Heading = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 28.sp,
        lineHeight = 34.sp,
        color = MiraToken.textPrimary
    )

    /** Desktop section heading (.rh h2): 18/24, extra-bold. */
    val Section = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 18.sp,
        lineHeight = 24.sp,
        color = MiraToken.textPrimary
    )

    /** Desktop body is 14/1.5 Manrope (Cairo in Arabic); 15/23 on phone. */
    val Body = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.Normal,
        fontSize = 15.sp,
        lineHeight = 23.sp,
        color = MiraToken.textPrimary
    )

    /** Manrope 600, 14/20 for lists and buttons (desktop .btn/.ni). */
    val List = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = MiraToken.textPrimary
    )

    /** Manrope 600, 13/18. Never below 12. */
    val Caption = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.SemiBold,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        color = MiraToken.textSecondary
    )

    /** Manrope 600, 12/16, the tab label. */
    val Tab = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.SemiBold,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = MiraToken.textSecondary
    )

    /** Manrope 700, 12, uppercase, 12 percent tracking. Labels only. */
    val Label = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.Bold,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        letterSpacing = 1.44.sp,
        color = MiraToken.textSecondary
    )
}
