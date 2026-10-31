plugins {
    id("personalagent.android.library")
    jacoco
}

android {
    sourceSets["test"].java.srcDir("src/sharedTest/kotlin")
    sourceSets["androidTest"].java.srcDir("src/sharedTest/kotlin")
}

dependencies {
    implementation(project(":data:observations"))
    implementation(project(":data:merchants"))
    implementation(project(":domain:transactions"))
    implementation(project(":domain:merchantresolver"))
    implementation(project(":domain:habits"))
    testImplementation(project(":domain:habits"))
    androidTestImplementation(project(":domain:habits"))
    implementation(project(":core:database"))
    api(project(":domain:lifegraph"))
    api(project(":domain:agent"))
    testImplementation(project(":data:observations"))
    testImplementation(project(":data:merchants"))
    testImplementation(project(":core:testing"))
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.coroutines.test)
    androidTestImplementation(project(":data:observations"))
    androidTestImplementation(project(":data:merchants"))
    androidTestImplementation(libs.androidx.test.core)
    androidTestImplementation(libs.coroutines.test)
}
