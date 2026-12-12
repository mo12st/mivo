/*
 * MIRA: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * MIRA is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mira

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.mira.app.R

/**
 * The intro, pages 12 to 14 of the identity, built from code as the document asks, on its timeline:
 * black at 0.00, the Mivo wordmark grows in from 0.20 and holds at 0.90, from 1.20 to 1.80 it
 * slides in from the right, the full logo holds from 1.80 and fades by 2.80, and at about 3.2
 * seconds the tagline and the one button appear.
 */
private const val IntroSeconds = 3.2f

@Composable
fun MiraIntro(onStart: () -> Unit) {
    val run = remember { Animatable(0f) }
    var showCopy by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        run.animateTo(1f, tween(durationMillis = (IntroSeconds * 1000).toInt(), easing = LinearEasing))
        showCopy = true
    }

    val t = run.value * IntroSeconds

    // 0.20 the wordmark appears, 0.50 it has opened, 0.90 it is complete.
    val lineAlpha = if (t >= 0.20f) 1f else 0f
    val open = ((t - 0.20f) / 0.30f).coerceIn(0f, 1f)
    val height = ((t - 0.50f) / 0.40f).coerceIn(0f, 1f)
    // 1.20 to 1.80 the wordmark slides in from the right.
    val slide = ((t - 1.20f) / 0.60f).coerceIn(0f, 1f)
    // 1.80 to 3.20 the full logo stands and then fades.
    val logoAlpha = 1f - ((t - 2.80f) / 0.40f).coerceIn(0f, 1f)

    Box(
        modifier = Modifier.fillMaxSize().background(MiraColors.Obsidian),
        contentAlignment = Alignment.Center,
    ) {
        if (!showCopy) {
            // The wordmark drawable is the whole logo now, so it grows
            // in, slides in from the right and fades on its own.
            Icon(
                painter = painterResource(R.drawable.ic_mira_mark_24),
                contentDescription = null,
                tint = Color.Unspecified,
                modifier = Modifier
                    .width(200.dp)
                    .height(88.dp)
                    .offset(x = (40 * (1f - slide)).dp)
                    .graphicsLayer {
                        scaleX = open.coerceAtLeast(0.01f)
                        scaleY = height.coerceAtLeast(0.01f)
                        alpha = lineAlpha * logoAlpha
                    },
            )
        } else {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
                modifier = Modifier.padding(horizontal = MiraSpace.Screen),
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_mira_mark_24),
                    contentDescription = null,
                    tint = Color.Unspecified,
                    modifier = Modifier
                        .width(200.dp)
                        .height(88.dp),
                )
                Spacer(Modifier.height(24.dp))
                MiraText(
                    text = stringResource(R.string.mira_intro_tagline),
                    style = MiraType.Body,
                )
                Spacer(Modifier.height(40.dp))
                MiraPillButton(
                    text = stringResource(R.string.mira_intro_start),
                    onClick = onStart,
                    filled = true,
                )
            }
        }
    }
}
