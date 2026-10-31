plugins {
    alias(libs.plugins.spotless)
    alias(libs.plugins.room) apply false
    alias(libs.plugins.android.lint) apply false
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.hilt) apply false
    alias(libs.plugins.ksp) apply false
}

spotless {
    kotlin {
        target("**/src/**/*.kt")
        targetExclude("**/build/**", "**/.gradle/**", "**/node_modules/**", "mobile/**")
        ktfmt("0.58").kotlinlangStyle()
    }
    kotlinGradle {
        target("**/*.gradle.kts")
        targetExclude("**/build/**", "**/.gradle/**", "**/node_modules/**", "mobile/**")
        ktfmt("0.58").kotlinlangStyle()
    }
}

tasks.register<Exec>("checkArchitecture") {
    group = "verification"
    description = "Checks module boundaries and bootstrap privacy invariants."
    commandLine("python3", "scripts/check_architecture.py")
}

tasks.register<Exec>("checkRepository") {
    group = "verification"
    description = "Scans source for common secret formats and unreviewed egress imports."
    commandLine("python3", "scripts/check_repository.py")
}
