import org.gradle.api.artifacts.VersionCatalogsExtension

plugins {
    id("personalagent.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android { buildFeatures { compose = true } }

val catalog = extensions.getByType<VersionCatalogsExtension>().named("libs")

dependencies {
    "implementation"(platform(catalog.findLibrary("compose-bom").get()))
    "implementation"(catalog.findLibrary("compose-ui").get())
    "implementation"(catalog.findLibrary("compose-material3").get())
}
