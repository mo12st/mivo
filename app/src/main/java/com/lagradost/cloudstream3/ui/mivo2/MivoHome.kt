/*
 * Mivo: a derived copy of CloudStream, licensed under the GNU General Public License v3.
 * Mivo is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License version 3, or (at your option) any later version.
 * It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY.
 * See the LICENSE file for the full text.
 */
package com.lagradost.cloudstream3.ui.mivo2

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lagradost.cloudstream3.SearchResponse
import com.mira.app.R
import kotlinx.coroutines.delay

/**
 * Home: a rotating spotlight over the real provider rails the shell loaded.
 * Every title, poster and score on this screen came from a provider response;
 * loading and empty states say so plainly instead of dressing up placeholders.
 */
@Composable
fun Mivo2HomeScreen(
    state: Mivo2HomeState,
    onItem: (SearchResponse) -> Unit,
    onRetry: () -> Unit,
    onDiscover: () -> Unit,
) {
    when (state) {
        Mivo2HomeState.Loading -> LazyColumn(modifier = Modifier.fillMaxSize()) {
            item { Spacer(Modifier.height(8.dp)) }
            item { Mivo2SkeletonRails() }
            item { Mivo2Loading("بنجهّز لك الرئيسية…") }
        }
        is Mivo2HomeState.Ready -> {
            val data = state.data
            when {
                !data.providersReady -> Column(modifier = Modifier.fillMaxSize()) {
                    Mivo2StateBox(
                        title = "لسه بنجهّز المحتوى",
                        body = "الإضافات لسه بتتحمّل، أو مفيش إضافات مثبّتة بعد. " +
                            "أول ما تجهز، الرئيسية هتتملي لوحدها — أو جرّب تاني دلوقتي.",
                        actionLabel = "حاول تاني",
                        onAction = onRetry,
                    )
                    Box(
                        modifier = Modifier.fillMaxWidth(),
                        contentAlignment = Alignment.Center,
                    ) {
                        Mivo2GhostButton(text = "روح لاكتشف", onClick = onDiscover)
                    }
                }
                data.failed || data.rails.isEmpty() -> Mivo2StateBox(
                    title = "مفيش محتوى وصل",
                    body = "المصادر مردّتش بمحتوى المرة دي. اتأكد من الاتصال وجرّب تاني، " +
                        "أو دوّر بنفسك من اكتشف.",
                    actionLabel = "حاول تاني",
                    onAction = onRetry,
                )
                else -> LazyColumn(modifier = Modifier.fillMaxSize()) {
                    if (data.spotlight.isNotEmpty()) {
                        item(key = "spotlight") {
                            Mivo2Spotlight(items = data.spotlight, onItem = onItem)
                        }
                    }
                    items(data.rails, key = { it.title }) { rail ->
                        Spacer(Modifier.height(30.dp))
                        Mivo2Rail(rail = rail, onItem = onItem)
                    }
                    item { Spacer(Modifier.height(36.dp)) }
                }
            }
        }
    }
}

/**
 * Desktop .spot: full-bleed art, obsidian shade from the reading side, title and
 * real meta over it, red dots for position. Auto-advances; swiping works too.
 */
@Composable
private fun Mivo2Spotlight(items: List<SearchResponse>, onItem: (SearchResponse) -> Unit) {
    val pagerState = rememberPagerState(pageCount = { items.size })
    LaunchedEffect(items.size, pagerState.currentPage) {
        if (items.size > 1) {
            delay(6_000)
            pagerState.animateScrollToPage((pagerState.currentPage + 1) % items.size)
        }
    }
    Column(modifier = Modifier.padding(horizontal = 20.dp)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(380.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(Mivo2Colors.Graphite),
        ) {
            HorizontalPager(state = pagerState, modifier = Modifier.fillMaxSize()) { page ->
                val item = items[page]
                Box(modifier = Modifier.fillMaxSize()) {
                    Mivo2Poster(
                        item = item,
                        shape = RoundedCornerShape(16.dp),
                        showPlaceholderTitle = false,
                        modifier = Modifier.fillMaxSize(),
                    )
                    // Shade: dark at the start (right in RTL) and along the bottom,
                    // mirroring the desktop spotlight gradient.
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.horizontalGradient(
                                    colors = listOf(
                                        Color.Transparent,
                                        Mivo2Colors.Obsidian.copy(alpha = 0.55f),
                                        Mivo2Colors.Obsidian.copy(alpha = 0.94f),
                                    ),
                                )
                            ),
                    )
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.verticalGradient(
                                    colors = listOf(
                                        Color.Transparent,
                                        Mivo2Colors.Obsidian.copy(alpha = 0.8f),
                                    ),
                                    startY = 320f,
                                )
                            ),
                    )
                    Column(
                        modifier = Modifier
                            .align(Alignment.BottomStart)
                            .padding(24.dp),
                    ) {
                        val label = mivo2TypeLabel(item.type)
                        if (label.isNotEmpty()) {
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(Mivo2Colors.Red)
                                    .padding(horizontal = 9.dp, vertical = 3.dp),
                            ) {
                                Text(
                                    text = label,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = Color.White,
                                )
                            }
                            Spacer(Modifier.height(12.dp))
                        }
                        Text(
                            text = item.name,
                            style = MaterialTheme.typography.displayLarge,
                            color = Mivo2Colors.Ivory,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.height(8.dp))
                        Mivo2MetaLine(item)
                        Spacer(Modifier.height(18.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Mivo2PrimaryButton(
                                text = "شاهد الآن",
                                iconRes = R.drawable.ic_baseline_play_arrow_24,
                                onClick = { onItem(item) },
                            )
                            Mivo2GhostButton(
                                text = "التفاصيل",
                                onClick = { onItem(item) },
                            )
                        }
                    }
                }
            }
        }
        if (items.size > 1) {
            Spacer(Modifier.height(14.dp))
            Row(
                modifier = Modifier.padding(horizontal = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                items.indices.forEach { index ->
                    val active = index == pagerState.currentPage
                    Box(
                        modifier = Modifier
                            .height(8.dp)
                            .width(if (active) 26.dp else 8.dp)
                            .clip(CircleShape)
                            .background(
                                if (active) Mivo2Colors.Red
                                else Mivo2Colors.Ivory.copy(alpha = 0.3f)
                            )
                            .clickable { /* position is driven by swipe/auto-advance */ },
                    )
                }
            }
        }
    }
}
