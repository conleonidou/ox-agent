import org.gradle.api.artifacts.VersionCatalogsExtension

plugins {
    id("com.android.application")
    kotlin("android")
}

kotlin { jvmToolchain(17) }

android {
    namespace = "com.personalagent." + project.path.removePrefix(":").replace(":", ".")
    compileSdk = 36
    defaultConfig {
        minSdk = 26
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions { unitTests.isIncludeAndroidResources = true }
    lint {
        abortOnError = true
        warningsAsErrors = true
        checkDependencies = true
        // RFC dependency and target-SDK upgrades are reviewed separately; still report advisories.
        informational +=
            listOf(
                "GradleDependency",
                "AndroidGradlePluginVersion",
                "NewerVersionAvailable",
                "OldTargetApi",
            )
    }
}

val catalog = extensions.getByType<VersionCatalogsExtension>().named("libs")

dependencies {
    "testImplementation"(catalog.findLibrary("junit").get())
    "androidTestImplementation"(catalog.findLibrary("androidx-test-runner").get())
    "androidTestImplementation"(catalog.findLibrary("androidx-test-junit").get())
}
