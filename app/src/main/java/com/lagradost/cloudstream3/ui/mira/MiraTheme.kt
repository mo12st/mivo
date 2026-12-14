/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mira.app.R

/**
 * The sheet's palette, sampled from the source PDF's own pixels:
 * Obsidian 0xFF101012 screen, Graphite 0xFF202024 cards and bars,
 * Dark Crimson 0xFF761D2C depth behind artwork, Vivid Red 0xFFF04452 actions,
 * Ivory 0xFFF2EEEE text.
 *
 * Red is an action colour. It is never used as decoration.
 */
object MiraColors {
    // Desktop :root, verbatim: --bg/--bg2/--card/--elev/--red/--red2/
    // --crimson/--text/--muted/--line. Android chrome reads the same values.
    val Obsidian = Color(0xFF101012)
    val Bg2 = Color(0xFF151518)
    val Graphite = Color(0xFF202024)
    val Elevated = Color(0xFF28282D)
    val Crimson = Color(0xFF761D2C)
    val Ruby = Color(0xFFB92D40)
    val Red = Color(0xFFF04452)
    val Ivory = Color(0xFFF2EEEE)
    val Muted = Color(0xFF99999F)
    val Line = Color(0xFFF2EEEE).copy(alpha = 0.07f)
    val LineStrong = Color(0xFFF2EEEE).copy(alpha = 0.16f)
    val RedSoft = Color(0xFFF04452).copy(alpha = 0.14f)
}

/**
 * Bricolage for display and Manrope for anything read. Arabic has its own pair from page 9 of the
 * identity: Cairo 800 for display, Tajawal 400/500/700 for everything read. Neither Bricolage nor
 * Manrope carries Arabic glyphs, so Arabic text must never be set in them.
 */
object MiraFonts {
    val Display = FontFamily(Font(R.font.bricolage_variable, FontWeight.ExtraBold))
    val Text = FontFamily(Font(R.font.manrope_variable))

    val DisplayArabic = FontFamily(Font(R.font.cairo_variable, FontWeight.ExtraBold))
    val TextArabic = FontFamily(
        Font(R.font.tajawal_regular, FontWeight.Normal),
        Font(R.font.tajawal_medium, FontWeight.Medium),
        Font(R.font.tajawal_bold, FontWeight.Bold),
    )
}

private val ArabicRanges = listOf(
    0x0600..0x06FF, 0x0750..0x077F, 0x08A0..0x08FF, 0xFB50..0xFDFF, 0xFE70..0xFEFF,
)

fun String.hasArabicScript(): Boolean = any { char -> ArabicRanges.any { char.code in it } }

/**
 * Page 10 of the identity: the Latin faces are for Latin names, numbers and letters only, and
 * Arabic text is Cairo or Tajawal. Every text call goes through this, so a mixed screen stays right.
 */
fun TextStyle.forScript(text: String): TextStyle {
    if (!text.hasArabicScript()) return this
    val display = fontFamily == MiraFonts.Display
    return copy(fontFamily = if (display) MiraFonts.DisplayArabic else MiraFonts.TextArabic)
}

/**
 * One type scale for every screen.
 *
 * Page 11 of the identity gives 72 / 48 / 32 / 24 / 16 / 12, but its own screens on pages 15 to 18
 * draw a page header at about 24 to 27sp on a 360dp phone, so the screens win where the two
 * disagree. The big tiers stay for the places the document uses them: the splash wordmark, About,
 * empty states and hero blocks. The floor is kept exactly as written: 12sp minimum anywhere, and
 * 14 percent tracking on labels.
 */
object MiraType {
    // hero tiers, as the table on page 11 states them
    val HeroTitle = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 72.sp,
        lineHeight = 78.sp,
        color = MiraColors.Ivory
    )
    val HeroSection = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 48.sp,
        lineHeight = 54.sp,
        color = MiraColors.Ivory
    )
    val HeroSub = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 32.sp,
        lineHeight = 38.sp,
        color = MiraColors.Ivory
    )
    val HeroSmall = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 24.sp,
        lineHeight = 30.sp,
        color = MiraColors.Ivory
    )

    // in-app tiers, measured off the screens on pages 15 to 18
    val Screen = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 28.sp,
        lineHeight = 34.sp,
        color = MiraColors.Ivory
    )
    val Wordmark = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 22.sp,
        letterSpacing = (-0.44).sp,
        color = MiraColors.Ivory
    )
    val Section = TextStyle(
        fontFamily = MiraFonts.Display,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 18.sp,
        lineHeight = 24.sp,
        color = MiraColors.Ivory
    )
    // Desktop card/row titles are Manrope bold, not display type.
    val CardTitle = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.Bold,
        fontSize = 15.sp,
        lineHeight = 20.sp,
        color = MiraColors.Ivory
    )
    val RowTitle = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.Bold,
        fontSize = 15.sp,
        lineHeight = 20.sp,
        color = MiraColors.Ivory
    )
    val PosterTitle = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.Bold,
        fontSize = 14.sp,
        lineHeight = 18.sp,
        color = MiraColors.Ivory
    )
    val Body = TextStyle(
        fontFamily = MiraFonts.Text,
        fontSize = 14.sp,
        lineHeight = 21.sp,
        color = MiraColors.Muted
    )
    val Button = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.Bold,
        fontSize = 14.sp,
        lineHeight = 18.sp,
        color = MiraColors.Ivory
    )
    /** 12sp is the floor the identity sets for any text, labels included. */
    val Meta = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.SemiBold,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = MiraColors.Muted
    )
    /**
     * Secondary/descriptive text (settings descriptions, counts). No
     * tracking: letter-spacing breaks Arabic joining, and the desktop
     * .sr small / .cap span carry none either.
     */
    val Label = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 17.sp,
        color = MiraColors.Muted
    )
    /** Latin eyebrows only: capitals with tracking, as desktop .tagrow. */
    val Eyebrow = TextStyle(
        fontFamily = MiraFonts.Text,
        fontWeight = FontWeight.Bold,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        letterSpacing = 1.68.sp,
        color = MiraColors.Muted
    )
}

/** Spacing measured off the sheet: 24dp screen margins, 14dp between cards. */
object MiraSpace {
    // Desktop view padding is 32, phone 16; 20 is the Android screen margin.
    val Screen = 20.dp
    val RailGap = 16.dp
    val Block = 32.dp
    val CardGap = 12.dp
    val Bottom = 112.dp
}

object MiraShape {
    val Card = RoundedCornerShape(16.dp)
    val Poster = RoundedCornerShape(12.dp)
    val Button = RoundedCornerShape(11.dp)
    val Input = RoundedCornerShape(11.dp)
    val Sheet = RoundedCornerShape(18.dp)
    val Pill = RoundedCornerShape(50)
}
