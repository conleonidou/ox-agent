import org.gradle.api.artifacts.VersionCatalogsExtension

plugins {
    kotlin("jvm")
    id("com.android.lint")
}

lint {
    abortOnError = true
    warningsAsErrors = true
    // RFC dependency upgrades are reviewed separately; still report newer versions.
    informational +=
        listOf("GradleDependency", "AndroidGradlePluginVersion", "NewerVersionAvailable")
}

kotlin {
    jvmToolchain(17)
    explicitApi()
}

val catalog = extensions.getByType<VersionCatalogsExtension>().named("libs")

dependencies { "testImplementation"(catalog.findLibrary("junit").get()) }

tasks.withType<Test>().configureEach { useJUnit() }
