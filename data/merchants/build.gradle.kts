plugins { id("personalagent.android.library") }

android {
    sourceSets["test"].java.srcDir("src/sharedTest/kotlin")
    sourceSets["androidTest"].java.srcDir("src/sharedTest/kotlin")
}

dependencies {
    testImplementation(project(":domain:merchantresolver"))
    androidTestImplementation(project(":domain:merchantresolver"))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.coroutines.test)
    androidTestImplementation(libs.androidx.test.core)
    androidTestImplementation(libs.coroutines.test)
    implementation(project(":core:database"))
    api(project(":domain:lifegraph"))
}
