plugins { id("personalagent.android.library") }

dependencies {
    api(project(":domain:transactions"))
    implementation(libs.coroutines.core)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.coroutines.test)
}
