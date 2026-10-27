package com.personalagent.core.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight

@Composable
fun AgentTheme(content: @Composable () -> Unit) {
    val colors =
        if (isSystemInDarkTheme())
            darkColorScheme(
                primary = Color(0xFFA0CCF3),
                background = Color(0xFF101C29),
                surface = Color(0xFF182B3D),
                secondaryContainer = Color(0xFF243F57),
                onSecondaryContainer = Color(0xFFDCEAF6),
                outlineVariant = Color(0xFF41566A),
            )
        else
            lightColorScheme(
                primary = Color(0xFF235E91),
                onPrimary = Color.White,
                background = Color(0xFFF3F7FB),
                surface = Color.White,
                secondaryContainer = Color(0xFFDCEAF6),
                onSecondaryContainer = Color(0xFF152C45),
                outlineVariant = Color(0xFFC3D3E2),
                onSurface = Color(0xFF152C45),
                onBackground = Color(0xFF152C45),
                onSurfaceVariant = Color(0xFF536577),
                error = Color(0xFF984522),
            )
    val base = Typography()
    MaterialTheme(
        colorScheme = colors,
        typography =
            Typography(
                headlineLarge =
                    base.headlineLarge.copy(
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                    ),
                headlineMedium =
                    base.headlineMedium.copy(
                        fontFamily = FontFamily.SansSerif,
                        fontWeight = FontWeight.Medium,
                    ),
                labelSmall = base.labelSmall.copy(fontFamily = FontFamily.Monospace),
            ),
        content = content,
    )
}
