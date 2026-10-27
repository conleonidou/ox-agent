plugins {
    id("personalagent.android.library")
    alias(libs.plugins.ksp)
    alias(libs.plugins.room)
    jacoco
}

room { schemaDirectory("$projectDir/schemas") }

android {
    sourceSets["test"].java.srcDir("src/sharedTest/kotlin")
    sourceSets["androidTest"].java.srcDir("src/sharedTest/kotlin")
    sourceSets["test"].assets.srcDir("schemas")
    sourceSets["androidTest"].assets.srcDir("schemas")
}

dependencies {
    api(libs.room.runtime)
    api(libs.coroutines.core)
    ksp(libs.room.compiler)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.room.testing)
    testImplementation(libs.coroutines.test)
    androidTestImplementation(libs.androidx.test.core)
    androidTestImplementation(libs.room.testing)
    androidTestImplementation(libs.coroutines.test)
}
