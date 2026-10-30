plugins {
    id("personalagent.compose.application")
    alias(libs.plugins.hilt)
    alias(libs.plugins.ksp)
}

android {
    namespace = "com.personalagent.android"
    sourceSets["testDebug"].java.srcDir("src/sharedDebugTest/kotlin")
    sourceSets["androidTest"].java.srcDir("src/sharedDebugTest/kotlin")
    defaultConfig {
        applicationId = "com.personalagent.android"
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }
    buildFeatures { buildConfig = true }
}

dependencies {
    implementation(project(":core:database"))
    implementation(project(":data:observations"))
    implementation(project(":data:merchants"))
    implementation(project(":data:relationships"))
    implementation(project(":core:common"))
    implementation(libs.activity.compose)
    implementation(project(":core:ui"))
    implementation(project(":core:security"))
    implementation(project(":data:campaigns"))
    implementation(project(":domain:offers"))
    implementation(project(":platform:notifications"))
    implementation(project(":platform:genai"))
    implementation(project(":platform:sms"))
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.lifecycle.viewmodel.ktx)
    debugImplementation(project(":benchmark"))
    debugImplementation(project(":domain:transactions"))
    debugImplementation(project(":domain:merchantresolver"))
    implementation(libs.work.runtime)
    testImplementation(libs.work.testing)
    testImplementation(libs.coroutines.test)
    implementation(libs.navigation.compose)
    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.compose.test)
    debugImplementation(libs.compose.test.manifest)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.test)
    implementation(project(":feature:onboarding"))
    implementation(project(":feature:leads"))
    implementation(project(":feature:conversation"))
    implementation(project(":feature:timeline"))
    implementation(project(":feature:relationshipdetail"))
    implementation(project(":feature:permissions"))
    implementation(project(":feature:privacycenter"))
    debugImplementation(project(":feature:debuglab"))
}
